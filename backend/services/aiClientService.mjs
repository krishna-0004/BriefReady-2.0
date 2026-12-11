import { getEnv } from '../configs/env.mjs';
import {
  aiAnalyzeResponseSchema,
  aiDeveloperPackResponseSchema,
} from '../validators/aiResponseValidator.mjs';
import { AppError } from '../utils/AppError.mjs';

let customFetch = null;

export function setAiFetch(fetchFn) {
  customFetch = fetchFn;
}

export function resetAiFetch() {
  customFetch = null;
}

async function postToAiService(path, payload, responseSchema, timeoutMessage) {
  const env = getEnv();
  const fetchFn = customFetch || globalThis.fetch;
  const url = `${env.AI_SERVICE_URL.replace(/\/+$/, '')}${path}`;

  let response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AI-Secret': env.AI_SHARED_SECRET,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new AppError(504, 'AI_TIMEOUT', timeoutMessage);
    }
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'AI service is currently unreachable'
    );
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new AppError(
      502,
      'AI_BAD_OUTPUT',
      'AI service returned non-JSON response'
    );
  }

  if (!response.ok) {
    const code = body?.error?.code || 'AI_UNAVAILABLE';
    const message = body?.error?.message || 'AI service returned an error';
    const statusMap = {
      AI_TIMEOUT: 504,
      AI_RATE_LIMIT: 429,
      AI_BAD_OUTPUT: 502,
      AI_NOT_CONFIGURED: 503,
      INPUT_TOO_LARGE: 413,
      UNAUTHORIZED: 502,
    };
    throw new AppError(statusMap[code] || 503, code, message);
  }

  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      502,
      'AI_BAD_OUTPUT',
      'AI service response failed schema validation'
    );
  }

  return parsed.data;
}

/**
 * Call the private FastAPI /analyze endpoint with X-AI-Secret and timeout.
 * Maps network, timeout, quota, and invalid-output errors to stable codes.
 */
export async function callAiAnalyze(payload) {
  return postToAiService(
    '/analyze',
    payload,
    aiAnalyzeResponseSchema,
    'AI analysis timed out waiting for the AI service'
  );
}

/**
 * Call the private FastAPI /developer-pack endpoint for a single Part B batch.
 */
export async function callAiDeveloperPack(payload) {
  return postToAiService(
    '/developer-pack',
    payload,
    aiDeveloperPackResponseSchema,
    'Developer pack generation timed out waiting for the AI service'
  );
}
