import mongoose, { Types } from 'mongoose';
import User from '../models/user.model';
import Story from '../models/story.model';
import Comment from '../models/comment.model';
import Discussion from '../models/discussion.model';
import Donation from '../models/donation.model';
import SupportTicket, { TicketCategory, TicketPriority, TicketStatus } from '../models/ticket.model';
import Notification from '../models/notification.model';
import Outbox from '../models/outbox.model';
import env from '../config/env';
import ApiError from '../utils/ApiError';
import { escapeRegex } from '../utils/regex';
import cacheService from './cache.service';
import { createNotification } from './notification.service';
import {
  publishEvent,
  processPendingEvents,
  MAX_OUTBOX_ATTEMPTS,
} from './outbox.service';
import { invalidateAllStoryFeedCaches, setStoryFeatured } from './story.service';
import { deleteComment as deleteCommentByRole } from './comment.service';
import { deleteDiscussion as deleteDiscussionByRole } from './discussion.service';
import { adminVerifyDonation } from './support.service';
import { STORY_PUBLISHED, STORY_UNPUBLISHED, STORY_UPDATED } from '../events/types';
import { UserRole } from '../interfaces/user.interface';
import { StoryStatus } from '../interfaces/story.interface';

export interface PlatformStatsResult {
  users: {
    total: number;
    verified: number;
    unverified: number;
    suspended: number;
    admins: number;
    newLast7Days: number;
    newLast30Days: number;
  };
  stories: {
    total: number;
    byStatus: {
      draft: number;
      ongoing: number;
      completed: number;
    };
    featured: number;
    withAudioNarration: number;
    engagement: {
      totalReads: number;
      totalLikes: number;
      totalBookmarks: number;
      totalComments: number;
    };
  };
  community: {
    discussions: number;
    comments: number;
  };
  donations: {
    successfulCount: number;
    pendingCount: number;
    failedCount: number;
    revenueByCurrency: { currency: string; totalAmount: number; count: number }[];
  };
  supportTickets: {
    total: number;
    byStatus: {
      open: number;
      in_progress: number;
      resolved: number;
      closed: number;
    };
  };
  system: {
    database: 'connected' | 'disconnected';
    cache: 'valkey' | 'memory';
    cacheState: string;
    outbox: {
      pending: number;
      exhausted: number;
    };
  };
  generatedAt: string;
}

/**
 * Aggregates platform-wide metrics and operational health for the admin dashboard.
 */
