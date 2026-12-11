import { getEnv } from '../configs/env.mjs';
import { AUTH_COOKIE_NAME } from '../middlewares/auth.mjs';
import { loginUser, registerUser } from '../services/authService.mjs';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function getCookieOptions() {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
  };
}

export async function register(req, res, next) {
  try {
    const { user, token } = await registerUser(req.body);
    res.cookie(AUTH_COOKIE_NAME, token, {
      ...getCookieOptions(),
      maxAge: SEVEN_DAYS_MS,
    });
    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
}

export async function login(req, res, next) {
  try {
    const { user, token } = await loginUser(req.body);
    res.cookie(AUTH_COOKIE_NAME, token, {
      ...getCookieOptions(),
      maxAge: SEVEN_DAYS_MS,
    });
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
}

export function logout(_req, res) {
  res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
  res.status(200).json({ ok: true });
}

export function me(req, res) {
  res.status(200).json({ user: req.user });
}
