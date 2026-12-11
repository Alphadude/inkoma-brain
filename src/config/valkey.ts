import { Valkey } from 'iovalkey';
import env from './env';
import logger from '../utils/logger';

let valkeyClient: Valkey | null = null;

/**
 * Creates (or returns the cached) Valkey connection using iovalkey.
 * Supports valkey://, valkeys:// (TLS), and legacy redis:// / rediss:// URLs.
 * Falls back to `null` (in-memory cache used) when VALKEY_URL/REDIS_URL is not set
 * or when connection fails, so the service never hard-crashes.
 */
export const getValkeyClient = (): Valkey | null => {
  const valkeyUrl = env.valkeyUrl || process.env.VALKEY_URL || process.env.REDIS_URL;

  if (!valkeyUrl) {
    logger.warn('VALKEY_URL not set — falling back to in-memory cache backend');
    return null;
  }

  if (valkeyClient) {
    return valkeyClient;
  }

  const client = new Valkey(valkeyUrl, {
    family: 0, // Enable IPv4 + IPv6 dual-stack DNS for Render internal Key Value networking
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: (times: number) => Math.min(times * 200, 2000),
  });

  client.on('error', (err: Error) => {
    logger.error(`Valkey error: ${err.message}`);
  });

  client.on('connect', () => {
    logger.info('✅  Valkey connected');
  });

  client.on('reconnecting', (attempt: number) => {
    logger.info(`Valkey reconnecting (attempt ${attempt})`);
  });

  valkeyClient = client;

  return valkeyClient;
};

/**
 * Gracefully closes the Valkey connection. No-op when unavailable.
 */
export const closeValkeyClient = async (): Promise<void> => {
  if (valkeyClient) {
    try {
      await valkeyClient.quit();
      valkeyClient = null;
    } catch {
      try {
        valkeyClient?.disconnect();
      } catch {
        // ignore
      }
      valkeyClient = null;
    }
  }
};

export default getValkeyClient;
