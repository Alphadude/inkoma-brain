import getRedisClient from '../config/redis';
export interface SortedSetEntry {
  score: number;
  value: string;
}

export interface CacheBackend {
  addToSortedSet(key: string, score: number, member: string): Promise<void>;
  removeFromSortedSet(key: string, member: string): Promise<void>;
  getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]>;
  del(key: string): Promise<void>;
}

class InMemoryCacheBackend implements CacheBackend {
  private sets = new Map<string, SortedSetEntry[]>();

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    const entries = this.sets.get(key) || [];
    const filtered = entries.filter((e) => e.value !== member);
    filtered.push({ score, value: member });
    filtered.sort((a, b) => b.score - a.score);
    this.sets.set(key, filtered);
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    const entries = this.sets.get(key) || [];
    this.sets.set(key, entries.filter((e) => e.value !== member));
  }

  async getSortedSet(
    key: string,
    start: number,
    end: number
  ): Promise<SortedSetEntry[]> {
    const entries = this.sets.get(key) || [];
    const sorted = [...entries].sort((a, b) => b.score - a.score);
    return sorted.slice(start, end + 1);
  }

  async del(key: string): Promise<void> {
    this.sets.delete(key);
  }
}

class RedisCacheBackend implements CacheBackend {
  constructor(private client: any) {}

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    await this.client.zadd(key, score, member);
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    await this.client.zrem(key, member);
  }

  async getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]> {
    const results = await this.client.zrange(key, end, start, 'WITHSCORES');
    const entries: SortedSetEntry[] = [];
    for (let i = 0; i < results.length; i += 2) {
      entries.push({ score: Number(results[i + 1]), value: String(results[i]) });
    }
    return entries;
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }
}

class CacheService {
  private backend: CacheBackend = new InMemoryCacheBackend();

  constructor() {
    const redis = getRedisClient();
    if (redis) {
      this.backend = new RedisCacheBackend(redis);
    }
  }

  setBackend(backend: CacheBackend): void {
    this.backend = backend;
  }

  async addToSortedSet(key: string, score: number, member: string): Promise<void> {
    return this.backend.addToSortedSet(key, score, member);
  }

  async removeFromSortedSet(key: string, member: string): Promise<void> {
    return this.backend.removeFromSortedSet(key, member);
  }

  async getSortedSet(key: string, start: number, end: number): Promise<SortedSetEntry[]> {
    return this.backend.getSortedSet(key, start, end);
  }

  async del(key: string): Promise<void> {
    return this.backend.del(key);
  }
}

const cacheService = new CacheService();

export default cacheService;
