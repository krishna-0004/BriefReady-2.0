import { Router } from 'express';
import { login, logout, me, register } from '../controllers/authController.mjs';
import { requireAuth } from '../middlewares/auth.mjs';
import { createAuthRateLimiter } from '../middlewares/security.mjs';
import { validateBody } from '../middlewares/validate.mjs';
import { loginSchema, registerSchema } from '../validators/authValidator.mjs';

export function createAuthRouter() {
  const router = Router();
  const authLimiter = createAuthRateLimiter();

  router.post('/register', authLimiter, validateBody(registerSchema), register);
  router.post('/login', authLimiter, validateBody(loginSchema), login);
  router.post('/logout', logout);
  router.get('/me', requireAuth, me);

  return router;
}
