import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().trim().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters long'),
  JWT_EXPIRES_IN: z.string().trim().min(1).default('7d'),
  FRONTEND_URL: z
    .string()
    .trim()
    .url('FRONTEND_URL must be a valid URL')
    .default('http://localhost:5173'),
  AI_SERVICE_URL: z
    .string()
    .trim()
    .url('AI_SERVICE_URL must be a valid URL')
    .default('http://127.0.0.1:8000'),
  AI_SHARED_SECRET: z
    .string()
    .trim()
    .min(1, 'AI_SHARED_SECRET is required')
    .default('briefready-local-ai-secret'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(25000),

  // Telegram connector (optional — app starts normally with "Not configured" when unset)
  TELEGRAM_BOT_TOKEN: z.string().trim().optional().default(''),
  TELEGRAM_BOT_USERNAME: z.string().trim().optional().default(''),

  // Gmail OAuth connector (optional — app starts normally with "Not configured" when unset)
  GMAIL_CLIENT_ID: z.string().trim().optional().default(''),
  GMAIL_CLIENT_SECRET: z.string().trim().optional().default(''),
  GMAIL_REDIRECT_URI: z
    .string()
    .trim()
    .optional()
    .default('http://localhost:5000/api/connectors/gmail/callback'),
  TOKEN_ENCRYPTION_KEY: z.string().trim().optional().default(''),
});

/**
 * Validate environment variables using Zod.
 * Throws a clear error naming every missing or invalid variable.
 */
export function parseEnv(rawEnv = process.env) {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const key = issue.path.join('.') || 'ENV';
        const msg =
          issue.code === 'invalid_type' && issue.received === 'undefined'
            ? 'Missing required environment variable'
            : issue.message;
        return `${key}: ${msg}`;
      })
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

let cachedEnv = null;

export function getEnv() {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache() {
  cachedEnv = null;
}
