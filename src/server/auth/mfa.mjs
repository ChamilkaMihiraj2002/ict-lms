import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';

export function personalAdminIdentity(name, email) {
  return typeof name === 'string' && Boolean(name.trim()) && name.length <= 100 &&
    typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
    !/^(admin(istrator)?|root|teacher|support|office|info)([+.@_-])/i.test(email);
}

function encryptionKey() {
  if (!process.env.JWT_SECRET) throw new Error('Configure JWT_SECRET for MFA encryption.');
  return hkdfSync('sha256', process.env.JWT_SECRET, '', 'ict-lms/totp/v1', 32);
}

export function sealSecret(base32) {
  if (!/^[A-Z2-7]{32}$/i.test(base32 ?? '')) throw new Error('Supply a personal 32-character Base32 authenticator secret.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(Secret.fromBase32(base32).buffer)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function matchingStep(encrypted, code, timestamp = Date.now()) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !encrypted) return null;
  const bytes = Buffer.from(encrypted, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  const secret = new Secret({ buffer: Uint8Array.from(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()])).buffer });
  const delta = new TOTP({ secret }).validate({ token: code, timestamp, window: 1 });
  return delta === null ? null : Math.floor(timestamp / 30000) + delta;
}
