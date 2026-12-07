import getRedisClient from '../config/redis';
import logger from '../utils/logger';

export interface SortedSetEntry {
  score: number;
  value: string;
}

export interface CacheBackend {
  addToSortedSet(key: string, score: number, member: string): Promise<void>;
  removeFromSortedSet(key: string, member: string): Promise<void>;
  getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]>;
  del(key: string): Promise<void>;
  expire(key: string, seconds: number): Promise<void>;
}

/**
 * In-memory backend used when Redis is unavailable.
 * Supports TTL so expiry semantics still behave predictably in development.
 */
class InMemoryCacheBackend implements CacheBackend {
  private sets = new Map<string, SortedSetEntry[]>();
  private expirations = new Map<string, number>();

  private isExpired(key: string): boolean {
    const expiresAt = this.expirations.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
      this.sets.delete(key);
      this.expirations.delete(key);
      return true;
    }
    return false;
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
    this.sets.delete(key);
    this.expirations.delete(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    this.expirations.set(key, Date.now() + seconds * 1000);
  }
}

/**
 * Redis sorted-set backend. Every operation is wrapped so a cache outage
 * degrades to the in-memory backend (and then to MongoDB) instead of
 * breaking requests.
 */
class RedisCacheBackend implements CacheBackend {
  constructor(private client: any) {}

  isReady(): boolean {
    return this.client?.status === 'ready';
  }

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    await this.client.zadd(key, score, member);
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    await this.client.zrem(key, member);
  }

  async getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]> {
    // ZREVRANGE: highest scores first (newest / most recent activity first)
    const results: string[] = await this.client.zrevrange(key, start, end, 'WITHSCORES');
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
}

/**
 * Cache facade with two layers:
 *  - Redis backend when the client is connected and ready
 *  - In-memory sorted-set backend otherwise (local dev / Redis outage)
 *
 * All operations swallow Redis errors and fall back to memory so callers
 * never see a cache failure.
 */
class CacheService {
  private memoryBackend = new InMemoryCacheBackend();
  private redisBackend: RedisCacheBackend | null = null;

  constructor() {
    const redis = getRedisClient();
    if (redis) {
      this.redisBackend = new RedisCacheBackend(redis);
    }
  }

  /** Which layer is currently serving cache reads/writes. */
  status(): 'redis' | 'memory' {
    return this.redisBackend?.isReady() ? 'redis' : 'memory';
  }

  private async run<T>(
    redisOp: (backend: RedisCacheBackend) => Promise<T>,
    memoryOp: () => Promise<T>
  ): Promise<T> {
    if (this.redisBackend?.isReady()) {
      try {
        return await redisOp(this.redisBackend);
      } catch (err) {
        logger.warn(`[Cache] Redis op failed, using in-memory fallback: ${(err as Error).message}`);
      }
    }
    return memoryOp();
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
}

const cacheService = new CacheService();

export default cacheService;
