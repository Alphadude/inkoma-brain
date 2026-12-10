import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import '../config/env';
import connectDB from '../config/db';
import logger from '../utils/logger';
import Story from '../models/story.model';
import User from '../models/user.model';
import { getTrendingPool } from '../services/recommendation.service';

const SEED_FEATURED_COUNT = 5;

/**
 * Development seed script for the Home / Explore feed sections.
 * - Features the top trending stories (editorial selection).
 * - Logs new-release and recommendation pool summaries.
 */
const runSeed = async (): Promise<void> => {
  await connectDB();

  const admin = await User.findOne({ role: 'admin' }).lean();
  const featuredBy = admin?._id?.toString() || undefined;

  // 1. Editorial featured: top trending stories
  const trending = await getTrendingPool(20);
  const featuredIds = trending.slice(0, SEED_FEATURED_COUNT).map((s) => s._id);

  if (featuredIds.length > 0) {
    await Story.updateMany(
      { _id: { $in: featuredIds } },
      { featured: true, featuredAt: new Date(), featuredBy }
    );
    await Story.updateMany(
      { featured: true, _id: { $nin: featuredIds } },
      { featured: false, featuredAt: null, featuredBy: null }
    );
  }

  // 2. New releases summary
  const newReleases = await Story.find({
    status: { $in: ['ongoing', 'completed'] },
    tags: { $in: ['New Release'] },
  })
    .sort({ publishedAt: -1, createdAt: -1 })
    .limit(6)
    .lean();

  logger.info(`Seed complete — featured: ${featuredIds.length}, newReleases: ${newReleases.length}`);

  await mongoose.connection.close();
  process.exit(0);
};

runSeed().catch((err) => {
  logger.error('Seed script failed:', err);
  process.exit(1);
});
