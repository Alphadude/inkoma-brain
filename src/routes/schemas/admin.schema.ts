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
