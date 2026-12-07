import Redis from 'ioredis';
import logger from '../utils/logger';

let redisClient: Redis | null = null;

/**
 * Creates (or returns the cached) Redis connection.
 * Falls back to `null` (in-memory cache used) when REDIS_URL is not set
 * or when connection fails, so the service never hard-crashes.
 */
export const getRedisClient = (): Redis | null => {
  const redisUrl = process.env.REDIS_URL;

  if (!redisUrl) {
    logger.warn('REDIS_URL not set — falling back to in-memory cache backend');
    return null;
  }

  if (redisClient) {
    return redisClient;
  }

  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: (times: number) => Math.min(times * 200, 2000),
  });

  client.on('error', (err) => {
    logger.error(`Redis error: ${err.message}`);
  });

  client.on('connect', () => {
    logger.info('✅  Redis connected');
  });

  client.on('reconnecting', (attempt: number) => {
    logger.info(`Redis reconnecting (attempt ${attempt})`);
  });

  redisClient = client;

  return redisClient;
};

/**
 * Gracefully closes the Redis connection. No-op when unavailable.
 */
export const closeRedisClient = async (): Promise<void> => {
  if (redisClient) {
    try {
      await redisClient.quit();
      redisClient = null;
    } catch {
      try {
        redisClient?.disconnect();
      } catch {
        // ignore
      }
      redisClient = null;
    }
  }
};

export default getRedisClient;
