import { randomUUID } from 'crypto';
import Outbox from '../models/outbox.model';
import { getStoryEventHandler } from './storyEventHandlers';
import { StoryEventType } from '../events/types';
import logger from '../utils/logger';

const PROCESS_BATCH_SIZE = 10;
const MAX_ATTEMPTS = 5;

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
 * Worker: claims pending outbox events and dispatches them to handlers.
 * Idempotent per event (processed flag + unique eventId).
 */
export const processPendingEvents = async (): Promise<void> => {
  const pending = await Outbox.find({ processed: false })
    .sort({ createdAt: 1 })
    .limit(PROCESS_BATCH_SIZE);

  for (const entry of pending) {
    const handler = getStoryEventHandler(entry.type);

    if (!handler) {
      entry.processed = true;
      entry.processedAt = new Date();
      await entry.save();
      continue;
    }

    try {
      await handler(entry.payload);
      entry.processed = true;
      entry.processedAt = new Date();
      entry.attempts = (entry.attempts || 0) + 1;
      await entry.save();
      logger.info(`Event processed successfully: ${entry.type}`);
    } catch (err) {
      entry.attempts = (entry.attempts || 0) + 1;
      if (entry.attempts >= MAX_ATTEMPTS) {
        entry.processed = true;
        entry.processedAt = new Date();
      }
      await entry.save();
      logger.error(`Event processing failed (${entry.type}):`, err);
    }
  }
};

export default { publishEvent, processPendingEvents };
