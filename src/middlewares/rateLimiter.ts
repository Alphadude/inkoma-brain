import rateLimit from 'express-rate-limit';

/**
 * General limiter — 300 requests per 15 minutes per IP.
 * Applied globally in app.ts.
 */
export const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: {
    success: false,
    statusCode: 429,
    message: 'Too many requests from this IP, please try again after 15 minutes.',
  },
});

/**
 * Strict limiter for auth routes — 25 attempts per 15 minutes per IP.
 * Protects against brute-force login attacks without blocking multi-step onboarding.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: {
    success: false,
    statusCode: 429,
    message: 'Too many auth attempts from this IP, please try again after 15 minutes.',
  },
});
