import { randomUUID } from 'crypto';
import Outbox from '../models/outbox.model';
import { getStoryEventHandler } from './storyEventHandlers';
import { StoryEventType } from '../events/types';
import logger from '../utils/logger';

const PROCESS_BATCH_SIZE = 10;
export const MAX_OUTBOX_ATTEMPTS = 5;
const LOCK_LEASE_MS = 60 * 1000;

/**
 * Publishes an event into the outbox (durable, retryable).
 */
export const publishEvent = async (
  type: StoryEventType,
  payload: Record<string, any>
): Promise<void> => {
  await Outbox.create({
    eventId: randomUUID(),
    type,
    payload,
    attempts: 0,
    processed: false,
  });
};

/**
 * Worker: atomically claims pending outbox events and dispatches them to handlers.
 * Safe across multiple concurrent worker instances using a lease lock on `lockedAt`.
 */
export const processPendingEvents = async (): Promise<void> => {
  for (let i = 0; i < PROCESS_BATCH_SIZE; i++) {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - LOCK_LEASE_MS);

    const entry = await Outbox.findOneAndUpdate(
      {
        processed: false,
        $or: [{ lockedAt: null }, { lockedAt: { $exists: false } }, { lockedAt: { $lt: staleBefore } }],
      },
      { $set: { lockedAt: now } },
      { sort: { createdAt: 1 }, new: true }
    );

    if (!entry) break;

    const handler = getStoryEventHandler(entry.type);

    if (!handler) {
      entry.processed = true;
      entry.processedAt = new Date();
      entry.lockedAt = null;
      await entry.save();
      continue;
    }

    try {
      await handler(entry.payload);
      entry.processed = true;
      entry.processedAt = new Date();
      entry.lockedAt = null;
      entry.attempts = (entry.attempts || 0) + 1;
      await entry.save();
      logger.info(`Event processed successfully: ${entry.type}`);
    } catch (err) {
      entry.attempts = (entry.attempts || 0) + 1;
      entry.lockedAt = null;
      if (entry.attempts >= MAX_OUTBOX_ATTEMPTS) {
        entry.processed = true;
        entry.processedAt = new Date();
      }
      await entry.save();
      logger.error(`Event processing failed (${entry.type}):`, err);
    }
  }
};

export default { publishEvent, processPendingEvents };
