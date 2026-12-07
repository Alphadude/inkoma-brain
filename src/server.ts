import dotenv from 'dotenv';
dotenv.config();

// Load and validate environment variables first
import './config/env';

import app from './app';
import connectDB from './config/db';
import getRedisClient from './config/redis';
import { processPendingEvents } from './services/outbox.service';
import { runNightlyRecommendationBatch } from './services/recommendation.service';
import logger from './utils/logger';

const PORT = parseInt(process.env.PORT || '5000', 10);
const OUTBOX_INTERVAL_MS = 10 * 1000; // poll every 10s
const RECOMMENDATION_BATCH_INTERVAL_MS = 24 * 60 * 60 * 1000; // nightly

// ── Outbox worker ─────────────────────────────────────────────────────────
const startOutboxWorker = (): NodeJS.Timeout => {
  return setInterval(async () => {
    try {
      await processPendingEvents();
    } catch (err) {
      logger.error('Outbox worker failed:', (err as Error).message);
    }
  }, OUTBOX_INTERVAL_MS);
};

// ── Nightly recommendation batch ───────────────────────────────────────────
const startRecommendationBatch = (): NodeJS.Timeout => {
  return setInterval(async () => {
    try {
      const processed = await runNightlyRecommendationBatch();
      logger.info(`Recommendation batch completed: ${processed} users processed`);
    } catch (err) {
      logger.error('Recommendation batch failed:', (err as Error).message);
    }
  }, RECOMMENDATION_BATCH_INTERVAL_MS);
};

// ── Boot sequence ──────────────────────────────────────────────────────────
(async () => {
  await connectDB();

  const redisClient = getRedisClient();
  if (redisClient) {
    redisClient.connect().catch((err) => {
      logger.error(`Redis connection failed — falling back to in-memory cache: ${(err as Error).message}`);
    });
  }

  const server = app.listen(PORT, () => {
    logger.info(`🚀  Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
  });

  startOutboxWorker();
  startRecommendationBatch();

  // ── Graceful shutdown ────────────────────────────────────────────────────
  const shutdown = (signal: string) => {
    logger.info(`${signal} received — shutting down gracefully`);
    server.close(() => {
      logger.info('HTTP server closed');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // ── Unhandled promise rejections ─────────────────────────────────────────
  process.on('unhandledRejection', (reason: unknown) => {
    logger.error('Unhandled Rejection:', reason);
    server.close(() => process.exit(1));
  });
})();
