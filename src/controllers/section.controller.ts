import { Request, Response } from 'express';
import * as storyService from '../services/story.service';
import asyncHandler from '../utils/asyncHandler';
import ApiResponse from '../utils/ApiResponse';
import ApiError from '../utils/ApiError';
import Story from '../models/story.model';
import { publishEvent } from '../services/outbox.service';
import { STORY_PUBLISHED, STORY_UNPUBLISHED } from '../events/types';

/**
 * GET /api/v1/sections/featured — Editorial featured stories (published only).
 */
export const getFeaturedStories = asyncHandler(async (_req: Request, res: Response): Promise<void> => {
  const featured = await storyService.getFeaturedStories(10);
  res.status(200).json(new ApiResponse(200, { stories: featured }, 'Featured stories fetched successfully'));
});

/**
 * GET /api/v1/sections/recommended — Personalized recommended stories (optional auth).
 */
export const getRecommendedSection = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const userId = req.user?._id?.toString();
  const recommended = await storyService.getRecommendedStories(userId, 4);
  res.status(200).json(new ApiResponse(200, { stories: recommended }, 'Recommended stories fetched successfully'));
});

/**
 * GET /api/v1/sections/new-releases — New releases (published only).
 */
export const getNewReleases = asyncHandler(async (_req: Request, res: Response): Promise<void> => {
  const newReleases = await storyService.getNewReleases(6);
  res.status(200).json(new ApiResponse(200, { stories: newReleases }, 'New releases fetched successfully'));
});

/**
 * GET /api/v1/sections/recently-updated — Recently updated stories (published only).
 */
export const getRecentlyUpdated = asyncHandler(async (_req: Request, res: Response): Promise<void> => {
  const recentlyUpdated = await storyService.getRecentlyUpdated(10);
  res.status(200).json(new ApiResponse(200, { stories: recentlyUpdated }, 'Recently updated stories fetched successfully'));
});

/**
 * PUT /api/v1/sections/:storyId/featured — Admin only: toggle editorial featured flag.
 */
export const toggleStoryFeatured = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const storyId = req.params.storyId;
  const { featured } = req.body as { featured?: boolean };

  if (typeof featured !== 'boolean') {
    throw new ApiError(400, 'Featured field must be a boolean');
  }

  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  story.featured = featured;
  story.featuredAt = featured ? new Date() : undefined;
  story.featuredBy = featured ? req.user!._id.toString() : undefined;
  await story.save({ validateBeforeSave: false });

  if (featured) {
    await publishEvent(STORY_PUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  } else {
    await publishEvent(STORY_UNPUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  }

  res.status(200).json(
    new ApiResponse(200, { story }, featured ? 'Story featured successfully' : 'Story unfeatured successfully')
  );
});
