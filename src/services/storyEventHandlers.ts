import Story from '../models/story.model';
import {
  STORY_PUBLISHED,
  CHAPTER_PUBLISHED,
  STORY_UPDATED,
  STORY_UNPUBLISHED,
  STORY_DELETED,
} from '../events/types';
import cacheService from './cache.service';
import logger from '../utils/logger';

const NEW_RELEASES_KEY = 'feed:new_releases';
const RECENTLY_UPDATED_KEY = 'feed:recently_updated';
const FEATURED_KEY = 'feed:featured';
const TRADITIONS_KEY = 'catalogue:traditions';

const ONE_HOUR_MS = 60 * 60 * 1000;

type StoryEventHandlerFn = (payload: any) => Promise<void>;

export const handleStoryPublished = async (payload: any): Promise<void> => {
  const story = await Story.findById(payload.storyId);
  if (!story) {
    logger.warn(`Story event handler: story ${payload.storyId} not found (story.published)`);
    return;
  }

  if (story.isSuspended || (story.status && !['ongoing', 'completed'].includes(story.status))) {
    return;
  }

  if (!story.publishedAt) {
    story.publishedAt = new Date();
    await story.save({ validateBeforeSave: false });
  }

  const score = story.publishedAt ? new Date(story.publishedAt).getTime() : Date.now();
  if (story.tags?.includes('New Release')) {
    await cacheService.addToSortedSet(NEW_RELEASES_KEY, score, String(story._id));
  }
  if (story.featured) {
    await cacheService.del(FEATURED_KEY);
  }
  await cacheService.del(TRADITIONS_KEY);
};

export const handleChapterPublished = async (payload: any): Promise<void> => {
  const story = await Story.findById(payload.storyId);
  if (!story) {
    logger.warn(`Story event handler: story ${payload.storyId} not found (chapter.published)`);
    return;
  }

  if (story.isSuspended || (story.status && !['ongoing', 'completed'].includes(story.status))) {
    return;
  }

  story.lastActivityAt = new Date();
  await story.save({ validateBeforeSave: false });

  const score = story.lastActivityAt.getTime();
  await cacheService.addToSortedSet(RECENTLY_UPDATED_KEY, score, String(story._id));
};

export const handleStoryUpdated = async (payload: any): Promise<void> => {
  const story = await Story.findById(payload.storyId);
  if (!story) {
    return;
  }

  await cacheService.del(FEATURED_KEY);

  const lastActivityAt = story.lastActivityAt ? new Date(story.lastActivityAt).getTime() : 0;
  if (Date.now() - lastActivityAt < ONE_HOUR_MS) {
    // Debounce: skip activity bumps within the 1h window
    return;
  }

  story.lastActivityAt = new Date();
  await story.save({ validateBeforeSave: false });
};

export const handleStoryUnpublished = async (_payload: any): Promise<void> => {
  await Promise.all([
    cacheService.del(NEW_RELEASES_KEY),
    cacheService.del(RECENTLY_UPDATED_KEY),
    cacheService.del(FEATURED_KEY),
    cacheService.del(TRADITIONS_KEY),
    cacheService.del('feed:trending:10'),
    cacheService.del('feed:highest_rated:10'),
  ]);
};

export const handleStoryDeleted = async (_payload: any): Promise<void> => {
  await Promise.all([
    cacheService.del(NEW_RELEASES_KEY),
    cacheService.del(RECENTLY_UPDATED_KEY),
    cacheService.del(FEATURED_KEY),
    cacheService.del(TRADITIONS_KEY),
    cacheService.del('feed:trending:10'),
    cacheService.del('feed:highest_rated:10'),
  ]);
};

const HANDLERS: Record<string, StoryEventHandlerFn> = {
  [STORY_PUBLISHED]: handleStoryPublished,
  [CHAPTER_PUBLISHED]: handleChapterPublished,
  [STORY_UPDATED]: handleStoryUpdated,
  [STORY_UNPUBLISHED]: handleStoryUnpublished,
  [STORY_DELETED]: handleStoryDeleted,
};

export const getStoryEventHandler = (type: string): StoryEventHandlerFn | null =>
  HANDLERS[type] || null;
