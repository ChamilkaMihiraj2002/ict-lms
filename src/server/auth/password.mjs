import { createHash } from 'node:crypto';
import digests from './blocked-digests.json' with { type: 'json' };

const blocked = new Set(digests);
export function passwordError(password) {
  if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password) > 72) {
    return 'Use at least 12 characters and at most 72 UTF-8 bytes.';
  }
  const digest = createHash('sha256').update(password.toLowerCase()).digest('hex');
  if (blocked.has(digest)) return 'Choose a different password. This password is on the compromised-password blocklist.';
  return null;
}
