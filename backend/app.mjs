import express from 'express';
import cookieParser from 'cookie-parser';
import { getEnv } from './configs/env.mjs';
import {
  createApiRateLimiter,
  securityMiddleware,
} from './middlewares/security.mjs';
import { notFound } from './middlewares/notFound.mjs';
import { errorHandler } from './middlewares/errorHandler.mjs';
import { createHealthRouter } from './routes/healthRoutes.mjs';
import { createAuthRouter } from './routes/authRoutes.mjs';
import { createProjectRouter } from './routes/projectRoutes.mjs';
import { createConnectorRouter } from './routes/connectorRoutes.mjs';

export function createApp() {
  // Validate env when building the app
  getEnv();

  const app = express();
  app.disable('x-powered-by');

  app.use(...securityMiddleware());
  app.use(createApiRateLimiter());
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api/health', createHealthRouter());
  app.use('/api/auth', createAuthRouter());
  app.use('/api/projects', createProjectRouter());
  app.use('/api/connectors', createConnectorRouter());

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

export default createApp;
