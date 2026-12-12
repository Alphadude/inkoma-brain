import { Valkey } from 'iovalkey';
import getValkeyClient from '../config/valkey';
import logger from '../utils/logger';

export interface SortedSetEntry {
  score: number;
  value: string;
}

export interface CacheBackend {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  addToSortedSet(key: string, score: number, member: string): Promise<void>;
  removeFromSortedSet(key: string, member: string): Promise<void>;
  getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]>;
  del(key: string): Promise<void>;
  expire(key: string, seconds: number): Promise<void>;
}

/**
 * In-memory backend used when Valkey is unavailable.
 * Supports TTL so expiry semantics still behave predictably in development.
 */
class InMemoryCacheBackend implements CacheBackend {
  private values = new Map<string, string>();
  private sets = new Map<string, SortedSetEntry[]>();
  private expirations = new Map<string, number>();

  private isExpired(key: string): boolean {
    const expiresAt = this.expirations.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
      this.values.delete(key);
      this.sets.delete(key);
      this.expirations.delete(key);
      return true;
    }
    return false;
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    if (this.isExpired(key)) return null;
    const raw = this.values.get(key);
    if (raw === undefined) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    this.values.set(key, JSON.stringify(value));
    if (ttlSeconds && ttlSeconds > 0) {
      await this.expire(key, ttlSeconds);
    } else {
      this.expirations.delete(key);
    }
  }

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    this.isExpired(key);
    const entries = this.sets.get(key) || [];
    const filtered = entries.filter((e) => e.value !== member);
    filtered.push({ score, value: member });
    filtered.sort((a, b) => b.score - a.score);
    this.sets.set(key, filtered);
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    this.isExpired(key);
    const entries = this.sets.get(key) || [];
    this.sets.set(
      key,
      entries.filter((e) => e.value !== member)
    );
  }

  async getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]> {
    if (this.isExpired(key)) return [];
    const entries = this.sets.get(key) || [];
    const sorted = [...entries].sort((a, b) => b.score - a.score);
    return sorted.slice(start, end + 1);
  }

  async del(key: string): Promise<void> {
    this.values.delete(key);
    this.sets.delete(key);
    this.expirations.delete(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    this.expirations.set(key, Date.now() + seconds * 1000);
  }

  async clear(): Promise<void> {
    this.values.clear();
    this.sets.clear();
    this.expirations.clear();
  }

  keyCount(): number {
    return this.values.size + this.sets.size;
  }
}

/**
 * Valkey backend powered by iovalkey. Every operation is wrapped so a cache outage
 * degrades to the in-memory backend (and then to MongoDB) instead of
 * breaking requests.
 */
class ValkeyCacheBackend implements CacheBackend {
  constructor(private client: Valkey) {}

  isReady(): boolean {
    return this.client?.status === 'ready';
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.client.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const serialized = JSON.stringify(value);
    if (ttlSeconds && ttlSeconds > 0) {
      await this.client.set(key, serialized, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, serialized);
    }
  }

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    await this.client.zadd(key, score, member);
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    await this.client.zrem(key, member);
  }

  async getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]> {
    // Modern Valkey ZRANGE with REV returns highest scores first
    const results: string[] = await this.client.zrange(key, start, end, 'REV', 'WITHSCORES');
    const entries: SortedSetEntry[] = [];
    for (let i = 0; i < results.length; i += 2) {
      entries.push({ score: Number(results[i + 1]), value: String(results[i]) });
    }
    return entries;
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    await this.client.expire(key, seconds);
  }

  async ping(): Promise<string> {
    return this.client.ping();
  }

  async flushDb(): Promise<void> {
    await this.client.flushdb();
  }
}

/**
 * Cache facade with two layers:
 *  - Valkey backend when the client is connected and ready
 *  - In-memory backend otherwise (local dev / Valkey outage)
 *
 * All operations swallow Valkey errors and fall back to memory so callers
 * never see a cache failure.
 */
class CacheService {
  private memoryBackend = new InMemoryCacheBackend();
  private valkeyBackend: ValkeyCacheBackend | null = null;

  constructor() {
    const valkey = getValkeyClient();
    if (valkey) {
      this.valkeyBackend = new ValkeyCacheBackend(valkey);
    }
  }

  /** Which layer is currently serving cache reads/writes. */
  status(): 'valkey' | 'memory' {
    return this.valkeyBackend?.isReady() ? 'valkey' : 'memory';
  }

  /** Safe connection state for diagnostics without exposing credentials. */
  clientState(): string {
    return getValkeyClient()?.status || 'unconfigured';
  }

  private async run<T>(
    valkeyOp: (backend: ValkeyCacheBackend) => Promise<T>,
    memoryOp: () => Promise<T>
  ): Promise<T> {
    if (this.valkeyBackend?.isReady()) {
      try {
        return await valkeyOp(this.valkeyBackend);
      } catch (err) {
        logger.warn(`[Cache] Valkey op failed, using in-memory fallback: ${(err as Error).message}`);
      }
    }
    return memoryOp();
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    return this.run(
      (b) => b.get<T>(key),
      () => this.memoryBackend.get<T>(key)
    );
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    return this.run(
      (b) => b.set<T>(key, value, ttlSeconds),
      () => this.memoryBackend.set<T>(key, value, ttlSeconds)
    );
  }

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    return this.run(
      (b) => b.addToSortedSet(key, score, member),
      () => this.memoryBackend.addToSortedSet(key, score, member)
    );
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    return this.run(
      (b) => b.removeFromSortedSet(key, member),
      () => this.memoryBackend.removeFromSortedSet(key, member)
    );
  }

  async getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]> {
    return this.run(
      (b) => b.getSortedSet(key, start, end),
      () => this.memoryBackend.getSortedSet(key, start, end)
    );
  }

  async del(key: string): Promise<void> {
    return this.run(
      (b) => b.del(key),
      () => this.memoryBackend.del(key)
    );
  }

  async expire(key: string, seconds: number): Promise<void> {
    return this.run(
      (b) => b.expire(key, seconds),
      () => this.memoryBackend.expire(key, seconds)
    );
  }

  async ping(): Promise<{ backend: 'valkey' | 'memory'; ok: boolean; latencyMs: number }> {
    const start = Date.now();
    if (this.valkeyBackend?.isReady()) {
      try {
        const res = await this.valkeyBackend.ping();
        return { backend: 'valkey', ok: res === 'PONG', latencyMs: Date.now() - start };
      } catch {
        return { backend: 'memory', ok: true, latencyMs: Date.now() - start };
      }
    }
    return { backend: 'memory', ok: true, latencyMs: Date.now() - start };
  }

  async flushAll(): Promise<{ backend: 'valkey' | 'memory' }> {
    await this.memoryBackend.clear();
    if (this.valkeyBackend?.isReady()) {
      try {
        await this.valkeyBackend.flushDb();
        return { backend: 'valkey' };
      } catch (err) {
        logger.warn(`[Cache] Valkey flushDb failed: ${(err as Error).message}`);
      }
    }
    return { backend: 'memory' };
  }

  memoryKeyCount(): number {
    return this.memoryBackend.keyCount();
  }
}

const cacheService = new CacheService();

export default cacheService;
