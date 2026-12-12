import { Types } from 'mongoose';
import Story from '../models/story.model';
import User from '../models/user.model';
import ApiError from '../utils/ApiError';
import logger from '../utils/logger';
import { escapeRegex } from '../utils/regex';
import { getPublicStoryVisibilityFilter } from '../utils/visibility';
import cacheService from './cache.service';
import { publishEvent } from './outbox.service';
import { getUserRecommendations } from './recommendation.service';
import { STORY_PUBLISHED, STORY_UPDATED, STORY_UNPUBLISHED, STORY_DELETED, CHAPTER_PUBLISHED } from '../events/types';
import {
  CreateStoryInput,
  UpdateStoryInput,
  StoryQueryParams,
  IStory,
} from '../interfaces/story.interface';

/**
 * Generates a URL-friendly unique slug from a title.
 */
const generateUniqueSlug = async (title: string, currentId?: string): Promise<string> => {
  const baseSlug = title
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'untitled-story';

  let slug = baseSlug;
  let count = 1;

  while (true) {
    const existing = await Story.findOne({ slug });
    if (!existing || (currentId && existing._id.toString() === currentId)) {
      return slug;
    }
    slug = `${baseSlug}-${count++}`;
  }
};

/**
 * Creates a new story.
 */
export const createStory = async (
  userId: string,
  data: CreateStoryInput
): Promise<IStory> => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  const slug = await generateUniqueSlug(data.title);

  const defaultCover =
    'https://images.unsplash.com/photo-1518199266791-5375a83190b7?q=80&w=600&auto=format&fit=crop';

  const chapters = (data.chapters || []).map((ch, idx) => ({
    ...ch,
    chapterNumber: ch.chapterNumber || idx + 1,
    estimatedReadTime:
      ch.estimatedReadTime ||
      Math.max(1, Math.ceil((ch.content?.trim().split(/\s+/).length || 0) / 200)),
  }));

  const mainGenre =
    data.mainGenre ||
    user.preferredCategories?.[0] ||
    user.traditionSpecialty ||
    'Folklore & Mythology';

  const existingTags = Array.isArray(data.tags) ? data.tags : [];
  const tagSet = new Set<string>(existingTags.filter(Boolean));

  // Automatically tag new stories as 'New Release'
  tagSet.add('New Release');

  // Automatically tag stories with audio narration if any chapter has narration
  if (chapters.some((ch) => !!ch.hasAudioNarration)) {
    tagSet.add('Audio Narration');
  }

  const tags = Array.from(tagSet);
  const now = new Date();
  const initialStatus = data.status || 'ongoing';
  const isPublished = initialStatus === 'ongoing' || initialStatus === 'completed';

  const story = await Story.create({
    ...data,
    mainGenre,
    tags,
    slug,
    coverImage: data.coverImage || defaultCover,
    author: user._id,
    authorName: user.name,
    authorPenName: data.authorPenName || user.name,
    authorAvatar: data.authorAvatar || undefined,
    authorBio: data.authorBio || undefined,
    chapters,
    ...(isPublished ? { publishedAt: now } : {}),
  });

  if (story.status === 'ongoing' || story.status === 'completed') {
    const releaseScore = new Date(story.publishedAt || story.createdAt || now).getTime();
    await Promise.all([
      cacheService.addToSortedSet(NEW_RELEASES_CACHE_KEY, releaseScore, story._id.toString()),
      cacheService.del(TRADITIONS_CACHE_KEY),
    ]);
    await cacheService.expire(NEW_RELEASES_CACHE_KEY, SECTION_CACHE_TTL_SECONDS);

    await publishEvent(STORY_PUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  }

  return story;
};

/**
 * Retrieves paginated list of stories with search and filters.
 */
