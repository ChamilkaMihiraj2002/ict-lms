import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Secret, TOTP } from 'otpauth';
import { beforeEach, expect, test, vi } from 'vitest';
import { matchingStep } from '@/server/auth/mfa.mjs';

const db = vi.hoisted(() => ({
  user: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  authSession: { deleteMany: vi.fn() },
  $transaction: vi.fn(run => run(db)),
  $disconnect: vi.fn(),
}));

vi.mock('dotenv/config', () => ({}));
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: class {} }));
vi.mock('@prisma/client', () => ({ PrismaClient: class { constructor() { return db; } } }));

const secret = new Secret({ size: 20 });
const identity = { name: 'Kai', email: 'Kai@example.org' };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/unused');
  vi.stubEnv('LMS_ADMIN_EMAIL', identity.email);
  vi.stubEnv('LMS_ADMIN_NAME', identity.name);
  vi.stubEnv('LMS_ADMIN_PASSWORD', randomBytes(20).toString('hex'));
  vi.stubEnv('LMS_ADMIN_TOTP_SECRET', secret.base32);
  vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
});

async function provision(...args) {
  // Isolate CLI arguments and failure status from the test runner.
  vi.stubGlobal('process', { ...process, argv: ['node', 'create-admin.mjs', ...args], exitCode: 0 });
  await import('../../scripts/create-admin.mjs');
  expect(db.$disconnect).toHaveBeenCalledOnce();
  return process.exitCode;
}

test('new administrators get a hashed password and an encrypted, usable authenticator', async () => {
  expect(await provision()).toBe(0);
  const { data } = db.user.create.mock.calls[0][0];
  expect(data).toMatchObject({ role: 'ADMIN', email: identity.email.toLowerCase(), name: identity.name });
  expect(await bcrypt.compare(process.env.LMS_ADMIN_PASSWORD, data.password)).toBe(true);
  const timestamp = 1800000000000;
  const totp = new TOTP({ secret });
  const code = totp.generate({ timestamp });
  expect(data.totpSecret).not.toContain(secret.base32);
  expect(matchingStep(data.totpSecret, code, timestamp)).toBe(timestamp / 30000);
  const validCodes = [-1, 0, 1].map(step => totp.generate({ timestamp: timestamp + step * 30000 }));
  const invalidCode = ['000000', '000001', '000002', '000003'].find(value => !validCodes.includes(value));
  expect(matchingStep(data.totpSecret, invalidCode, timestamp)).toBeNull();
},15000);

test('existing enrollment targets the exact unconfigured account and revokes old sessions', async () => {
  db.user.findUnique.mockResolvedValueOnce(identity);
  db.user.update.mockResolvedValueOnce({ id: 'existing' });
  expect(await provision('--enroll-existing')).toBe(0);
  expect(db.user.update).toHaveBeenCalledWith({
    where: { ...identity, totpSecret: null },
    data: { role: 'ADMIN', totpSecret: expect.any(String) },
  });
  expect(db.authSession.deleteMany).toHaveBeenCalledWith({ where: { userId: 'existing' } });
});

test.each([
  [null, /No account/],
  [{ name: 'Other' }, /must match/],
  [{ ...identity, totpSecret: 'configured' }, /already has/],
])('refuses unsafe enrollment of %j', async (account, message) => {
  db.user.findUnique.mockResolvedValueOnce(account);
  expect(await provision('--enroll-existing')).toBe(1);
  expect(console.error).toHaveBeenCalledWith(expect.stringMatching(message));
  expect(db.user.update).not.toHaveBeenCalled();
  expect(db.authSession.deleteMany).not.toHaveBeenCalled();
});

test.each([
  ['LMS_ADMIN_EMAIL', 'admin@example.org', /personal email/],
  ['LMS_ADMIN_PASSWORD', 'short', /12 characters/],
  ['LMS_ADMIN_TOTP_SECRET', undefined, /Base32/],
  ['JWT_SECRET', undefined, /JWT_SECRET/],
  ['DATABASE_URL', undefined, /DATABASE_URL/],
])('validates %s before creating a user', async (key, value, message) => {
  vi.stubEnv(key, value);
  await expect(provision()).rejects.toThrow(message);
  expect(db.user.create).not.toHaveBeenCalled();
});

test.each([['P2002', /already exists/], ['P1001', /connectivity/]])('reports %s without printing database details', async (code, message) => {
  db.user.create.mockRejectedValueOnce({ code, message: 'private database details' });
  expect(await provision()).toBe(1);
  expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(message));
  expect(JSON.stringify(console.error.mock.calls)).not.toContain('private database details');
});
