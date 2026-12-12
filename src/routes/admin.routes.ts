import { Router } from 'express';
import * as adminController from '../controllers/admin.controller';
import { protect, restrictTo } from '../middlewares/auth.middleware';
import validate from '../middlewares/validate.middleware';
import {
  adminUsersQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
  awardBadgeSchema,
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
router.post('/users/:id/badges', validate(awardBadgeSchema), adminController.awardBadge);
router.delete('/users/:id/badges/:badgeId', adminController.revokeBadge);

export default router;
