import mongoose, { Types } from 'mongoose';
import User from '../models/user.model';
import Story from '../models/story.model';
import Comment from '../models/comment.model';
import Discussion from '../models/discussion.model';
import Donation from '../models/donation.model';
import SupportTicket from '../models/ticket.model';
import Outbox from '../models/outbox.model';
import ApiError from '../utils/ApiError';
import { escapeRegex } from '../utils/regex';
import cacheService from './cache.service';
import { createNotification } from './notification.service';
import { UserRole } from '../interfaces/user.interface';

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
  return user;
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

export default {
  getPlatformStats,
  listUsers,
  getUserDetail,
  updateUserRole,
  updateUserStatus,
  awardUserBadge,
  revokeUserBadge,
};
