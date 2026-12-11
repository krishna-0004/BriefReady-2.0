import jwt from 'jsonwebtoken';
import { getEnv } from '../configs/env.mjs';
import { User } from '../models/User.mjs';
import { AppError } from '../utils/AppError.mjs';

export const AUTH_COOKIE_NAME = 'briefready_token';

export async function requireAuth(req, _res, next) {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (!token) {
      return next(
        new AppError(401, 'UNAUTHORIZED', 'Authentication required')
      );
    }

    const env = getEnv();
    let payload;
    try {
      payload = jwt.verify(token, env.JWT_SECRET);
    } catch {
      return next(
        new AppError(401, 'UNAUTHORIZED', 'Invalid or expired session')
      );
    }

    const user = await User.findById(payload.sub).lean();
    if (!user) {
      return next(
        new AppError(401, 'UNAUTHORIZED', 'Invalid or expired session')
      );
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}
