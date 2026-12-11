import { getDatabaseStatus } from '../configs/db.mjs';

export function healthCheck(_req, res) {
  const database = getDatabaseStatus();
  res.status(200).json({
    status: 'ok',
    database,
    timestamp: new Date().toISOString(),
  });
}
