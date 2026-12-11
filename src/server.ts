import dotenv from 'dotenv';
dotenv.config();

// Load and validate environment variables first
import './config/env';

import mongoose from 'mongoose';
import app from './app';
import connectDB from './config/db';
import getValkeyClient, { closeValkeyClient } from './config/valkey';
import { processPendingEvents } from './services/outbox.service';
import { runNightlyRecommendationBatch } from './services/recommendation.service';
import logger from './utils/logger';

const PORT = parseInt(process.env.PORT || '5000', 10);
const OUTBOX_INTERVAL_MS = 10 * 1000; // poll every 10s
const RECOMMENDATION_BATCH_INTERVAL_MS = 24 * 60 * 60 * 1000; // nightly

// ── Outbox worker ─────────────────────────────────────────────────────────
const startOutboxWorker = (): NodeJS.Timeout => {
  const timer = setInterval(async () => {
    try {
      await processPendingEvents();
    } catch (err) {
      logger.error('Outbox worker failed:', (err as Error).message);
    }
  }, OUTBOX_INTERVAL_MS);
  timer.unref();
  return timer;
};

// ── Nightly recommendation batch ───────────────────────────────────────────
const startRecommendationBatch = (): NodeJS.Timeout => {
  const timer = setInterval(async () => {
    try {
      const processed = await runNightlyRecommendationBatch();
      logger.info(`Recommendation batch completed: ${processed} users processed`);
    } catch (err) {
      logger.error('Recommendation batch failed:', (err as Error).message);
    }
  }, RECOMMENDATION_BATCH_INTERVAL_MS);
  timer.unref();
  return timer;
};

// ── Boot sequence ──────────────────────────────────────────────────────────
(async () => {
  await connectDB();

  const valkeyClient = getValkeyClient();
  if (valkeyClient) {
    valkeyClient.connect().catch((err: Error) => {
      logger.error(`Valkey connection failed — falling back to in-memory cache: ${err.message}`);
    });
  }

  const server = app.listen(PORT, () => {
    logger.info(`🚀  Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
  });

  const outboxTimer = startOutboxWorker();
  const recommendationTimer = startRecommendationBatch();

  // ── Graceful shutdown ────────────────────────────────────────────────────
  let isShuttingDown = false;
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info(`${signal} received — shutting down gracefully`);
    clearInterval(outboxTimer);
    clearInterval(recommendationTimer);

    const forceTimer = setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close(async () => {
      logger.info('HTTP server closed');
      try {
        await closeValkeyClient();
        await mongoose.connection.close();
        logger.info('Database and cache connections closed');
      } catch (err) {
        logger.error('Error closing connections during shutdown:', (err as Error).message);
      }
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // ── Unhandled promise rejections ─────────────────────────────────────────
  process.on('unhandledRejection', (reason: unknown) => {
    logger.error('Unhandled Rejection:', reason);
    void shutdown('unhandledRejection');
  });
})();
