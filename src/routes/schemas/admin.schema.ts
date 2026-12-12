import Joi from 'joi';

export const adminUsersQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  search: Joi.string().trim().allow('').optional(),
  role: Joi.string().valid('user', 'admin').optional(),
  isEmailVerified: Joi.boolean().optional(),
  isSuspended: Joi.boolean().optional(),
  sortBy: Joi.string().valid('newest', 'oldest', 'followers').default('newest'),
});

export const updateUserRoleSchema = Joi.object({
  role: Joi.string().valid('user', 'admin').required(),
});

export const updateUserStatusSchema = Joi.object({
  isSuspended: Joi.boolean().optional(),
  suspendedReason: Joi.string().trim().max(300).allow('').optional(),
  isEmailVerified: Joi.boolean().optional(),
}).or('isSuspended', 'isEmailVerified');

export const awardBadgeSchema = Joi.object({
  id: Joi.string().trim().min(2).max(60).required(),
  name: Joi.string().trim().min(2).max(100).required(),
  description: Joi.string().trim().min(2).max(300).required(),
  iconName: Joi.string().trim().max(50).default('Award'),
  tier: Joi.string().valid('bronze', 'silver', 'gold', 'elder').default('gold'),
});

export const adminStoriesQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  search: Joi.string().trim().allow('').optional(),
  status: Joi.string().valid('draft', 'ongoing', 'completed').optional(),
  featured: Joi.boolean().optional(),
  isSuspended: Joi.boolean().optional(),
  tradition: Joi.string().trim().optional(),
  mainGenre: Joi.string().trim().optional(),
  author: Joi.string().trim().optional(),
  sortBy: Joi.string().valid('newest', 'oldest', 'trending', 'most_liked').default('newest'),
});

export const updateStoryStatusSchema = Joi.object({
  status: Joi.string().valid('draft', 'ongoing', 'completed').required(),
  reason: Joi.string().trim().max(300).allow('').optional(),
});

export const updateStoryTagsSchema = Joi.object({
  tags: Joi.array().items(Joi.string().trim().min(1).max(50)).optional(),
  add: Joi.array().items(Joi.string().trim().min(1).max(50)).optional(),
  remove: Joi.array().items(Joi.string().trim().min(1).max(50)).optional(),
}).or('tags', 'add', 'remove');

export const toggleStoryFeaturedSchema = Joi.object({
  featured: Joi.boolean().required(),
});

export const pinDiscussionSchema = Joi.object({
  isPinned: Joi.boolean().required(),
});

export const adminTicketsQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  status: Joi.string().valid('open', 'in_progress', 'resolved', 'closed').optional(),
  priority: Joi.string().valid('low', 'normal', 'high').optional(),
  category: Joi.string()
    .valid('General', 'Storyteller Support', 'Billing & Patronage', 'Technical Bug', 'Lore Preservation')
    .optional(),
  search: Joi.string().trim().allow('').optional(),
  sortBy: Joi.string().valid('newest', 'oldest').default('newest'),
});

export const updateTicketSchema = Joi.object({
  status: Joi.string().valid('open', 'in_progress', 'resolved', 'closed').optional(),
  priority: Joi.string().valid('low', 'normal', 'high').optional(),
  adminNote: Joi.string().trim().max(2000).allow('').optional(),
}).or('status', 'priority', 'adminNote');

export const adminDonationsQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  status: Joi.string().valid('pending', 'success', 'failed').optional(),
  paymentMethod: Joi.string().valid('paystack', 'bank_transfer', 'crypto').optional(),
  targetType: Joi.string().valid('platform', 'author').optional(),
  search: Joi.string().trim().allow('').optional(),
  sortBy: Joi.string().valid('newest', 'oldest', 'amount').default('newest'),
});

export const verifyDonationSchema = Joi.object({
  status: Joi.string().valid('success', 'failed').default('success'),
  note: Joi.string().trim().max(500).allow('').optional(),
});

export const flushCacheSchema = Joi.object({
  scope: Joi.string().valid('feeds', 'all').default('feeds'),
});

export const adminOutboxQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  state: Joi.string().valid('pending', 'processed', 'dead_letter').optional(),
  type: Joi.string()
    .valid('story.published', 'chapter.published', 'story.updated', 'story.unpublished', 'story.deleted')
    .optional(),
});

export const broadcastAnnouncementSchema = Joi.object({
  title: Joi.string().trim().min(2).max(120).required(),
  message: Joi.string().trim().min(2).max(1000).required(),
  link: Joi.string().trim().max(300).allow('').optional(),
  audience: Joi.string().valid('all', 'verified', 'authors', 'admins').default('all'),
});

export const suspendUserSchema = Joi.object({
  isSuspended: Joi.boolean().required(),
  reason: Joi.string().trim().max(300).allow('').optional(),
  suspendedReason: Joi.string().trim().max(300).allow('').optional(),
});

export const suspendStorySchema = Joi.object({
  isSuspended: Joi.boolean().required(),
  reason: Joi.string().trim().max(300).allow('').optional(),
  suspendedReason: Joi.string().trim().max(300).allow('').optional(),
});