export const getPlatformStats = async (): Promise<PlatformStatsResult> => {
  const now = Date.now();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    verifiedUsers,
    suspendedUsers,
    adminUsers,
    newUsers7d,
    newUsers30d,
    storyStatusAgg,
    featuredStories,
    audioStories,
    storyEngagementAgg,
    totalDiscussions,
    totalComments,
    donationStatusAgg,
    donationRevenueAgg,
    ticketStatusAgg,
    pendingOutbox,
    exhaustedOutbox,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isEmailVerified: true }),
    User.countDocuments({ isSuspended: true }),
    User.countDocuments({ role: 'admin' }),
    User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    User.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    Story.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Story.countDocuments({ featured: true }),
    Story.countDocuments({ hasAudioNarration: true }),
    Story.aggregate([
      {
        $group: {
          _id: null,
          totalReads: { $sum: { $ifNull: ['$readsCount', 0] } },
          totalLikes: { $sum: { $ifNull: ['$likesCount', 0] } },
          totalBookmarks: { $sum: { $ifNull: ['$bookmarksCount', 0] } },
          totalComments: { $sum: { $ifNull: ['$commentsCount', 0] } },
        },
      },
    ]),
    Discussion.countDocuments(),
    Comment.countDocuments(),
    Donation.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Donation.aggregate([
      { $match: { status: 'success' } },
      {
        $group: {
          _id: '$currency',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { totalAmount: -1 } },
    ]),
    SupportTicket.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Outbox.countDocuments({ processed: false }),
    Outbox.countDocuments({ processed: true, attempts: { $gte: 5 } }),
  ]);

  const storyCounts = { draft: 0, ongoing: 0, completed: 0 };
  for (const row of storyStatusAgg) {
    if (row._id === 'draft' || row._id === 'ongoing' || row._id === 'completed') {
      storyCounts[row._id as keyof typeof storyCounts] = row.count;
    }
  }

  const engagement = storyEngagementAgg[0] || {
    totalReads: 0,
    totalLikes: 0,
    totalBookmarks: 0,
    totalComments: 0,
  };

  const donationCounts = { pending: 0, success: 0, failed: 0 };
  for (const row of donationStatusAgg) {
    if (row._id === 'pending' || row._id === 'success' || row._id === 'failed') {
      donationCounts[row._id as keyof typeof donationCounts] = row.count;
    }
  }

  const ticketCounts = { open: 0, in_progress: 0, resolved: 0, closed: 0 };
  for (const row of ticketStatusAgg) {
    if (
      row._id === 'open' ||
      row._id === 'in_progress' ||
      row._id === 'resolved' ||
      row._id === 'closed'
    ) {
      ticketCounts[row._id as keyof typeof ticketCounts] = row.count;
    }
  }

  return {
    users: {
      total: totalUsers,
      verified: verifiedUsers,
      unverified: Math.max(0, totalUsers - verifiedUsers),
      suspended: suspendedUsers,
      admins: adminUsers,
      newLast7Days: newUsers7d,
      newLast30Days: newUsers30d,
    },
    stories: {
      total: storyCounts.draft + storyCounts.ongoing + storyCounts.completed,
      byStatus: storyCounts,
      featured: featuredStories,
      withAudioNarration: audioStories,
      engagement: {
        totalReads: engagement.totalReads || 0,
        totalLikes: engagement.totalLikes || 0,
        totalBookmarks: engagement.totalBookmarks || 0,
        totalComments: engagement.totalComments || 0,
      },
    },
    community: {
      discussions: totalDiscussions,
      comments: totalComments,
    },
    donations: {
      successfulCount: donationCounts.success,
      pendingCount: donationCounts.pending,
      failedCount: donationCounts.failed,
      revenueByCurrency: donationRevenueAgg.map((r) => ({
        currency: r._id || 'NGN',
        totalAmount: r.totalAmount || 0,
        count: r.count || 0,
      })),
    },
    supportTickets: {
      total:
        ticketCounts.open +
        ticketCounts.in_progress +
        ticketCounts.resolved +
        ticketCounts.closed,
      byStatus: ticketCounts,
    },
    system: {
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      cache: cacheService.status(),
      cacheState: cacheService.clientState(),
      outbox: {
        pending: pendingOutbox,
        exhausted: exhaustedOutbox,
      },
    },
    generatedAt: new Date().toISOString(),
  };
};

export interface AdminUsersQuery {
  page?: number;
  limit?: number;
  search?: string;
  role?: UserRole;
  isEmailVerified?: boolean;
  isSuspended?: boolean;
  sortBy?: 'newest' | 'oldest' | 'followers';
}

/**
 * Lists users with pagination, search, and account status/role filters.
 */
export const listUsers = async (
  params: AdminUsersQuery
): Promise<{
  users: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(params.limit) || 20));
  const skip = (page - 1) * limit;

  const filter: Record<string, any> = {};
  if (params.role) filter.role = params.role;
  if (typeof params.isEmailVerified === 'boolean') filter.isEmailVerified = params.isEmailVerified;
  if (typeof params.isSuspended === 'boolean') {
    filter.isSuspended = params.isSuspended ? true : { $ne: true };
  }

  if (params.search && params.search.trim()) {
    const regex = new RegExp(escapeRegex(params.search.trim()), 'i');
    filter.$or = [
      { name: regex },
      { email: regex },
      { username: regex },
      { penName: regex },
      { traditionSpecialty: regex },
    ];
  }

  let sort: Record<string, any> = { createdAt: -1 };
  if (params.sortBy === 'oldest') {
    sort = { createdAt: 1 };
  } else if (params.sortBy === 'followers') {
    sort = { followersCount: -1, createdAt: -1 };
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .select('name email username penName avatarUrl country traditionSpecialty role isEmailVerified isSuspended suspendedReason followersCount followingCount badges createdAt updatedAt')
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return {
    users,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/**
 * Returns full user profile along with authored story and activity summaries.
 */
export const getUserDetail = async (userId: string): Promise<any> => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, 'Invalid user ID');
  }

  const user = await User.findById(userId)
    .select('-password -emailVerificationOtp -emailVerificationOtpExpires -resetPasswordOtp -resetPasswordOtpExpires')
    .lean();

  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  const [storyStatsAgg, donationsMadeCount, tipsReceivedCount, ticketsCount] = await Promise.all([
    Story.aggregate([
      { $match: { author: new Types.ObjectId(userId) } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          reads: { $sum: { $ifNull: ['$readsCount', 0] } },
          likes: { $sum: { $ifNull: ['$likesCount', 0] } },
        },
      },
    ]),
    Donation.countDocuments({ donor: new Types.ObjectId(userId), status: 'success' }),
    Donation.countDocuments({ author: new Types.ObjectId(userId), status: 'success' }),
    SupportTicket.countDocuments({ user: new Types.ObjectId(userId) }),
  ]);

  const byStatus = { draft: 0, ongoing: 0, completed: 0 };
  let totalReads = 0;
  let totalLikes = 0;

  for (const row of storyStatsAgg) {
    if (row._id === 'draft' || row._id === 'ongoing' || row._id === 'completed') {
      byStatus[row._id as keyof typeof byStatus] = row.count;
    }
    totalReads += row.reads || 0;
    totalLikes += row.likes || 0;
  }

  return {
    user,
    stats: {
      stories: {
        total: byStatus.draft + byStatus.ongoing + byStatus.completed,
        byStatus,
        totalReads,
        totalLikes,
      },
      donationsMadeCount,
      tipsReceivedCount,
      ticketsCount,
    },
  };
};

