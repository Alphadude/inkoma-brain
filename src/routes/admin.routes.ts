import { Router } from 'express';
import * as adminController from '../controllers/admin.controller';
import { protect, restrictTo } from '../middlewares/auth.middleware';
import validate from '../middlewares/validate.middleware';
import {
  adminUsersQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
  awardBadgeSchema,
  adminStoriesQuerySchema,
  updateStoryStatusSchema,
  updateStoryTagsSchema,
  toggleStoryFeaturedSchema,
  pinDiscussionSchema,
  adminTicketsQuerySchema,
  updateTicketSchema,
  adminDonationsQuerySchema,
  verifyDonationSchema,
  flushCacheSchema,
  adminOutboxQuerySchema,
  broadcastAnnouncementSchema,
  suspendUserSchema,
  suspendStorySchema,
} from './schemas/admin.schema';

const router = Router();

// All admin endpoints require authentication and the 'admin' role
router.use(protect, restrictTo('admin'));

/**
 * @route   GET /api/v1/admin/stats — Get platform overview & analytics (Admin only)
 */
router.get('/stats', adminController.getStats);

/**
 * User & Storyteller Management
 * @route   GET    /api/v1/admin/users                   — List/search users (Admin only)
 * @route   GET    /api/v1/admin/users/:id               — Get user detail + stats (Admin only)
 * @route   PATCH  /api/v1/admin/users/:id/role          — Promote/demote user role (Admin only)
 * @route   PATCH  /api/v1/admin/users/:id/status        — Suspend/unsuspend or verify user (Admin only)
 * @route   POST   /api/v1/admin/users/:id/badges        — Award storyteller badge (Admin only)
 * @route   DELETE /api/v1/admin/users/:id/badges/:badgeId — Revoke storyteller badge (Admin only)
 */
router.get('/users', validate(adminUsersQuerySchema, 'query'), adminController.getUsers);
router.get('/users/:id', adminController.getUserById);
router.patch('/users/:id/role', validate(updateUserRoleSchema), adminController.updateUserRole);
router.patch('/users/:id/status', validate(updateUserStatusSchema), adminController.updateUserStatus);
router.patch('/users/:id/suspend', validate(suspendUserSchema), adminController.suspendUser);
router.post('/users/:id/badges', validate(awardBadgeSchema), adminController.awardBadge);
router.delete('/users/:id/badges/:badgeId', adminController.revokeBadge);

/**
 * Story Moderation & Editorial Curation
 * @route   GET   /api/v1/admin/stories              — List all stories incl. drafts (Admin only)
 * @route   PATCH /api/v1/admin/stories/:id/status   — Publish or takedown story (Admin only)
 * @route   PATCH /api/v1/admin/stories/:id/tags     — Curate editorial tags (Admin only)
 * @route   PATCH /api/v1/admin/stories/:id/featured — Toggle featured status (Admin only)
 */
router.get('/stories', validate(adminStoriesQuerySchema, 'query'), adminController.getStories);
router.patch('/stories/:id/status', validate(updateStoryStatusSchema), adminController.updateStoryStatus);
router.patch('/stories/:id/tags', validate(updateStoryTagsSchema), adminController.updateStoryTags);
router.patch('/stories/:id/featured', validate(toggleStoryFeaturedSchema), adminController.toggleStoryFeatured);
router.patch('/stories/:id/suspend', validate(suspendStorySchema), adminController.suspendStory);

/**
 * Community & Comment Moderation
 * @route   DELETE /api/v1/admin/comments/:commentId  — Remove abusive comment & replies (Admin only)
 * @route   DELETE /api/v1/admin/discussions/:id     — Remove inappropriate discussion (Admin only)
 * @route   PATCH  /api/v1/admin/discussions/:id/pin — Pin or unpin a discussion (Admin only)
 */
router.delete('/comments/:commentId', adminController.deleteComment);
router.delete('/discussions/:id', adminController.deleteDiscussion);
router.patch('/discussions/:id/pin', validate(pinDiscussionSchema), adminController.pinDiscussion);

/**
 * Support Tickets & Patronage Donations
 * @route   GET   /api/v1/admin/tickets              — List & filter support tickets (Admin only)
 * @route   PATCH /api/v1/admin/tickets/:id          — Update ticket status/priority/note (Admin only)
 * @route   GET   /api/v1/admin/donations            — List & filter donations/tips (Admin only)
 * @route   PATCH /api/v1/admin/donations/:id/verify — Manually verify bank/crypto donation (Admin only)
 */
router.get('/tickets', validate(adminTicketsQuerySchema, 'query'), adminController.getTickets);
router.patch('/tickets/:id', validate(updateTicketSchema), adminController.updateTicket);
router.get('/donations', validate(adminDonationsQuerySchema, 'query'), adminController.getDonations);
router.patch('/donations/:id/verify', validate(verifyDonationSchema), adminController.verifyDonation);

/**
 * System, Cache, Outbox & Broadcast Operations
 * @route   GET  /api/v1/admin/system/health     — Deep DB/Valkey/Outbox diagnostics (Admin only)
 * @route   POST /api/v1/admin/cache/flush       — Flush feed or all cache keys (Admin only)
 * @route   GET  /api/v1/admin/outbox            — Inspect outbox & dead-letter events (Admin only)
 * @route   POST /api/v1/admin/outbox/:id/retry  — Re-queue & process an outbox event (Admin only)
 * @route   POST /api/v1/admin/announcements     — Broadcast system announcement (Admin only)
 */
router.get('/system/health', adminController.getSystemHealth);
router.post('/cache/flush', validate(flushCacheSchema), adminController.flushCache);
router.get('/outbox', validate(adminOutboxQuerySchema, 'query'), adminController.getOutboxEvents);
router.post('/outbox/:id/retry', adminController.retryOutboxEvent);
router.post('/announcements', validate(broadcastAnnouncementSchema), adminController.broadcastAnnouncement);

export default router;
