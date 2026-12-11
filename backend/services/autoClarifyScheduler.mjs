import { logError, logInfo } from '../utils/logger.mjs';
import {
  AUTO_CLARIFY_POLL_INTERVAL_MS,
  pollDueAutoClarifyProjects,
} from './autoClarifyService.mjs';

export function startAutoClarifyPolling(intervalMs = AUTO_CLARIFY_POLL_INTERVAL_MS) {
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    const started = Date.now();
    try {
      const results = await pollDueAutoClarifyProjects();
      if (results.length > 0) {
        logInfo('gmail_autoclarify_tick', {
          count: results.length,
          pollMs: Date.now() - started,
        });
      }
    } catch (err) {
      logError('gmail_autoclarify_scheduler_error', {
        errorCode: err.code || 'SCHEDULER_ERROR',
      });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    tick,
  };
}
