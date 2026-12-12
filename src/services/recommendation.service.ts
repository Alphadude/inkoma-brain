import Story from '../models/story.model';
import User from '../models/user.model';
import UserRecommendation from '../models/userRecommendation.model';
import logger from '../utils/logger';
import { escapeRegex } from '../utils/regex';
import { getPublicStoryVisibilityFilter } from '../utils/visibility';

const TRENDING_WINDOW_DAYS = 7;
const DEFAULT_LIMIT = 4;
const EXPLORATION_COUNT = 2;
const RECOMMENDATION_LIMIT = 10;

const PUBLISHED_FILTER: Record<string, any> = {
  status: { $in: ['ongoing', 'completed'] },
};

/**
 * Heuristic scoring for a story:
 * reads + likes + comments weighted, decayed by age since publication.
 */
export const computeStoryScore = (story: any, now: Date = new Date()): number => {
  const publishedAt = story.publishedAt ? new Date(story.publishedAt).getTime() : 0;
  const ageDays =
    publishedAt > 0 ? Math.max(0, (now.getTime() - publishedAt) / (1000 * 60 * 60 * 24)) : 999;
  const recencyFactor = Math.exp(-ageDays / 30);
  const likes = story.likesCount || 0;
  const reads = story.readsCount || 0;
  const comments = story.commentsCount || 0;

  return reads * 0.35 + likes * 1.2 + comments * 2.5 + recencyFactor * 10;
};

/**
 * Cold-start / trending pool: stories published in the last 7 days, scored.
 */
export const getTrendingPool = async (limit: number = 50): Promise<any[]> => {
  const since = new Date(Date.now() - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({
    ...PUBLISHED_FILTER,
    ...visibilityFilter,
    publishedAt: { $gte: since },
  })
    .sort({ readsCount: -1, likesCount: -1, publishedAt: -1 })
    .limit(limit)
    .lean();

  const now = new Date();
  return stories
    .map((s) => ({ ...s, recommendationScore: computeStoryScore(s, now) }))
    .sort((a, b) => b.recommendationScore - a.recommendationScore);
};

/**
 * Generates recommendations for a single user, stores them, returns scored recs.
 * - Personalized when possible (preferred category).
 * - Exploration injection: uncategorized/popular stories not yet dismissed.
 */
export const generateUserRecommendations = async (
  userId: string,
  limit: number = DEFAULT_LIMIT
): Promise<{ storyId: string; score: number }[]> => {
  const user = await User.findById(userId).select('preferredCategories traditionSpecialty');
  const preferredCategory = user?.preferredCategories?.[0] || user?.traditionSpecialty;

  const candidates: any[] = [];

  const visibilityFilter = await getPublicStoryVisibilityFilter();

  if (preferredCategory) {
    const prefRe = new RegExp(`^${escapeRegex(preferredCategory)}$`, 'i');
    const personalized = await Story.find({
      ...PUBLISHED_FILTER,
      ...visibilityFilter,
      $or: [
        { mainGenre: prefRe },
        { subGenres: prefRe },
        { tags: prefRe },
      ],
    })
      .sort({ likesCount: -1, readsCount: -1 })
      .limit(RECOMMENDATION_LIMIT)
      .lean();

    candidates.push(...personalized);
  }

  const trending = await getTrendingPool();
  candidates.push(...trending);

  const stored = await UserRecommendation.findOne({ userId }).lean();
  const dismissed = new Set(stored?.dismissedStoryIds || []);

  const seen = new Set<string>();
  const picked: { storyId: string; score: number }[] = [];

  const push = (story: any) => {
    if (!story?._id) return;
    const id = story._id.toString();
    if (dismissed.has(id) || seen.has(id)) return;
    seen.add(id);
    picked.push({ storyId: id, score: story.recommendationScore || computeStoryScore(story) });
  };

  // Exploration injection: first N unscored, non-dismissed trending picks
  for (const story of trending) {
    if (picked.length >= limit + EXPLORATION_COUNT) break;
    push(story);
  }

  // Personalized candidates fill remaining slots
  for (const story of candidates) {
    if (picked.length >= limit) break;
    push(story);
  }

  const recommendations = picked.slice(0, limit);
  const explorationStoryIds = picked.slice(limit).map((r) => r.storyId);

  logger.info(
    `Recommendations generated for user ${userId}: ${recommendations.length} picks (${explorationStoryIds.length} exploration)`
  );

  await UserRecommendation.findOneAndUpdate(
    { userId },
    {
      $set: {
        userId,
        recommendations: recommendations.map((r) => ({ storyId: r.storyId, score: r.score })),
        explorationStoryIds,
      },
    },
    { upsert: true, new: true }
  );

  return recommendations;
};

/**
 * Reads a user's recommendations (from cache/Redis later, DB now).
 * Filters dismissed stories; falls back to trending when nothing stored.
 */
export const getUserRecommendations = async (
  userId: string,
  limit: number = DEFAULT_LIMIT
): Promise<{ storyId: string; score: number }[]> => {
  const stored = await UserRecommendation.findOne({ userId }).lean();

  if (stored) {
    const dismissed = new Set(stored.dismissedStoryIds || []);
    const active = (stored.recommendations || [])
      .filter((r) => !dismissed.has(r.storyId))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    if (active.length > 0) {
      return active;
    }
  }

  // Cold start / no stored recs: generate
  return generateUserRecommendations(userId, limit);
};

/**
 * Dismisses a story for a user (from UI feedback).
 */
export const dismissStory = async (userId: string, storyId: string): Promise<void> => {
  const stored = await UserRecommendation.findOne({ userId }).lean();
  const dismissedStoryIds = new Set(stored?.dismissedStoryIds || []);
  dismissedStoryIds.add(storyId);

  const recommendations = (stored?.recommendations || []).filter(
    (r) => r.storyId !== storyId
  );

  await UserRecommendation.findOneAndUpdate(
    { userId },
    {
      recommendations,
      dismissedStoryIds: Array.from(dismissedStoryIds),
    },
    { upsert: true }
  );
};

/**
 * Nightly batch: regenerate recommendations for all users.
 */
export const runNightlyRecommendationBatch = async (): Promise<number> => {
  const users = await User.find({}).select('_id preferredCategories traditionSpecialty').lean();
  let processed = 0;

  for (const user of users) {
    try {
      const userId = user._id.toString();
      const recs = await generateUserRecommendations(userId, DEFAULT_LIMIT);
      if (recs.length > 0) processed++;
    } catch (err) {
      logger.error(`Recommendation batch failed for user ${user._id}:`, (err as Error).message);
    }
  }

  logger.info(`Recommendation batch completed: ${processed} users processed`);

  return processed;
};

export default {
  computeStoryScore,
  getTrendingPool,
  generateUserRecommendations,
  getUserRecommendations,
  dismissStory,
  runNightlyRecommendationBatch,
};
