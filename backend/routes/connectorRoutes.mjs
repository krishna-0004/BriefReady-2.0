import { Router } from 'express';
import {
  gmailAuthUrl,
  gmailDisconnect,
  gmailOAuthCallback,
  gmailStatus,
} from '../controllers/connectorController.mjs';
import { requireAuth } from '../middlewares/auth.mjs';

export function createConnectorRouter() {
  const router = Router();

  router.get('/gmail/auth-url', requireAuth, gmailAuthUrl);
  router.get('/gmail/callback', gmailOAuthCallback);
  router.get('/gmail/status', requireAuth, gmailStatus);
  router.post('/gmail/disconnect', requireAuth, gmailDisconnect);

  return router;
}
