import { Router } from 'express';
import { healthCheck } from '../controllers/healthController.mjs';

export function createHealthRouter() {
  const router = Router();
  router.get('/', healthCheck);
  return router;
}