export const getStories = async (
  params: StoryQueryParams
): Promise<{ stories: IStory[]; total: number; page: number; limit: number; totalPages: number }> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 12;
  const skip = (page - 1) * limit;

  const query: Record<string, any> = {};

  if (params.status) {
    if (params.status === 'published') {
      query.status = { $in: ['ongoing', 'completed'] };
    } else {
      query.status = params.status;
    }
  } else {
    // By default, public feed only shows published stories (ongoing or completed)
    query.status = { $in: ['ongoing', 'completed'] };
  }

  const andConditions: Record<string, any>[] = [];
  const visibilityFilter = await getPublicStoryVisibilityFilter();
  query.isSuspended = visibilityFilter.isSuspended;
  if (visibilityFilter.author) {
    andConditions.push({ author: visibilityFilter.author });
  }

  const genreFilter = params.genre || params.mainGenre;
  if (genreFilter && genreFilter !== 'all') {
    const genreRe = new RegExp(`^${escapeRegex(genreFilter)}$`, 'i');
    andConditions.push({
      $or: [{ mainGenre: genreRe }, { subGenres: genreRe }],
    });
  }

  if (params.tradition) {
    query.tradition = new RegExp(`^${escapeRegex(params.tradition)}$`, 'i');
  }

  const tagFilter = params.tags || params.tag;
  if (tagFilter && tagFilter !== 'all') {
    const tagsArray = Array.isArray(tagFilter)
      ? tagFilter
      : tagFilter.split(',').map((t: string) => t.trim()).filter(Boolean);

    if (tagsArray.length > 0) {
      query.tags = {
        $in: tagsArray.map((t: string) => new RegExp(`^${escapeRegex(t)}$`, 'i')),
      };
    }
  }

  if (params.audio === true || params.hasAudio === true) {
    query.hasAudioNarration = true;
  }

  if (params.storyLanguage) {
    query.storyLanguage = new RegExp(`^${escapeRegex(params.storyLanguage)}$`, 'i');
  }

  if (params.targetAudience) {
    query.targetAudience = params.targetAudience;
  }

  if (params.author) {
    if (Types.ObjectId.isValid(params.author)) {
      query.author = params.author;
    } else {
      const authorUser = await User.findOne({ username: params.author.toLowerCase() });
      if (authorUser) {
        query.author = authorUser._id;
      } else {
        const authorRe = new RegExp(escapeRegex(params.author), 'i');
        andConditions.push({
          $or: [{ authorName: authorRe }, { authorPenName: authorRe }],
        });
      }
    }
  }

  if (andConditions.length > 0) {
    query.$and = andConditions;
  }

  if (params.search) {
    query.$text = { $search: params.search };
  }

  // Sorting
  let sort: Record<string, any> = { createdAt: -1 };
  if (params.sortBy === 'trending') {
    sort = { readsCount: -1, likesCount: -1, updatedAt: -1 };
  } else if (params.sortBy === 'most_read' || params.sortBy === 'popular') {
    sort = { readsCount: -1, likesCount: -1, createdAt: -1 };
  } else if (params.sortBy === 'most_liked') {
    sort = { likesCount: -1, readsCount: -1, createdAt: -1 };
  } else if (params.sortBy === 'highest_rated') {
    sort = { likesCount: -1, readsCount: -1 };
  } else if (params.sortBy === 'newest') {
    sort = { createdAt: -1 };
  } else if (params.sortBy === 'readTime') {
    sort = { estimatedReadTime: 1 };
  }

  const [stories, total] = await Promise.all([
    Story.find(query).sort(sort).skip(skip).limit(limit),
    Story.countDocuments(query),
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
 * Retrieves a single story by its MongoDB ObjectId or unique slug.
 */
export const getStoryByIdOrSlug = async (
  idOrSlug: string,
  incrementRead: boolean = true
): Promise<IStory> => {
  const query = Types.ObjectId.isValid(idOrSlug)
    ? { _id: idOrSlug }
    : { slug: idOrSlug.toLowerCase() };

  const story = await Story.findOne(query);
  if (!story || story.isSuspended) {
    throw new ApiError(404, 'Story not found');
  }

  const author = await User.findById(story.author).select('isSuspended').lean();
  if (author?.isSuspended) {
    throw new ApiError(404, 'Story not found');
  }

  if (incrementRead) {
    story.readsCount = (story.readsCount || 0) + 1;
    await story.save({ validateBeforeSave: false });
  }

  return story;
};

/**
 * Updates an existing story. Only author or admin can update.
 */
export const updateStory = async (
  storyId: string,
  userId: string,
  userRole: string,
  data: UpdateStoryInput
): Promise<IStory> => {
  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  if (story.author.toString() !== userId && userRole !== 'admin') {
    throw new ApiError(403, 'You do not have permission to modify this story');
  }

  if (story.isSuspended && userRole !== 'admin') {
    throw new ApiError(403, 'This story has been suspended by an administrator and cannot be modified');
  }

  // If title changed, update slug
  if (data.title && data.title !== story.title) {
    story.slug = await generateUniqueSlug(data.title, story._id.toString());
  }

  if (data.chapters) {
    data.chapters = data.chapters.map((ch, idx) => ({
      ...ch,
      chapterNumber: ch.chapterNumber || idx + 1,
      estimatedReadTime:
        ch.estimatedReadTime ||
        Math.max(1, Math.ceil((ch.content?.trim().split(/\s+/).length || 0) / 200)),
    }));
  }

  // Detect status & chapter transitions to emit the right events and update feed caches immediately
  const previousStatus = story.status ? story.status.toString() : undefined;
  const previousChaptersCount = story.chapters ? story.chapters.length : 0;
  const previousPublishedChaptersCount = (story.chapters || []).filter((c) => c.status === 'published').length;

  const nextStatus: string = data.status || story.status || 'draft';
  const willBePublished = nextStatus === 'ongoing' || nextStatus === 'completed';
  const wasPublished = previousStatus === 'ongoing' || previousStatus === 'completed';
  const becamePublished = !wasPublished && willBePublished;
  const unpublishing = wasPublished && !willBePublished;

  const nextChaptersCount = data.chapters ? data.chapters.length : previousChaptersCount;
  const nextPublishedChaptersCount = data.chapters
    ? data.chapters.filter((c) => c.status === 'published').length
    : previousPublishedChaptersCount;
  const chapterAddedOrPublished =
    !!data.chapters &&
    (nextChaptersCount > previousChaptersCount || nextPublishedChaptersCount > previousPublishedChaptersCount);

  Object.assign(story, data);

  const now = new Date();
  if (becamePublished) {
    if (!story.tags.includes('New Release')) {
      story.tags = ['New Release', ...story.tags];
    }
    story.publishedAt = story.publishedAt || now;
  }
  if (chapterAddedOrPublished && willBePublished) {
    story.lastActivityAt = now;
  }

  await story.save();

  if (becamePublished) {
    const releaseScore = new Date(story.publishedAt || now).getTime();
    await cacheService.addToSortedSet(NEW_RELEASES_CACHE_KEY, releaseScore, story._id.toString());
    await cacheService.expire(NEW_RELEASES_CACHE_KEY, SECTION_CACHE_TTL_SECONDS);

    await publishEvent(STORY_PUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  }

  if (unpublishing) {
    await invalidateAllStoryFeedCaches();
    await publishEvent(STORY_UNPUBLISHED, {
      storyId: story._id.toString(),
      title: story.title,
      status: story.status,
    });
  }

  // If a new chapter was added or published on a live story, update Recently Updated immediately
  if (chapterAddedOrPublished && willBePublished) {
    const activityScore = new Date(story.lastActivityAt || now).getTime();
    await cacheService.addToSortedSet(RECENTLY_UPDATED_CACHE_KEY, activityScore, story._id.toString());
    await cacheService.expire(RECENTLY_UPDATED_CACHE_KEY, SECTION_CACHE_TTL_SECONDS);

    const latestChapter = story.chapters[story.chapters.length - 1];
    await publishEvent(CHAPTER_PUBLISHED, {
      storyId: story._id.toString(),
      chapterId: (latestChapter as any)?._id?.toString(),
      chapterNumber: latestChapter?.chapterNumber,
    });
  }

  await publishEvent(STORY_UPDATED, {
    storyId: story._id.toString(),
    title: story.title,
    status: story.status,
  });

  return story;
};

/**
 * Appends a new chapter to an existing story and surfaces it under Recently Updated when published.
 */
export const addChapterToStory = async (
  storyId: string,
  userId: string,
  userRole: string,
  chapterInput: {
    chapterNumber?: number;
    title: string;
    summary?: string;
    content: string;
    status?: 'draft' | 'published';
    estimatedReadTime?: number;
    hasAudioNarration?: boolean;
    audioUrl?: string;
  }
): Promise<IStory> => {
  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  if (story.author.toString() !== userId && userRole !== 'admin') {
    throw new ApiError(403, 'You do not have permission to modify this story');
  }

  if (story.isSuspended && userRole !== 'admin') {
    throw new ApiError(403, 'This story has been suspended by an administrator and cannot be modified');
  }

  const nextChapterNumber = chapterInput.chapterNumber || story.chapters.length + 1;
  const wordCount = chapterInput.content?.trim().split(/\s+/).length || 0;
  const estimatedReadTime =
    chapterInput.estimatedReadTime || Math.max(1, Math.ceil(wordCount / 200));

  const chapterStatus = chapterInput.status || 'published';
  const now = new Date();

  story.chapters.push({
    chapterNumber: nextChapterNumber,
    title: chapterInput.title,
    summary: chapterInput.summary,
    content: chapterInput.content,
    status: chapterStatus,
    estimatedReadTime,
    hasAudioNarration: !!chapterInput.hasAudioNarration,
    audioUrl: chapterInput.audioUrl,
    publishedAt: chapterStatus === 'published' ? now : undefined,
  } as any);

  if (chapterInput.hasAudioNarration && !story.tags.includes('Audio Narration')) {
    story.tags.push('Audio Narration');
  }

  const isPublishedStory = story.status === 'ongoing' || story.status === 'completed';
  if (isPublishedStory) {
    story.lastActivityAt = now;
  }

  await story.save();

  if (isPublishedStory) {
    await cacheService.addToSortedSet(RECENTLY_UPDATED_CACHE_KEY, now.getTime(), story._id.toString());
    await cacheService.expire(RECENTLY_UPDATED_CACHE_KEY, SECTION_CACHE_TTL_SECONDS);

    const addedChapter = story.chapters[story.chapters.length - 1];
    await publishEvent(CHAPTER_PUBLISHED, {
      storyId: story._id.toString(),
      chapterId: (addedChapter as any)?._id?.toString(),
      chapterNumber: addedChapter?.chapterNumber,
    });
  }

  return story;
};

/**
 * Deletes a story. Only author or admin can delete.
 */
export const deleteStory = async (
  storyId: string,
  userId: string,
  userRole: string
): Promise<void> => {
  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  if (story.author.toString() !== userId && userRole !== 'admin') {
    throw new ApiError(403, 'You do not have permission to delete this story');
  }

  await Story.deleteOne({ _id: story._id });

  await invalidateAllStoryFeedCaches();

  await publishEvent(STORY_DELETED, {
    storyId: story._id.toString(),
    status: 'deleted',
  });
};

/**
 * Retrieves top trending stories for the explore carousel (Valkey cached, 5m TTL).
 */
export const getTrendingStories = async (limit: number = 10): Promise<any[]> => {
  const cacheKey = `feed:trending:${limit}`;
  const cached = await cacheService.get<any[]>(cacheKey);
  if (cached) {
    logger.debug(`[FeedCache] trending served from cache (${limit})`);
    return cached;
  }

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({
    status: { $in: ['ongoing', 'completed'] },
    ...visibilityFilter,
  })
    .sort({ readsCount: -1, likesCount: -1, updatedAt: -1 })
    .limit(limit);

  const formatted = stories.map((s, idx) => ({
    ...s.toObject(),
    rank: idx + 1,
    rating: 5.0,
  }));

  await cacheService.set(cacheKey, formatted, 5 * 60);
  return formatted;
};

/**
 * Retrieves highest rated stories for explore section (Valkey cached, 5m TTL).
 */
export const getHighestRatedStories = async (limit: number = 10): Promise<any[]> => {
  const cacheKey = `feed:highest_rated:${limit}`;
  const cached = await cacheService.get<any[]>(cacheKey);
  if (cached) {
    logger.debug(`[FeedCache] highest-rated served from cache (${limit})`);
    return cached;
  }

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({
    status: { $in: ['ongoing', 'completed'] },
    ...visibilityFilter,
  })
    .sort({ likesCount: -1, readsCount: -1 })
    .limit(limit);

  const formatted = stories.map((s, idx) => ({
    ...s.toObject(),
    rank: idx + 1,
    rating: 5.0,
  }));

  await cacheService.set(cacheKey, formatted, 5 * 60);
  return formatted;
};

/**
 * Retrieves folklore traditions metadata and live manuscript counts (Valkey cached, 10m TTL).
 */
export const getTraditionsWithCounts = async (): Promise<any[]> => {
  const cached = await cacheService.get<any[]>(TRADITIONS_CACHE_KEY);
  if (cached) {
    logger.debug('[FeedCache] traditions served from cache');
    return cached;
  }

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const counts = await Story.aggregate([
    { $match: { status: { $in: ['ongoing', 'completed'] }, ...visibilityFilter } },
    { $group: { _id: '$tradition', count: { $sum: 1 } } },
  ]);

  const countMap = new Map<string, number>();
  for (const c of counts) {
    if (c._id) {
      countMap.set(String(c._id).toLowerCase(), c.count);
    }
  }

  const catalogue = [
    {
      id: 'ashanti-akan',
      name: 'Ashanti & Akan Lore',
      tradition: 'Ashanti/Akan',
      description: 'Anansi trickster wisdom & golden stool covenants',
      image:
        'https://images.unsplash.com/photo-1544717305-2782549b5136?w=600&auto=format&fit=crop&q=80',
      href: '/explore?tradition=Ashanti%2FAkan',
      badge: 'Trickster Wisdom',
    },
    {
      id: 'yoruba-orisha',
      name: 'Yoruba Orisha Mythos',
      tradition: 'Yoruba',
      description: 'Thunder deities, sea spirits, and ancestral pacts',
      image:
        'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80',
      href: '/explore?tradition=Yoruba',
      badge: 'Spirit Realm',
    },
    {
      id: 'dogon-cosmology',
      name: 'Dogon Star Cosmology',
      tradition: 'Dogon',
      description: 'Sirius star dancers & ancient cliff cosmology',
      image:
        'https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?w=600&auto=format&fit=crop&q=80',
      href: '/explore?tradition=Dogon',
      badge: 'Star Myths',
    },
    {
      id: 'mandinka-mali',
      name: 'Manden Heroic Epics',
      tradition: 'Pan-African',
      description: 'Sundiata Keita, griot recitations, and iron staffs',
      image:
        'https://images.unsplash.com/photo-1509099836639-18ba1795216d?w=600&auto=format&fit=crop&q=80',
      href: '/explore?genre=Historical%20Epics',
      badge: 'Royal Dynasties',
    },
    {
      id: 'zulu-southern',
      name: 'Zulu & Southern Epics',
      tradition: 'Zulu',
      description: 'Izibongo praise poetry & warrior lineage quests',
      image:
        'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?w=600&auto=format&fit=crop&q=80',
      href: '/explore?tradition=Zulu',
      badge: 'Warrior Lineage',
    },
    {
      id: 'swahili-coastal',
      name: 'Swahili Coastal Tales',
      tradition: 'Swahili',
      description: 'Indian Ocean trade winds, sea djinns & dhows',
      image:
        'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=600&auto=format&fit=crop&q=80',
      href: '/explore?tradition=Swahili',
      badge: 'Coastal Legends',
    },
    {
      id: 'afrofuturism',
      name: 'Afrofuturism & Cyber Lore',
      tradition: 'Pan-African',
      description: 'Futuristic solar kingdoms & cybernetic mythos',
      image:
        'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=600&auto=format&fit=crop&q=80',
      href: '/explore?genre=Afrofuturism',
      badge: 'Futuristic Mythos',
    },
    {
      id: 'dominican-republic',
      name: 'Dominican & Taíno Lore',
      tradition: 'Dominican Republic',
      description: 'La Ciguapa, Cordillera mist & Quisqueya Taíno legends',
      image:
        'https://images.unsplash.com/photo-1511497584788-876761c119ef?w=600&auto=format&fit=crop&q=80',
      href: '/explore?tradition=Dominican%20Republic',
      badge: 'Caribbean Legends',
    },
  ];

  const result = catalogue.map((item) => {
    const liveCount =
      countMap.get(item.tradition.toLowerCase()) ||
      countMap.get(item.id.toLowerCase()) ||
      0;
    return {
      ...item,
      count: liveCount,
    };
  });

  await cacheService.set(TRADITIONS_CACHE_KEY, result, 10 * 60);
  return result;
};

const PUBLISHED_FILTER: Record<string, any> = {
  status: { $in: ['ongoing', 'completed'] },
};

// Feed section cache keys (Valkey sorted sets & JSON keys) + TTL
const NEW_RELEASES_CACHE_KEY = 'feed:new_releases';
const RECENTLY_UPDATED_CACHE_KEY = 'feed:recently_updated';
const FEATURED_CACHE_KEY = 'feed:featured';
const TRADITIONS_CACHE_KEY = 'catalogue:traditions';
const SECTION_CACHE_TTL_SECONDS = 15 * 60;

/**
 * Reads cached story ids (descending score) for a feed section.
 * Members are stored as `<storyId>:<eventType>`, so ids are deduped while
 * preserving score order. Returns an empty array on any cache failure.
 */
const readCachedStoryIds = async (key: string, limit: number): Promise<string[]> => {
  try {
    const entries = await cacheService.getSortedSet(key, 0, Math.max(limit * 4, limit) - 1);
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const entry of entries) {
      const id = entry.value.split(':')[0];
      if (!Types.ObjectId.isValid(id) || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      if (ids.length >= limit) break;
    }
    return ids;
  } catch {
    return [];
  }
};

/**
 * Rehydrates cached story ids into full story documents (order preserved).
 * Returns [] when the cache cannot satisfy the full limit.
 */
const hydrateCachedStories = async (
  key: string,
  limit: number,
  extraFilter: Record<string, any> = {}
): Promise<any[]> => {
  const ids = await readCachedStoryIds(key, limit);
  if (ids.length < limit) return [];

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({
    ...PUBLISHED_FILTER,
    ...visibilityFilter,
    ...extraFilter,
    _id: { $in: ids },
  }).lean();

  const byId = new Map(stories.map((s) => [String(s._id), s]));
  const ordered = ids.map((id) => byId.get(id)).filter(Boolean) as any[];
  return ordered.length === limit ? ordered : [];
};

/**
 * Primes a section cache from DB results. Cache failures are ignored.
 */
const primeSectionCache = async (
  key: string,
  stories: any[],
  scoreOf: (story: any) => number
): Promise<void> => {
  if (stories.length === 0) return;
  try {
    await Promise.all(
      stories.map((s) => cacheService.addToSortedSet(key, scoreOf(s), String(s._id)))
    );
    await cacheService.expire(key, SECTION_CACHE_TTL_SECONDS);
  } catch {
    // Cache priming is best-effort
  }
};

/**
 * Retrieves featured stories (editorially curated only, published only).
 */
export const getFeaturedStories = async (limit: number = 10): Promise<any[]> => {
  const cached = await hydrateCachedStories(FEATURED_CACHE_KEY, limit, { featured: true });
  if (cached.length > 0) {
    logger.debug(`[FeedCache] featured served from cache (${limit})`);
    return cached;
  }

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({
    ...PUBLISHED_FILTER,
    ...visibilityFilter,
    featured: true,
  })
    .sort({ featuredAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  await primeSectionCache(FEATURED_CACHE_KEY, stories, (s) =>
    new Date(s.featuredAt || s.createdAt || 0).getTime()
  );

  return stories;
};

/**
 * Retrieves recommended stories for a user.
 * - Personalized when a userId is provided (preferred categories / tradition specialty).
 * - Falls back to trending stories for cold start or anonymous users.
 */
export const getRecommendedStories = async (userId?: string, limit: number = 4): Promise<any[]> => {
  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const baseQuery: Record<string, any> = { ...PUBLISHED_FILTER, ...visibilityFilter };

  if (userId) {
    try {
      const recs = await getUserRecommendations(userId, limit);
      const recommendedIds = recs.map((r) => r.storyId);
      if (recommendedIds.length > 0) {
        const recommendedStories = await Story.find({
          ...baseQuery,
          _id: { $in: recommendedIds },
        })
          .sort({ likesCount: -1, readsCount: -1 })
          .lean();

        if (recommendedStories.length > 0) {
          return recommendedStories;
        }
      }
    } catch (err) {
      // Fall through to trending fallback — never 500 on recommendation failure
      logger.error('Recommendation lookup failed:', (err as Error).message);
    }
  }

  // Cold start fallback: trending stories
  const trending = await Story.find(baseQuery)
    .sort({ readsCount: -1, likesCount: -1, updatedAt: -1 })
    .limit(limit)
    .lean();

  return trending;
};

/**
 * Retrieves new releases (published + tagged 'New Release'), newest first.
 */
export const getNewReleases = async (limit: number = 6): Promise<any[]> => {
  // Read-through hydration: use cache when it can fully satisfy the limit.
  const cached = await hydrateCachedStories(NEW_RELEASES_CACHE_KEY, limit, {
    tags: { $in: ['New Release'] },
  });
  if (cached.length > 0) {
    logger.debug(`[FeedCache] new-releases served from cache (${limit})`);
    return cached;
  }

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({
    ...PUBLISHED_FILTER,
    ...visibilityFilter,
    tags: { $in: ['New Release'] },
  })
    .sort({ publishedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  await primeSectionCache(NEW_RELEASES_CACHE_KEY, stories, (s) =>
    new Date(s.publishedAt || s.createdAt || 0).getTime()
  );

  return stories;
};

/**
 * Retrieves recently updated stories (published only), most recently active first.
 */
export const getRecentlyUpdated = async (limit: number = 10): Promise<any[]> => {
  // Read-through hydration: use cache when it can fully satisfy the limit.
  const cached = await hydrateCachedStories(RECENTLY_UPDATED_CACHE_KEY, limit);
  if (cached.length > 0) {
    logger.debug(`[FeedCache] recently-updated served from cache (${limit})`);
    return cached;
  }

  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const stories = await Story.find({ ...PUBLISHED_FILTER, ...visibilityFilter })
    .sort({ lastActivityAt: -1, updatedAt: -1 })
    .limit(limit)
    .lean();

  await primeSectionCache(RECENTLY_UPDATED_CACHE_KEY, stories, (s) =>
    new Date(s.lastActivityAt || s.updatedAt || s.createdAt || 0).getTime()
  );

  return stories;
};

/**
 * Retrieves aggregated feeds for the Home / Landing page.
 */
export const getHomeFeed = async (
  userId?: string
): Promise<{
  featured: any[];
  recommended: any[];
  newReleases: any[];
  categoryForYou?: {
    categoryName: string;
    stories: any[];
  };
  recentlyUpdated: any[];
  topAuthors: any[];
}> => {
  const visibilityFilter = await getPublicStoryVisibilityFilter();
  const publishedFilter = { status: { $in: ['ongoing', 'completed'] }, ...visibilityFilter };

  // Determine user's preferred category or default
  let preferredCategoryName = 'Folklore & Mythology';
  if (userId) {
    const user = await User.findById(userId).select('preferredCategories traditionSpecialty');
    if (user?.preferredCategories && user.preferredCategories.length > 0) {
      preferredCategoryName = user.preferredCategories[0]!;
    } else if (user?.traditionSpecialty) {
      preferredCategoryName = user.traditionSpecialty;
    }
  }

  const categoryRe = new RegExp(`^${escapeRegex(preferredCategoryName)}$`, 'i');
  const categoryForYouQuery = {
    ...publishedFilter,
    $or: [
      { mainGenre: categoryRe },
      { subGenres: categoryRe },
      { tags: categoryRe },
    ],
  };

  const [
    featured,
    recommended,
    newReleases,
    recentlyUpdated,
    topAuthors,
    categoryForYouStories,
  ] = await Promise.all([
    getFeaturedStories(10),
    getRecommendedStories(userId, 4),
    getNewReleases(6),
    getRecentlyUpdated(4),
    User.find({ isSuspended: { $ne: true } })
      .select('name username penName avatarUrl traditionSpecialty followers followersCount')
      .sort({ followersCount: -1, createdAt: -1 })
      .limit(4)
      .lean(),
    Story.find(categoryForYouQuery)
      .sort({ likesCount: -1, readsCount: -1, createdAt: -1 })
      .limit(6)
      .lean(),
  ]);

  // If fewer than 4 stories carried the 'New Release' tag, backfill with newest published
  const releases = newReleases.length < 4
    ? await Story.find(publishedFilter).sort({ createdAt: -1 }).limit(4).lean()
    : newReleases;

  const formatStory = (s: any) => ({
    id: s._id.toString(),
    title: s.title,
    subtitle: s.subtitle,
    slug: s.slug,
    synopsis: s.synopsis,
    coverImage: s.coverImage,
    tradition: s.tradition,
    genre: s.mainGenre,
    subGenres: s.subGenres,
    tags: s.tags || [],
    authorName: s.authorName,
    authorPenName: s.authorPenName || s.authorName,
    authorAvatar: s.authorAvatar,
    totalChapters: s.totalChapters || (s.chapters || []).length,
    estimatedReadTime: s.estimatedReadTime || 5,
    readsCount: s.readsCount || 0,
    likesCount: s.likesCount || 0,
    rating: s.likesCount > 0 ? Math.min(5.0, 4.0 + (s.likesCount / 100)) : 4.5,
    status: s.status,
    publishedAt: s.publishedAt || s.createdAt,
    updatedAt: s.updatedAt,
  });

  const formatAuthor = (a: any) => ({
    id: a._id.toString(),
    username: a.username || a.name.toLowerCase().replace(/\s+/g, '_'),
    displayName: a.name,
    penName: a.penName || a.name,
    avatarUrl: a.avatarUrl || '',
    traditionSpecialty: a.traditionSpecialty || 'Pan-African Folklore',
    followersCount: a.followersCount || (a.followers || []).length,
  });

  logger.info(
    `Home feed served — featured: ${featured.length}, recommended: ${recommended.length}, newReleases: ${releases.length}, recentlyUpdated: ${recentlyUpdated.length}, topAuthors: ${topAuthors.length}`
  );

  return {
    featured: featured.map(formatStory),
    recommended: recommended.map(formatStory),
    newReleases: releases.map(formatStory),
    categoryForYou: {
      categoryName: preferredCategoryName,
      stories: categoryForYouStories.map(formatStory),
    },
    recentlyUpdated: recentlyUpdated.map(formatStory),
    topAuthors: topAuthors.map(formatAuthor),
  };
};

/**
 * Invalidates all cached story feed and catalogue keys in Valkey / memory.
 */
export const invalidateAllStoryFeedCaches = async (): Promise<void> => {
  await Promise.all([
    cacheService.del(NEW_RELEASES_CACHE_KEY),
    cacheService.del(RECENTLY_UPDATED_CACHE_KEY),
    cacheService.del(FEATURED_CACHE_KEY),
    cacheService.del(TRADITIONS_CACHE_KEY),
    cacheService.del('feed:trending:10'),
    cacheService.del('feed:highest_rated:10'),
  ]);
};

/**
 * Marks a story as featured or unfeatured (shared across sections & admin routes).
 */
export const setStoryFeatured = async (
  storyId: string,
  featured: boolean,
  actorUserId: string
): Promise<IStory> => {
  if (!Types.ObjectId.isValid(storyId)) {
    throw new ApiError(400, 'Invalid story ID');
  }

  const story = await Story.findById(storyId);
  if (!story) {
    throw new ApiError(404, 'Story not found');
  }

  story.featured = featured;
  story.featuredAt = featured ? new Date() : undefined;
  story.featuredBy = featured ? actorUserId : undefined;
  await story.save({ validateBeforeSave: false });

  await cacheService.del(FEATURED_CACHE_KEY);
  await publishEvent(STORY_UPDATED, {
    storyId: story._id.toString(),
    title: story.title,
    status: story.status,
  });

  return story;
};
