import { Request, Response } from 'express';
import asyncHandler from '../utils/asyncHandler';
import ApiResponse from '../utils/ApiResponse';
import * as adminService from '../services/admin.service';

/**
 * GET /api/v1/admin/stats
 * Returns aggregated platform metrics and system health (Admin only).
 */
export const getStats = asyncHandler(async (_req: Request, res: Response): Promise<void> => {
  const stats = await adminService.getPlatformStats();
  res.status(200).json(new ApiResponse(200, stats, 'Platform statistics fetched successfully'));
});

/**
 * GET /api/v1/admin/users
 * Paginated user directory with filters and search (Admin only).
 */
export const getUsers = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.listUsers(req.query as any);
  res.status(200).json(new ApiResponse(200, result, 'Users fetched successfully'));
});

/**
 * GET /api/v1/admin/users/:id
 * Full user details with activity & story summary (Admin only).
 */
export const getUserById = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const detail = await adminService.getUserDetail(req.params['id']!);
  res.status(200).json(new ApiResponse(200, detail, 'User details fetched successfully'));
});

/**
 * PATCH /api/v1/admin/users/:id/role
 * Promote or demote a user's role (Admin only).
 */
export const updateUserRole = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const user = await adminService.updateUserRole(
    req.params['id']!,
    req.user!._id.toString(),
    req.body.role
  );
  res.status(200).json(new ApiResponse(200, { user }, 'User role updated successfully'));
});

/**
 * PATCH /api/v1/admin/users/:id/status
 * Suspend/unsuspend or verify a user account (Admin only).
 */
export const updateUserStatus = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const user = await adminService.updateUserStatus(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(new ApiResponse(200, { user }, 'User account status updated successfully'));
});

/**
 * POST /api/v1/admin/users/:id/badges
 * Award or update a badge on a storyteller profile (Admin only).
 */
export const awardBadge = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const user = await adminService.awardUserBadge(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(new ApiResponse(200, { user }, 'Badge awarded successfully'));
});

/**
 * DELETE /api/v1/admin/users/:id/badges/:badgeId
 * Revoke a badge from a storyteller profile (Admin only).
 */
export const revokeBadge = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const user = await adminService.revokeUserBadge(req.params['id']!, req.params['badgeId']!);
  res.status(200).json(new ApiResponse(200, { user }, 'Badge revoked successfully'));
});

/**
 * GET /api/v1/admin/stories
 * List all stories across draft/ongoing/completed statuses (Admin only).
 */
export const getStories = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.listAdminStories(req.query as any);
  res.status(200).json(new ApiResponse(200, result, 'Stories fetched successfully'));
});

/**
 * PATCH /api/v1/admin/stories/:id/status
 * Publish, complete, or takedown a story to draft (Admin only).
 */
export const updateStoryStatus = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const story = await adminService.updateAdminStoryStatus(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(new ApiResponse(200, { story }, 'Story status updated successfully'));
});

/**
 * PATCH /api/v1/admin/stories/:id/tags
 * Curate editorial tags on a story (Admin only).
 */
export const updateStoryTags = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const story = await adminService.updateAdminStoryTags(req.params['id']!, req.body);
  res.status(200).json(new ApiResponse(200, { story }, 'Story tags updated successfully'));
});

/**
 * PATCH /api/v1/admin/stories/:id/featured
 * Feature or unfeature a story for editorial placement (Admin only).
 */
export const toggleStoryFeatured = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const { featured } = req.body as { featured: boolean };
  const story = await adminService.toggleAdminStoryFeatured(
    req.params['id']!,
    featured,
    req.user!._id.toString()
  );
  res.status(200).json(
    new ApiResponse(200, { story }, featured ? 'Story featured successfully' : 'Story unfeatured successfully')
  );
});

/**
 * DELETE /api/v1/admin/comments/:commentId
 * Remove an abusive comment and its replies (Admin only).
 */
export const deleteComment = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  await adminService.deleteAdminComment(
    req.user!._id.toString(),
    req.params['commentId']!
  );
  res.status(200).json(new ApiResponse(200, null, 'Comment deleted successfully'));
});

/**
 * DELETE /api/v1/admin/discussions/:id
 * Remove an inappropriate Community Lore Agora discussion (Admin only).
 */
export const deleteDiscussion = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  await adminService.deleteAdminDiscussion(
    req.user!._id.toString(),
    req.params['id']!
  );
  res.status(200).json(new ApiResponse(200, null, 'Discussion deleted successfully'));
});

