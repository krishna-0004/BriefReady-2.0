import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { getEnv } from '../configs/env.mjs';

export function securityMiddleware() {
  const env = getEnv();
  return [
    helmet(),
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
    }),
  ];
}

export function createApiRateLimiter() {
  const env = getEnv();
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.NODE_ENV === 'test' ? 2000 : 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests, please try again later.',
      },
    },
  });
}

export function createAuthRateLimiter() {
  const env = getEnv();
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.NODE_ENV === 'test' ? 1000 : 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts, please try again later.',
      },
    },
  });
}
