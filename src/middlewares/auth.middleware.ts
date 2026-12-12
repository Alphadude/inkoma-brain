import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import asyncHandler from '../utils/asyncHandler';
import ApiError from '../utils/ApiError';
import User from '../models/user.model';
import { JwtPayload } from '../interfaces/auth.interface';

/**
 * Protects routes by verifying the Bearer JWT.
 * Attaches the authenticated user to req.user on success.
 */
export const protect = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(401, 'Authentication required. Please log in.');
    }

    const token = authHeader.split(' ')[1]?.trim();
    if (!token) {
      throw new ApiError(401, 'Authentication required. Please log in.');
    }

    let decoded: JwtPayload;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET as string, {
        algorithms: ['HS256', 'HS384', 'HS512'],
      }) as JwtPayload;
    } catch (err) {
      if ((err as Error).name === 'TokenExpiredError') {
        throw new ApiError(401, 'Your session has expired. Please log in again.');
      }
      throw new ApiError(401, 'Invalid token. Please log in again.');
    }

    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      throw new ApiError(401, 'User belonging to this token no longer exists.');
    }

    if (user.isSuspended) {
      throw new ApiError(403, 'Your account has been suspended. Please contact support.');
    }

    req.user = user;
    next();
  }
);

/**
 * Optional authentication: extracts user if valid Bearer token provided,
 * but allows unauthenticated requests to pass through cleanly.
 */
export const optionalAuth = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  const token = authHeader.split(' ')[1]?.trim();
  if (!token) {
    return next();
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET as string, {
      algorithms: ['HS256', 'HS384', 'HS512'],
    }) as JwtPayload;
    if (decoded && decoded.id) {
      req.user = { _id: decoded.id } as any;
    }
  } catch {
    // Soft ignore expired or invalid tokens on optional auth endpoints
  }
  next();
};

/**
 * Role-based access control factory.
 * Usage: restrictTo('admin')
 */
export const restrictTo =
  (...roles: string[]) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission to perform this action.'));
    }
    next();
  };
