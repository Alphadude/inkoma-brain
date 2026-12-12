import { Router } from 'express';
import * as adminController from '../controllers/admin.controller';
import { protect, restrictTo } from '../middlewares/auth.middleware';

const router = Router();

// All admin endpoints require authentication and the 'admin' role
router.use(protect, restrictTo('admin'));

/**
 * @route   GET /api/v1/admin/stats — Get platform overview & analytics (Admin only)
 */
router.get('/stats', adminController.getStats);

export default router;