/**
 * Promotes or demotes a user's role (prevents self-demotion and removing the last admin).
 */
export const updateUserRole = async (
  targetUserId: string,
  actorUserId: string,
  role: UserRole
): Promise<any> => {
  if (!Types.ObjectId.isValid(targetUserId)) {
    throw new ApiError(400, 'Invalid user ID');
  }

  if (targetUserId === actorUserId && role !== 'admin') {
    throw new ApiError(400, 'You cannot demote your own admin account');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  if (user.role === 'admin' && role !== 'admin') {
    const adminCount = await User.countDocuments({ role: 'admin' });
    if (adminCount <= 1) {
      throw new ApiError(400, 'Cannot demote the last remaining admin');
    }
  }

  user.role = role;
  await user.save({ validateBeforeSave: false });
  return user;
};

/**
 * Suspends/unsuspends a user account or updates email verification status.
 */
export const updateUserStatus = async (
  targetUserId: string,
  actorUserId: string,
  payload: {
    isSuspended?: boolean;
    suspendedReason?: string;
    isEmailVerified?: boolean;
  }
): Promise<any> => {
  if (!Types.ObjectId.isValid(targetUserId)) {
    throw new ApiError(400, 'Invalid user ID');
  }

  if (targetUserId === actorUserId && payload.isSuspended === true) {
    throw new ApiError(400, 'You cannot suspend your own admin account');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  if (typeof payload.isSuspended === 'boolean') {
    user.isSuspended = payload.isSuspended;
    user.suspendedReason = payload.isSuspended
      ? payload.suspendedReason?.trim() || 'Suspended by administrator'
      : undefined;
  }

  if (typeof payload.isEmailVerified === 'boolean') {
    user.isEmailVerified = payload.isEmailVerified;
    if (payload.isEmailVerified) {
      user.emailVerificationOtp = undefined;
      user.emailVerificationOtpExpires = undefined;
    }
  }

  await user.save({ validateBeforeSave: false });
  if (typeof payload.isSuspended === 'boolean') {
    await invalidateAllStoryFeedCaches();
  }
  return user;
};

/**
 * Convenience wrapper to block/suspend or unblock/unsuspend a user account.
 */
export const suspendAdminUser = async (
  targetUserId: string,
  actorUserId: string,
  payload: { isSuspended: boolean; reason?: string; suspendedReason?: string }
): Promise<any> => {
  return updateUserStatus(targetUserId, actorUserId, {
    isSuspended: payload.isSuspended,
    suspendedReason: payload.reason ?? payload.suspendedReason,
  });
};

/**
 * Awards or updates a curated storyteller badge on a user's profile.
 */
export const awardUserBadge = async (
  targetUserId: string,
  actorUserId: string,
  badgeInput: {
    id: string;
    name: string;
    description: string;
    iconName?: string;
    tier?: string;
  }
): Promise<any> => {
  if (!Types.ObjectId.isValid(targetUserId)) {
    throw new ApiError(400, 'Invalid user ID');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  const badge = {
    id: badgeInput.id.trim(),
    name: badgeInput.name.trim(),
    description: badgeInput.description.trim(),
    iconName: badgeInput.iconName || 'Award',
    tier: badgeInput.tier || 'gold',
    unlockedAt: new Date(),
  };

  const existingIdx = (user.badges || []).findIndex((b) => b.id === badge.id);
  if (existingIdx >= 0) {
    user.badges[existingIdx] = badge;
  } else {
    user.badges.push(badge);
  }

  await user.save({ validateBeforeSave: false });

  try {
    await createNotification({
      recipient: user._id,
      actor: actorUserId,
      actorName: 'Inkoma Editorial',
      type: 'system',
      title: `Badge Unlocked: ${badge.name}`,
      message: `Congratulations! You have been awarded the "${badge.name}" badge: ${badge.description}`,
      link: `/profile/${user.username || user._id}`,
      metadata: { badgeId: badge.id, tier: badge.tier },
    });
  } catch {
    // Non-blocking notification
  }

  return user;
};

/**
 * Revokes a badge from a user's profile.
 */
export const revokeUserBadge = async (targetUserId: string, badgeId: string): Promise<any> => {
  if (!Types.ObjectId.isValid(targetUserId)) {
    throw new ApiError(400, 'Invalid user ID');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  const initialCount = (user.badges || []).length;
  user.badges = (user.badges || []).filter((b) => b.id !== badgeId);

  if (user.badges.length === initialCount) {
    throw new ApiError(404, 'Badge not found on this user');
  }

  await user.save({ validateBeforeSave: false });
  return user;
};

export interface AdminStoriesQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: StoryStatus;
  featured?: boolean;
  isSuspended?: boolean;
  tradition?: string;
  mainGenre?: string;
  author?: string;
  sortBy?: 'newest' | 'oldest' | 'trending' | 'most_liked';
}

/**
 * Lists all stories (including drafts) for admin moderation and editorial curation.
 */
export const listAdminStories = async (
  params: AdminStoriesQuery
): Promise<{
  stories: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(params.limit) || 20));
  const skip = (page - 1) * limit;

  const filter: Record<string, any> = {};
  if (params.status) filter.status = params.status;
  if (typeof params.featured === 'boolean') {
    filter.featured = params.featured ? true : { $ne: true };
  }
  if (typeof params.isSuspended === 'boolean') {
    filter.isSuspended = params.isSuspended ? true : { $ne: true };
  }
  if (params.tradition) {
    filter.tradition = new RegExp(`^${escapeRegex(params.tradition)}$`, 'i');
  }
  if (params.mainGenre) {
    filter.mainGenre = new RegExp(`^${escapeRegex(params.mainGenre)}$`, 'i');
  }
  if (params.author) {
    if (Types.ObjectId.isValid(params.author)) {
      filter.author = new Types.ObjectId(params.author);
    } else {
      const authorRe = new RegExp(escapeRegex(params.author), 'i');
      filter.$and = [...(filter.$and || []), { $or: [{ authorName: authorRe }, { authorPenName: authorRe }] }];
    }
  }
  if (params.search && params.search.trim()) {
    const searchRe = new RegExp(escapeRegex(params.search.trim()), 'i');
    filter.$and = [
      ...(filter.$and || []),
      {
        $or: [
          { title: searchRe },
          { synopsis: searchRe },
          { authorName: searchRe },
          { authorPenName: searchRe },
          { tags: searchRe },
        ],
      },
    ];
  }

  let sort: Record<string, any> = { createdAt: -1 };
  if (params.sortBy === 'oldest') {
    sort = { createdAt: 1 };
  } else if (params.sortBy === 'trending') {
    sort = { readsCount: -1, likesCount: -1, updatedAt: -1 };
  } else if (params.sortBy === 'most_liked') {
    sort = { likesCount: -1, readsCount: -1, createdAt: -1 };
  }

  const [stories, total] = await Promise.all([
    Story.find(filter)
      .select(
        'title slug coverImage mainGenre subGenres tradition tags status featured featuredAt isSuspended suspendedReason suspendedAt author authorName authorPenName totalChapters estimatedReadTime readsCount likesCount bookmarksCount commentsCount publishedAt createdAt updatedAt'
      )
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    Story.countDocuments(filter),
  ]);

  return {
    stories,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/**
 * Updates a story's publication status (publish, complete, or takedown to draft),
 * refreshing caches, emitting outbox events, and notifying the author.
 */
export const updateAdminStoryStatus = async (
  storyId: string,
  actorUserId: string,
  payload: { status: StoryStatus; reason?: string }
): Promise<any> => {
  if (!Types.ObjectId.isValid(storyId)) {
    throw new ApiError(400, 'Invalid story ID');
  }

  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  const prevStatus = story.status;
  const nextStatus = payload.status;
  const wasPublished = prevStatus === 'ongoing' || prevStatus === 'completed';
  const willBePublished = nextStatus === 'ongoing' || nextStatus === 'completed';
  const now = new Date();

  story.status = nextStatus;
  if (!wasPublished && willBePublished) {
    if (!story.tags.includes('New Release')) {
      story.tags = ['New Release', ...story.tags];
    }
    story.publishedAt = story.publishedAt || now;
  }
  await story.save({ validateBeforeSave: false });

  await invalidateAllStoryFeedCaches();

  if (!wasPublished && willBePublished) {
    await cacheService.addToSortedSet(
      'feed:new_releases',
      new Date(story.publishedAt || now).getTime(),
      story._id.toString()
    );
    await publishEvent(STORY_PUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  } else if (wasPublished && !willBePublished) {
    await publishEvent(STORY_UNPUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  } else {
    await publishEvent(STORY_UPDATED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  }

  if (prevStatus !== nextStatus && story.author) {
    const actionLabel = willBePublished ? 'published' : 'moved to draft';
    const reasonSuffix = payload.reason?.trim() ? ` Reason: ${payload.reason.trim()}` : '';
    try {
      await createNotification({
        recipient: story.author,
        actor: actorUserId,
        actorName: 'Inkoma Editorial',
        type: 'system',
        title: `Story Status Updated: ${story.title}`,
        message: `Your manuscript "${story.title}" has been ${actionLabel} by an administrator.${reasonSuffix}`,
        link: `/story/${story.slug || story._id}`,
        metadata: { storyId: story._id, status: nextStatus },
      });
    } catch {
      // Non-blocking notification
    }
  }

  return story;
};

/**
 * Curates editorial tags on a story (replace via `tags` or increment via `add`/`remove`).
 */
export const updateAdminStoryTags = async (
  storyId: string,
  payload: { tags?: string[]; add?: string[]; remove?: string[] }
): Promise<any> => {
  if (!Types.ObjectId.isValid(storyId)) {
    throw new ApiError(400, 'Invalid story ID');
  }

  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  let nextTags = new Set<string>(
    Array.isArray(payload.tags) ? payload.tags.map((t) => t.trim()).filter(Boolean) : story.tags || []
  );

  if (Array.isArray(payload.add)) {
    for (const t of payload.add) {
      const clean = t.trim();
      if (clean) nextTags.add(clean);
    }
  }

  if (Array.isArray(payload.remove)) {
    const removeLower = new Set(payload.remove.map((t) => t.trim().toLowerCase()).filter(Boolean));
    nextTags = new Set(Array.from(nextTags).filter((t) => !removeLower.has(t.toLowerCase())));
  }

  story.tags = Array.from(nextTags);
  await story.save({ validateBeforeSave: false });

  await invalidateAllStoryFeedCaches();
  await publishEvent(STORY_UPDATED, {
    storyId: story._id.toString(),
    title: story.title,
    status: story.status,
  });

  return story;
};

export const toggleAdminStoryFeatured = setStoryFeatured;

/**
 * Deletes any story comment (and its child replies) as an admin moderator.
 */
export const deleteAdminComment = async (
  adminId: string,
  commentId: string
): Promise<void> => {
  await deleteCommentByRole(adminId, commentId, 'admin');
};

/**
 * Deletes any Community Lore Agora discussion thread as an admin moderator.
 */
export const deleteAdminDiscussion = async (
  adminId: string,
  discussionId: string
): Promise<void> => {
  await deleteDiscussionByRole(adminId, discussionId, 'admin');
};

/**
 * Pins or unpins a Community Lore Agora discussion thread (Admin only).
 */
export const pinAdminDiscussion = async (
  discussionId: string,
  isPinned: boolean
): Promise<any> => {
  if (!Types.ObjectId.isValid(discussionId)) {
    throw new ApiError(400, 'Invalid discussion ID');
  }

  const discussion = await Discussion.findByIdAndUpdate(
    discussionId,
    { isPinned },
    { new: true }
  );

  if (!discussion) {
    throw new ApiError(404, 'Discussion not found');
  }

  return discussion;
};

export interface AdminTicketsQuery {
  page?: number;
  limit?: number;
  status?: TicketStatus;
  priority?: TicketPriority;
  category?: TicketCategory;
  search?: string;
  sortBy?: 'newest' | 'oldest';
}

/**
 * Lists and filters Help Center support tickets (Admin only).
 */
export const listAdminTickets = async (
  params: AdminTicketsQuery
): Promise<{
  tickets: any[];
  statusCounts: Record<string, number>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(params.limit) || 20));
  const skip = (page - 1) * limit;

  const filter: Record<string, any> = {};
  if (params.status) filter.status = params.status;
  if (params.priority) filter.priority = params.priority;
  if (params.category) filter.category = params.category;

  if (params.search && params.search.trim()) {
    const searchRe = new RegExp(escapeRegex(params.search.trim()), 'i');
    filter.$or = [
      { ticketNumber: searchRe },
      { name: searchRe },
      { email: searchRe },
      { subject: searchRe },
      { message: searchRe },
    ];
  }

  const sort: Record<string, any> = params.sortBy === 'oldest' ? { createdAt: 1 } : { createdAt: -1 };

  const [tickets, total, statusBuckets] = await Promise.all([
    SupportTicket.find(filter)
      .populate('user', 'name username penName email')
      .populate('resolvedBy', 'name username')
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    SupportTicket.countDocuments(filter),
    SupportTicket.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const statusCounts: Record<string, number> = {
    open: 0,
    in_progress: 0,
    resolved: 0,
    closed: 0,
  };
  for (const row of statusBuckets) {
    if (row._id) statusCounts[row._id] = row.count;
  }

  return {
    tickets,
    statusCounts,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/**
 * Updates a support ticket's status, priority, or admin note (Admin only).
 */
export const updateAdminTicket = async (
  ticketId: string,
  adminUserId: string,
  payload: { status?: TicketStatus; priority?: TicketPriority; adminNote?: string }
): Promise<any> => {
  if (!Types.ObjectId.isValid(ticketId)) {
    throw new ApiError(400, 'Invalid ticket ID');
  }

  const ticket = await SupportTicket.findById(ticketId);
  if (!ticket) {
    throw new ApiError(404, 'Support ticket not found');
  }

  const prevStatus = ticket.status;
  if (payload.status) {
    ticket.status = payload.status;
    if (payload.status === 'resolved' || payload.status === 'closed') {
      ticket.resolvedBy = new Types.ObjectId(adminUserId);
      ticket.resolvedAt = new Date();
    } else if (payload.status === 'open') {
      ticket.resolvedBy = undefined;
      ticket.resolvedAt = undefined;
    }
  }
  if (payload.priority) {
    ticket.priority = payload.priority;
  }
  if (typeof payload.adminNote === 'string') {
    ticket.adminNote = payload.adminNote.trim();
  }

  await ticket.save();

  if (ticket.user && (payload.status && payload.status !== prevStatus)) {
    try {
      await createNotification({
        recipient: ticket.user,
        actor: adminUserId,
        actorName: 'Inkoma Support',
        type: 'system',
        title: `Ticket ${ticket.ticketNumber} Updated`,
        message: `Your support ticket "${ticket.subject}" is now marked as ${ticket.status.replace('_', ' ')}.`,
        link: '/help',
        metadata: { ticketId: ticket._id, ticketNumber: ticket.ticketNumber, status: ticket.status },
      });
    } catch {
      // Non-blocking notification
    }
  }

  return ticket;
};

export interface AdminDonationsQuery {
  page?: number;
  limit?: number;
  status?: 'pending' | 'success' | 'failed';
  paymentMethod?: 'paystack' | 'bank_transfer' | 'crypto';
  targetType?: 'platform' | 'author';
  search?: string;
  sortBy?: 'newest' | 'oldest' | 'amount';
}

/**
 * Lists and filters platform & author patronage donations (Admin only).
 */
export const listAdminDonations = async (
  params: AdminDonationsQuery
): Promise<{
  donations: any[];
  summary: { byCurrency: Record<string, { totalAmount: number; count: number }> };
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(params.limit) || 20));
  const skip = (page - 1) * limit;

  const filter: Record<string, any> = {};
  if (params.status) filter.status = params.status;
  if (params.paymentMethod) filter.paymentMethod = params.paymentMethod;
  if (params.targetType) filter.targetType = params.targetType;

  if (params.search && params.search.trim()) {
    const searchRe = new RegExp(escapeRegex(params.search.trim()), 'i');
    filter.$or = [
      { reference: searchRe },
      { donorName: searchRe },
      { donorEmail: searchRe },
    ];
  }

  let sort: Record<string, any> = { createdAt: -1 };
  if (params.sortBy === 'oldest') {
    sort = { createdAt: 1 };
  } else if (params.sortBy === 'amount') {
    sort = { amount: -1, createdAt: -1 };
  }

  const [donations, total, verifiedTotals] = await Promise.all([
    Donation.find(filter)
      .populate('donor', 'name username penName email')
      .populate('author', 'name username penName')
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    Donation.countDocuments(filter),
    Donation.aggregate([
      { $match: { status: 'success' } },
      {
        $group: {
          _id: '$currency',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const byCurrency: Record<string, { totalAmount: number; count: number }> = {};
  for (const row of verifiedTotals) {
    if (row._id) {
      byCurrency[row._id] = {
        totalAmount: row.totalAmount || 0,
        count: row.count || 0,
      };
    }
  }

  return {
    donations,
    summary: { byCurrency },
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/**
 * Manually confirms or rejects a bank transfer, crypto, or pending donation (Admin only).
 */
export const verifyAdminDonation = async (
  donationId: string,
  adminUserId: string,
  payload: { status?: 'success' | 'failed'; note?: string }
): Promise<any> => {
  return adminVerifyDonation(
    donationId,
    adminUserId,
    payload.status || 'success',
    payload.note
  );
};

/**
 * Returns deep operational health across MongoDB, Valkey/cache, outbox queue, and Node runtime.
 */
export const getAdminSystemHealth = async (): Promise<any> => {
  const [cachePing, pendingOutbox, processedOutbox, deadLetterOutbox, lockedOutbox] =
    await Promise.all([
      cacheService.ping(),
      Outbox.countDocuments({ processed: false }),
      Outbox.countDocuments({ processed: true, attempts: { $lt: MAX_OUTBOX_ATTEMPTS } }),
      Outbox.countDocuments({ processed: true, attempts: { $gte: MAX_OUTBOX_ATTEMPTS } }),
      Outbox.countDocuments({ processed: false, lockedAt: { $ne: null } }),
    ]);

  return {
    status: mongoose.connection.readyState === 1 ? 'ok' : 'degraded',
    database: {
      state: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      readyState: mongoose.connection.readyState,
      name: mongoose.connection.name || null,
    },
    cache: {
      backend: cachePing.backend,
      ok: cachePing.ok,
      latencyMs: cachePing.latencyMs,
      clientState: cacheService.clientState(),
      memoryKeys: cacheService.memoryKeyCount(),
    },
    outbox: {
      pending: pendingOutbox,
      processed: processedOutbox,
      deadLetter: deadLetterOutbox,
      locked: lockedOutbox,
      maxAttempts: MAX_OUTBOX_ATTEMPTS,
    },
    runtime: {
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      environment: env.nodeEnv,
    },
    timestamp: new Date().toISOString(),
  };
};

/**
 * Flushes story feed discovery caches or the entire cache backend (Admin only).
 */
export const flushAdminCache = async (
  scope: 'feeds' | 'all' = 'feeds'
): Promise<{ scope: 'feeds' | 'all'; backend: 'valkey' | 'memory'; memoryKeys: number }> => {
  if (scope === 'all') {
    const res = await cacheService.flushAll();
    await invalidateAllStoryFeedCaches();
    return {
      scope: 'all',
      backend: res.backend,
      memoryKeys: cacheService.memoryKeyCount(),
    };
  }

  await invalidateAllStoryFeedCaches();
  return {
    scope: 'feeds',
    backend: cacheService.status(),
    memoryKeys: cacheService.memoryKeyCount(),
  };
};

export interface AdminOutboxQuery {
  page?: number;
  limit?: number;
  state?: 'pending' | 'processed' | 'dead_letter';
  type?: string;
}

/**
 * Lists outbox events with filtering for pending and dead-lettered items (Admin only).
 */
export const listAdminOutbox = async (
  params: AdminOutboxQuery
): Promise<{
  events: any[];
  summary: { pending: number; processed: number; deadLetter: number };
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(params.limit) || 20));
  const skip = (page - 1) * limit;

  const filter: Record<string, any> = {};
  if (params.type) filter.type = params.type;
  if (params.state === 'pending') {
    filter.processed = false;
  } else if (params.state === 'dead_letter') {
    filter.processed = true;
    filter.attempts = { $gte: MAX_OUTBOX_ATTEMPTS };
  } else if (params.state === 'processed') {
    filter.processed = true;
    filter.attempts = { $lt: MAX_OUTBOX_ATTEMPTS };
  }

  const [events, total, pending, processed, deadLetter] = await Promise.all([
    Outbox.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Outbox.countDocuments(filter),
    Outbox.countDocuments({ processed: false }),
    Outbox.countDocuments({ processed: true, attempts: { $lt: MAX_OUTBOX_ATTEMPTS } }),
    Outbox.countDocuments({ processed: true, attempts: { $gte: MAX_OUTBOX_ATTEMPTS } }),
  ]);

  return {
    events,
    summary: { pending, processed, deadLetter },
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/**
 * Re-queues an outbox event (e.g., dead-lettered or stuck) and triggers immediate processing.
 */
export const retryAdminOutboxEvent = async (outboxId: string): Promise<any> => {
  if (!Types.ObjectId.isValid(outboxId)) {
    throw new ApiError(400, 'Invalid outbox event ID');
  }

  const entry = await Outbox.findById(outboxId);
  if (!entry) {
    throw new ApiError(404, 'Outbox event not found');
  }

  entry.processed = false;
  entry.processedAt = undefined;
  entry.lockedAt = null;
  entry.attempts = 0;
  await entry.save();

  await processPendingEvents();

  return Outbox.findById(outboxId).lean();
};

/**
 * Broadcasts a platform-wide announcement notification to a target user segment (Admin only).
 */
export const broadcastAdminAnnouncement = async (
  adminUserId: string,
  payload: {
    title: string;
    message: string;
    link?: string;
    audience?: 'all' | 'verified' | 'authors' | 'admins';
  }
): Promise<{
  recipientsCount: number;
  audience: string;
  title: string;
}> => {
  const audience = payload.audience || 'all';
  const userFilter: Record<string, any> = { isSuspended: { $ne: true } };

  if (audience === 'verified') {
    userFilter.isEmailVerified = true;
  } else if (audience === 'admins') {
    userFilter.role = 'admin';
  } else if (audience === 'authors') {
    const authorIds = await Story.distinct('author');
    userFilter._id = { $in: authorIds };
  }

  const recipients = await User.find(userFilter).select('_id').lean();
  const title = payload.title.trim();
  const message = payload.message.trim();
  const link = payload.link?.trim() || undefined;
  const actorObjectId = new Types.ObjectId(adminUserId);

  const BATCH_SIZE = 500;
  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const docs = recipients.slice(i, i + BATCH_SIZE).map((u) => ({
      recipient: u._id,
      actor: actorObjectId,
      actorName: 'Inkoma Announcement',
      type: 'system',
      title,
      message,
      link,
      metadata: { broadcast: true, audience },
      isRead: false,
    }));
    if (docs.length > 0) {
      await Notification.insertMany(docs, { ordered: false });
    }
  }

  return {
    recipientsCount: recipients.length,
    audience,
    title,
  };
};

/**
 * Suspends or unsuspends a story so it is completely hidden from all public listings and endpoints.
 */
export const suspendAdminStory = async (
  storyId: string,
  actorUserId: string,
  payload: { isSuspended: boolean; reason?: string; suspendedReason?: string }
): Promise<any> => {
  if (!Types.ObjectId.isValid(storyId)) {
    throw new ApiError(400, 'Invalid story ID');
  }

  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  const reason = (payload.reason ?? payload.suspendedReason)?.trim();
  story.isSuspended = payload.isSuspended;
  story.suspendedReason = payload.isSuspended
    ? reason || 'Suspended by administrator'
    : undefined;
  story.suspendedAt = payload.isSuspended ? new Date() : undefined;
  story.suspendedBy = payload.isSuspended ? new Types.ObjectId(actorUserId) : undefined;

  await story.save({ validateBeforeSave: false });
  await invalidateAllStoryFeedCaches();

  await publishEvent(payload.isSuspended ? STORY_UNPUBLISHED : STORY_UPDATED, {
    storyId: story._id.toString(),
    title: story.title,
    status: story.status,
  });

  if (story.author) {
    try {
      const reasonSuffix = payload.isSuspended && story.suspendedReason
        ? ` Reason: ${story.suspendedReason}`
        : '';
      await createNotification({
        recipient: story.author,
        actor: actorUserId,
        actorName: 'Inkoma Editorial',
        type: 'system',
        title: payload.isSuspended
          ? `Story Suspended: ${story.title}`
          : `Story Reinstated: ${story.title}`,
        message: payload.isSuspended
          ? `Your story "${story.title}" has been suspended and hidden from public view.${reasonSuffix}`
          : `Your story "${story.title}" suspension has been lifted and it is visible again.`,
        link: `/story/${story.slug || story._id}`,
        metadata: { storyId: story._id, isSuspended: payload.isSuspended },
      });
    } catch {
      // Non-blocking notification
    }
  }

  return story;
};

export default {
  getPlatformStats,
  listUsers,
  getUserDetail,
  updateUserRole,
  updateUserStatus,
  suspendAdminUser,
  awardUserBadge,
  revokeUserBadge,
  listAdminStories,
  updateAdminStoryStatus,
  updateAdminStoryTags,
  toggleAdminStoryFeatured,
  suspendAdminStory,
  deleteAdminComment,
  deleteAdminDiscussion,
  pinAdminDiscussion,
  listAdminTickets,
  updateAdminTicket,
  listAdminDonations,
  verifyAdminDonation,
  getAdminSystemHealth,
  flushAdminCache,
  listAdminOutbox,
  retryAdminOutboxEvent,
  broadcastAdminAnnouncement,
};
