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
