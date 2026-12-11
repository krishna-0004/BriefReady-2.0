import crypto from 'node:crypto';
import { AppError } from './AppError.mjs';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

function resolveKey(keyMaterial) {
  if (!keyMaterial || typeof keyMaterial !== 'string' || !keyMaterial.trim()) {
    throw new AppError(
      503,
      'CONNECTOR_NOT_CONFIGURED',
      'TOKEN_ENCRYPTION_KEY is required for token encryption'
    );
  }
  const trimmed = keyMaterial.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 32) {
    return b64;
  }
  if (Buffer.byteLength(trimmed, 'utf8') === 32) {
    return Buffer.from(trimmed, 'utf8');
  }
  throw new AppError(
    500,
    'INVALID_ENCRYPTION_KEY',
    'TOKEN_ENCRYPTION_KEY must be a 32-byte key (64 hex characters or 32-byte base64)'
  );
}

/**
 * Encrypt a token string using AES-256-GCM (random 96-bit IV + auth tag).
 * Output format: base64(iv):base64(authTag):base64(ciphertext)
 */
export function encryptToken(plaintext, keyMaterial) {
  if (!plaintext) return null;
  const key = resolveKey(keyMaterial);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypt an AES-256-GCM token string and verify its authentication tag.
 */
export function decryptToken(payload, keyMaterial) {
  if (!payload) return null;
  const key = resolveKey(keyMaterial);
  const parts = String(payload).split(':');
  if (parts.length !== 3) {
    throw new AppError(500, 'TOKEN_DECRYPT_FAILED', 'Invalid encrypted token format');
  }
  const [ivB64, tagB64, dataB64] = parts;
  try {
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new AppError(
      401,
      'GMAIL_RECONNECT_REQUIRED',
      'Unable to decrypt stored Gmail token. Please reconnect Gmail.'
    );
  }
}