/**
 * PATCH /api/v1/admin/discussions/:id/pin
 * Pin or unpin a Community Lore Agora discussion (Admin only).
 */
export const pinDiscussion = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const { isPinned } = req.body as { isPinned: boolean };
  const discussion = await adminService.pinAdminDiscussion(req.params['id']!, isPinned);
  res.status(200).json(
    new ApiResponse(
      200,
      { discussion },
      isPinned ? 'Discussion pinned successfully' : 'Discussion unpinned successfully'
    )
  );
});

/**
 * GET /api/v1/admin/tickets
 * List & filter Help Center support tickets (Admin only).
 */
export const getTickets = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.listAdminTickets(req.query as any);
  res.status(200).json(new ApiResponse(200, result, 'Support tickets retrieved successfully'));
});

/**
 * PATCH /api/v1/admin/tickets/:id
 * Update support ticket status, priority, or admin note (Admin only).
 */
export const updateTicket = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const ticket = await adminService.updateAdminTicket(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(new ApiResponse(200, { ticket }, 'Support ticket updated successfully'));
});

/**
 * GET /api/v1/admin/donations
 * List & filter platform and author donations (Admin only).
 */
export const getDonations = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.listAdminDonations(req.query as any);
  res.status(200).json(new ApiResponse(200, result, 'Donations retrieved successfully'));
});

/**
 * PATCH /api/v1/admin/donations/:id/verify
 * Manually verify or reject a bank_transfer/crypto donation (Admin only).
 */
export const verifyDonation = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.verifyAdminDonation(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(new ApiResponse(200, result, result.message || 'Donation status updated'));
});

/**
 * GET /api/v1/admin/system/health
 * Return deep database, Valkey/cache, outbox queue, and runtime health (Admin only).
 */
export const getSystemHealth = asyncHandler(async (_req: Request, res: Response): Promise<void> => {
  const health = await adminService.getAdminSystemHealth();
  res.status(200).json(new ApiResponse(200, health, 'System health diagnostics retrieved'));
});

/**
 * POST /api/v1/admin/cache/flush
 * Flush feed caches or all cached entries (Admin only).
 */
export const flushCache = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const { scope } = req.body as { scope?: 'feeds' | 'all' };
  const result = await adminService.flushAdminCache(scope || 'feeds');
  res.status(200).json(new ApiResponse(200, result, `Cache flushed (${result.scope})`));
});

/**
 * GET /api/v1/admin/outbox
 * Inspect outbox events and dead-letter queue (Admin only).
 */
export const getOutboxEvents = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.listAdminOutbox(req.query as any);
  res.status(200).json(new ApiResponse(200, result, 'Outbox events retrieved successfully'));
});

/**
 * POST /api/v1/admin/outbox/:id/retry
 * Re-queue and retry an outbox event (Admin only).
 */
export const retryOutboxEvent = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const event = await adminService.retryAdminOutboxEvent(req.params['id']!);
  res.status(200).json(new ApiResponse(200, { event }, 'Outbox event re-queued and processed'));
});

/**
 * POST /api/v1/admin/announcements
 * Broadcast a system announcement notification to users (Admin only).
 */
export const broadcastAnnouncement = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.broadcastAdminAnnouncement(
    req.user!._id.toString(),
    req.body
  );
  res.status(201).json(
    new ApiResponse(
      201,
      result,
      `Announcement broadcast to ${result.recipientsCount} user(s)`
    )
  );
});

/**
 * PATCH /api/v1/admin/users/:id/suspend
 * Block/suspend or unblock/unsuspend a user account (Admin only).
 */
export const suspendUser = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const user = await adminService.suspendAdminUser(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(
    new ApiResponse(
      200,
      { user },
      user.isSuspended ? 'User suspended and hidden from public view' : 'User unsuspended successfully'
    )
  );
});

/**
 * PATCH /api/v1/admin/stories/:id/suspend
 * Suspend or unsuspend a story so it is hidden from all public views (Admin only).
 */
export const suspendStory = asyncHandler(async (req: Request, res: Response): Promise<void> => {
  const story = await adminService.suspendAdminStory(
    req.params['id']!,
    req.user!._id.toString(),
    req.body
  );
  res.status(200).json(
    new ApiResponse(
      200,
      { story },
      story.isSuspended ? 'Story suspended and hidden from public view' : 'Story unsuspended successfully'
    )
  );
});
