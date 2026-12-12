import express, { Application, Request, Response } from 'express';
import mongoose from 'mongoose';
import helmet from 'helmet';
import cors from 'cors';
import mongoSanitize from 'express-mongo-sanitize';
import hpp from 'hpp';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';

import env from './config/env';
import swaggerDocument from './docs/swagger.json';
import { limiter } from './middlewares/rateLimiter';
import routes from './routes/index';
import errorMiddleware from './middlewares/error.middleware';
import ApiError from './utils/ApiError';
import logger from './utils/logger';
import cacheService from './services/cache.service';

const app: Application = express();

// ── Trust Proxy (Required for Render, Heroku, Cloudflare, AWS) ────────────
app.set('trust proxy', 1);

// ── Security headers ───────────────────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false }));

// ── CORS ───────────────────────────────────────────────────────────────────
const normalizeOrigin = (value: string): string => value.trim().replace(/\/+$/, '').toLowerCase();

const allowedOriginSet = new Set<string>(
  [
    ...env.allowedOrigins,
    env.frontendUrl,
    'https://inkoma.netlify.app',
  ]
    .filter(Boolean)
    .map(normalizeOrigin)
);

if (env.nodeEnv === 'production' && env.allowedOrigins.length === 0) {
  logger.warn(
    `ALLOWED_ORIGINS is not explicitly set — permitting default frontend (${env.frontendUrl}).`
  );
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }
      const normalized = normalizeOrigin(origin);
      const isInkomaNetlifyPreview = /^https:\/\/[a-z0-9-]+--inkoma\.netlify\.app$/i.test(normalized);
      if (allowedOriginSet.has(normalized) || isInkomaNetlifyPreview) {
        callback(null, true);
      } else {
        callback(new ApiError(403, 'Origin not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-paystack-signature'],
    optionsSuccessStatus: 204,
  })
);

// ── Swagger documentation ──────────────────────────────────────────────────
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
app.get('/api-docs.json', (_req: Request, res: Response) => {
  res.status(200).json(swaggerDocument);
});

// ── Rate limiting ─────────────────────────────────────────────────────────
app.use(limiter);

// ── Body parsing ──────────────────────────────────────────────────────────
app.use(
  express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// ── NoSQL injection sanitisation ─────────────────────────────────────────
app.use(mongoSanitize());

// ── HTTP parameter pollution prevention ──────────────────────────────────
app.use(hpp());

// ── HTTP request logging ──────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'test') {
  app.use(
    morgan('combined', {
      stream: { write: (msg: string) => logger.http(msg.trim()) },
    })
  );
}

// ── Health check ──────────────────────────────────────────────────────────
app.get('/health', (_req: Request, res: Response) => {
  const dbReady = mongoose.connection.readyState === 1;
  const statusCode = dbReady ? 200 : 503;

  res.status(statusCode).json({
    status: dbReady ? 'ok' : 'degraded',
    db: dbReady ? 'connected' : 'disconnected',
    cache: cacheService.status(),
    cacheState: cacheService.clientState(),
    timestamp: new Date().toISOString(),
  });
});

// ── API routes ────────────────────────────────────────────────────────────
app.use('/api/v1', routes);

// ── 404 handler ───────────────────────────────────────────────────────────
app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// ── Global error handler ──────────────────────────────────────────────────
app.use(errorMiddleware);

export default app;
