import { Router } from 'express';
import * as sectionController from '../controllers/section.controller';
import { protect, restrictTo, optionalAuth } from '../middlewares/auth.middleware';

const router = Router();

/**
 * @route   GET  /api/v1/sections/featured       — Editorial featured stories (Public)
 * @route   GET  /api/v1/sections/recommended    — Personalized recommendations (Public / optionalAuth)
 * @route   GET  /api/v1/sections/new-releases   — New releases (Public)
 * @route   GET  /api/v1/sections/recently-updated — Recently updated stories (Public)
 * @route   PUT  /api/v1/sections/:storyId/featured — Admin only: toggle featured flag (Protected)
 */
router.route('/featured').get(sectionController.getFeaturedStories);
router.route('/recommended').get(optionalAuth, sectionController.getRecommendedSection);
router.route('/new-releases').get(sectionController.getNewReleases);
router.route('/recently-updated').get(sectionController.getRecentlyUpdated);
router
  .route('/:storyId/featured')
  .put(protect, restrictTo('admin'), sectionController.toggleStoryFeatured);

export default router;
