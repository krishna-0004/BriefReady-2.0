const ALLOWED_KEYS = new Set([
  'projectId',
  'userId',
  'messageId',
  'requirementId',
  'version',
  'stage',
  'action',
  'errorCode',
  'statusCode',
  'durationMs',
  'channel',
  'connector',
  'updateId',
  'threadId',
  'deliveryId',
  'reason',
  'cached',
  'count',
  'pauseCode',
  'questionsSentCount',
  'outcome',
  'syncedCount',
  'pollMs',
  'batch',
  'part',
]);

function sanitizeMeta(meta = {}) {
  const clean = {};
  for (const [key, val] of Object.entries(meta)) {
    if (ALLOWED_KEYS.has(key) && val !== undefined && val !== null) {
      clean[key] = val;
    }
  }
  return clean;
}

export function logInfo(event, meta = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({ level: 'info', event, ...sanitizeMeta(meta) }));
}

export function logError(event, meta = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.error(JSON.stringify({ level: 'error', event, ...sanitizeMeta(meta) }));
}
