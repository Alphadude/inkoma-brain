import mongoose from 'mongoose';
import User from '../models/user.model';
import Story from '../models/story.model';
import Comment from '../models/comment.model';
import Discussion from '../models/discussion.model';
import Donation from '../models/donation.model';
import SupportTicket from '../models/ticket.model';
import Outbox from '../models/outbox.model';
import cacheService from './cache.service';

export interface PlatformStatsResult {
  users: {
    total: number;
    verified: number;
    unverified: number;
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

export default {
  getPlatformStats,
};
