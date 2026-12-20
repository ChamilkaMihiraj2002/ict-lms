import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Secret, TOTP } from 'otpauth';
import { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { beforeEach, expect, test, vi } from 'vitest';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as changePassword } from '@/app/api/auth/password/route';
import { PATCH as editProfile, GET as profile } from '@/app/api/auth/me/route';
import { DELETE as deleteUser, PATCH as editUser } from '@/app/api/admin/users/route';
import { proxy } from '@/proxy';
import { requireUser } from '@/server/auth/authorization';
import { sealSecret } from '@/server/auth/mfa.mjs';
import { COOKIE_NAME, tokenDigest, verifySession } from '@/server/auth/session';
import { loginKeys } from '@/server/auth/throttle';
import { prisma } from '@/server/db/prisma';

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/server/db/prisma', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    authSession: { create: vi.fn(), findUnique: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    authAudit: { create: vi.fn() },
    auditEvent: { create: vi.fn(), findMany: vi.fn() },
    incident: { findFirst: vi.fn(), create: vi.fn() },
    loginBucket: { updateMany: vi.fn() },
    user: {
      findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn(),
      create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(),
    },
  },
}));

const student = { id: 's1', role: 'STUDENT', name: 'Maya', email: 'maya@example.org' };
const admin = { id: 'a1', role: 'ADMIN', name: 'Kai', email: 'kai@example.org' };
const password = randomBytes(16).toString('hex');
const hash = bcrypt.hashSync(password, 4);
const token = randomBytes(32).toString('hex');
const credentials = { email: student.email, password };
const session = { userId: student.id, user: student, expiresAt: new Date(Date.now() + 60000), adminMfa: false };
const request = body => new Request('https://example.org', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
  vi.stubEnv('AUTH_CLIENT_IP_HEADER', undefined);
  cookies.mockResolvedValue(new Map());
  prisma.$transaction.mockImplementation(run => run(prisma));
  prisma.auditEvent.create.mockResolvedValue({ id: 'audit-1' });
  prisma.auditEvent.findMany.mockResolvedValue([]);
  prisma.incident.findFirst.mockResolvedValue(null);
  prisma.user.findMany.mockResolvedValue([{ ...student, password: hash, totpSecret: null }]);
});

function signInAs(user) {
  cookies.mockResolvedValue(new Map([[COOKIE_NAME, { value: token }]]));
  prisma.authSession.findUnique.mockResolvedValue({ ...session, userId: user.id, user, adminMfa: user.role === 'ADMIN' });
  prisma.user.findUnique.mockResolvedValue(user);
}

function reserveAttempts() {
  const bucket = [{ expiresAt: new Date(Date.now() + 900000) }];
  prisma.$queryRaw.mockResolvedValueOnce(bucket).mockResolvedValueOnce(bucket);
}

test('registration normalizes a student, hashes the password and stores only a digest of the cookie', async () => {
  prisma.user.create.mockResolvedValue(student);
  const response = await register(request({
    name: ' Maya ', email: ' MAYA@example.org ', password, role: 'ADMIN', grade: '11', medium: 'SINHALA',
  }));
  expect(await response.json()).toEqual({ success: true, user: student });
  const { data } = prisma.user.create.mock.calls[0][0];
  expect(data).toMatchObject({ name: student.name, email: student.email, role: 'STUDENT', grade: 11, medium: 'SINHALA' });
  expect(bcrypt.getRounds(data.password)).toBe(12);
  expect(await bcrypt.compare(password, data.password)).toBe(true);
  const cookie = response.cookies.get(COOKIE_NAME);
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 604800 });
  expect(cookie.value).toMatch(/^[a-f0-9]{64}$/);
  expect(prisma.authSession.create).toHaveBeenCalledWith({ data: {
    digest: tokenDigest(cookie.value), userId: student.id, adminMfa: false, expiresAt: expect.any(Date),
  } });
  expect(prisma.authAudit.create).toHaveBeenCalledWith({ data: { event: 'register', subject: student.id, flow: 'F07' } });
});

test('registration rejects invalid identities, weak passwords and duplicate accounts without issuing sessions', async () => {
  for (const fields of [{ email: 'invalid' }, { password: 'short' }, { password: 'Password1234' }]) {
    expect((await register(request({ ...student, password, ...fields }))).status).toBe(400);
  }
  expect(prisma.user.create).not.toHaveBeenCalled();
  prisma.user.create.mockRejectedValue({ code: 'P2002' });
  expect((await register(request({ ...student, password }))).status).toBe(400);
  expect((await register(request(undefined))).status).toBe(400);
  expect(prisma.authSession.create).not.toHaveBeenCalled();
});

test('student login returns the exact legacy account, releases both reservations and omits secrets', async () => {
  reserveAttempts();
  const legacy = { ...student, email: 'Maya@example.org', id: 'legacy' };
  prisma.user.findMany.mockResolvedValue([student, { ...legacy, password: hash, totpSecret: null }]);
  prisma.$queryRaw.mockResolvedValueOnce([{ id: legacy.id }]);
  const response = await login(request({ email: legacy.email, password, portal: 'STUDENT' }));
  expect(await response.json()).toEqual({ success: true, user: legacy });
  expect(prisma.loginBucket.updateMany).toHaveBeenCalledTimes(2);
  expect(prisma.authSession.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: legacy.id, adminMfa: false }) });
});

test('missing credentials, unknown users, wrong passwords and wrong portals have the same public failure', async () => {
  for (const body of [undefined, { email: 'absent@example.org' }, { ...credentials, password: 'wrong' }, { ...credentials, portal: 'ADMIN' }]) {
    reserveAttempts();
    if (body?.email === 'absent@example.org') prisma.user.findMany.mockResolvedValueOnce([]);
    const response = await login(request(body));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unable to sign in with those credentials.' });
  }
  expect(prisma.authSession.create).not.toHaveBeenCalled();
  expect(prisma.authAudit.create).toHaveBeenCalledTimes(4);
});

test('login refuses a credential snapshot that changed before locking', async () => {
  reserveAttempts();
  prisma.$queryRaw.mockResolvedValueOnce([]);
  expect((await login(request({ ...credentials, email: student.email.toUpperCase() }))).status).toBe(401);
  expect(prisma.authSession.create).not.toHaveBeenCalled();
});

test('administrator login requires MFA and only issues a session if the code was consumed once', async () => {
  const secret = new Secret({ size: 20 });
  const totpSecret = sealSecret(secret.base32);
  prisma.user.findMany.mockResolvedValue([{ ...admin, password: hash, totpSecret }]);
  const body = { email: admin.email, portal: 'ADMIN', password };
  reserveAttempts();
  expect((await login(request(body))).status).toBe(401);
  const totp = new TOTP({ secret }).generate();
  for (const count of [1, 0]) {
    reserveAttempts();
    prisma.$queryRaw.mockResolvedValueOnce([{ id: admin.id }]);
    prisma.user.updateMany.mockResolvedValueOnce({ count });
    const response = await login(request({ ...body, totp }));
    expect(response.status).toBe(count ? 200 : 401);
    if (count) expect(await response.json()).toEqual({ success: true, user: admin });
  }
  const { where, data } = prisma.user.updateMany.mock.calls[0][0];
  expect(where).toEqual({ id: admin.id, totpSecret, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: data.lastTotpStep } }] });
  expect(prisma.authSession.create).toHaveBeenCalledTimes(1);
  expect(prisma.authSession.create).toHaveBeenCalledWith({ data: expect.objectContaining({ adminMfa: true }) });
});

test.each(['ip', 'account'])('an exhausted %s bucket blocks credential lookup and audits opaque identifiers', async dimension => {
  if (dimension === 'account') prisma.$queryRaw.mockResolvedValueOnce([{ expiresAt: new Date() }]);
  prisma.$queryRaw.mockResolvedValueOnce([]);
  expect((await login(request(credentials))).status).toBe(429);
  expect(prisma.user.findMany).not.toHaveBeenCalled();
  const digest = expect.stringMatching(/^[a-f0-9]{64}$/);
  expect(prisma.authAudit.create).toHaveBeenCalledWith({ data: { flow: 'F08', event: 'login_blocked', subject: digest, source: digest } });
});

test('only a configured header with one valid IP changes the throttle key', () => {
  const keys = ip => loginKeys(new Request('https://example.org', { headers: { 'x-real-ip': ip } }), student.email);
  const unknown = keys('192.0.2.1');
  vi.stubEnv('AUTH_CLIENT_IP_HEADER', 'x-real-ip');
  expect(keys('192.0.2.1, 192.0.2.2')).toEqual(unknown);
  expect(keys('192.0.2.1').ip).not.toBe(unknown.ip);
  expect(keys('2001:db8::1')).toEqual(keys('2001:0db8:0:0:0:0:0:1'));
  expect(keys('2001:db8::1').ip).not.toBe(unknown.ip);
  vi.stubEnv('JWT_SECRET', undefined);
  expect(() => keys('::1')).toThrow(/JWT_SECRET/);
});

test('session verification rejects malformed, missing, expired and non-MFA administrator sessions', async () => {
  expect(await verifySession('bad')).toBeNull();
  expect(prisma.authSession.findUnique).not.toHaveBeenCalled();
  for (const record of [null, { ...session, expiresAt: new Date(0) }, { ...session, user: admin }]) {
    prisma.authSession.findUnique.mockResolvedValueOnce(record);
    expect(await verifySession(token)).toBeNull();
  }
});

test('profile updates validate identity, ignore role changes and require MFA after promotion', async () => {
  expect((await profile()).status).toBe(401);
  signInAs(student);
  expect((await editProfile(request({ ...student, email: 'invalid' }))).status).toBe(400);
  prisma.user.update.mockResolvedValue(student);
  expect((await editProfile(request({ ...student, role: 'ADMIN' }))).status).toBe(200);
  expect(prisma.user.update.mock.calls[0][0].data).toEqual({ email: student.email, name: student.name });
  prisma.user.findUnique.mockResolvedValueOnce(admin);
  expect((await profile()).status).toBe(401);
  signInAs(admin);
  expect((await editProfile(request({ ...admin, email: 'root@example.org' }))).status).toBe(400);
  expect((await editProfile(request(admin))).status).toBe(200);
});

test('promotion requires an enrolled personal account and revokes all its sessions', async () => {
  signInAs(admin);
  const promote = () => editUser(request({ userId: student.id, role: 'ADMIN' }));
  for (const account of [null, student, { ...student, email: 'admin@example.org', totpSecret: 'enrolled' }]) {
    prisma.user.findUnique.mockResolvedValueOnce(admin).mockResolvedValueOnce(account);
    expect((await promote()).status).toBe(400);
  }
  expect(prisma.user.update).not.toHaveBeenCalled();
  prisma.user.findUnique.mockResolvedValueOnce(admin).mockResolvedValueOnce({ ...student, totpSecret: 'enrolled' });
  prisma.user.update.mockResolvedValue({ ...student, role: 'ADMIN' });
  expect((await promote()).status).toBe(200);
  expect(prisma.user.update.mock.calls[0][0].data).toEqual({ role: 'ADMIN', sessions: { deleteMany: {} } });
});

test('changing a grade preserves the role and active sessions', async () => {
  signInAs(admin);
  prisma.user.update.mockResolvedValue({ ...student, grade: 11 });
  const response = await editUser(request({ userId: student.id, grade: 11 }));
  expect(response.status).toBe(200);
  expect(prisma.user.update.mock.calls[0][0].data).toEqual({ grade: 11 });
});

test.each([
  [{ userId: student.id, grade: 5 }],
  [{ userId: student.id, grade: 14 }],
  [{ userId: student.id, grade: 10.5 }],
  [{ userId: student.id, medium: 'FRENCH' }],
  [{ userId: student.id, role: 'TEACHER' }],
  [{ grade: 11 }],
])('admin user updates reject invalid fields: %j', async body => {
  signInAs(admin);

  const response = await editUser(request(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: body.userId
      ? 'Choose a valid grade, medium and role.'
      : 'User ID is required',
  });
  expect(prisma.user.update).not.toHaveBeenCalled();
});

test('admin user deletion validates the ID and records the successful audit', async () => {
  signInAs(admin);

  const missingId = await deleteUser(
    new Request('https://example.org/api/admin/users', { method: 'DELETE' })
  );
  expect(missingId.status).toBe(400);
  expect(prisma.user.delete).not.toHaveBeenCalled();

  prisma.user.delete.mockResolvedValue(student);
  const response = await deleteUser(
    new Request('https://example.org/api/admin/users?id=s1', { method: 'DELETE' })
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true });
  expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: student.id } });
  expect(prisma.auditEvent.create).toHaveBeenCalledWith({
    data: {
      actorId: admin.id,
      category: 'ADMINISTRATION',
      action: 'DELETE_USER',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: student.id,
      details: undefined,
    },
  });
});

test('authorization audits a session whose user no longer exists', async () => {
  signInAs(student);
  prisma.user.findUnique.mockResolvedValueOnce(null);

  await expect(requireUser()).rejects.toMatchObject({
    message: 'Your account is no longer available.',
    status: 401,
  });
  expect(prisma.auditEvent.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      actorId: student.id,
      category: 'AUTHORIZATION',
      action: 'ACCESS',
      outcome: 'DENIED',
      details: { reason: 'SESSION_USER_NOT_FOUND' },
    }),
  });
});

test('authorization audits a required-role mismatch before denying access', async () => {
  signInAs(student);

  await expect(requireUser('ADMIN')).rejects.toMatchObject({
    message: 'You do not have access to this action.',
    status: 403,
  });
  expect(prisma.auditEvent.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      actorId: student.id,
      category: 'AUTHORIZATION',
      action: 'ACCESS',
      outcome: 'DENIED',
      resourceType: 'ADMIN_ROUTE',
      details: { requiredRole: 'ADMIN', actualRole: 'STUDENT' },
    }),
  });
});

test('password change verifies the old password and revokes sessions only after a successful update', async () => {
  signInAs(student);
  prisma.user.findUniqueOrThrow.mockResolvedValue({ password: hash });
  const newPassword = randomBytes(16).toString('hex');
  const change = fields => changePassword(request({ currentPassword: password, newPassword, ...fields }));
  expect((await change({ newPassword: 'bad' })).status).toBe(400);
  expect((await change({ currentPassword: null })).status).toBe(403);
  expect((await change({ currentPassword: 'wrong' })).status).toBe(403);
  expect(prisma.user.updateMany).not.toHaveBeenCalled();
  prisma.user.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
  expect((await change()).status).toBe(401);
  expect(prisma.authSession.deleteMany).not.toHaveBeenCalled();
  const response = await change();
  const { where, data } = prisma.user.updateMany.mock.lastCall[0];
  expect(where).toEqual({ id: student.id, password: hash });
  expect(await bcrypt.compare(newPassword, data.password)).toBe(true);
  expect(prisma.authSession.deleteMany).toHaveBeenCalledWith({ where: { userId: student.id } });
  expect(response.cookies.get(COOKIE_NAME).maxAge).toBe(0);
});

test('logout clears stale cookies and audits only a deleted session', async () => {
  expect((await logout()).cookies.get(COOKIE_NAME).maxAge).toBe(0);
  signInAs(student);
  prisma.authSession.delete.mockResolvedValueOnce(session).mockRejectedValueOnce({ code: 'P2025' });
  expect((await logout()).cookies.get(COOKIE_NAME).maxAge).toBe(0);
  expect(prisma.authSession.delete.mock.calls[0][0].where).toEqual({ digest: tokenDigest(token) });
  expect((await logout()).cookies.get(COOKIE_NAME).maxAge).toBe(0);
  expect(prisma.authAudit.create).toHaveBeenCalledExactlyOnceWith({ data: { flow: 'F07', event: 'logout', subject: student.id } });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  prisma.authSession.delete.mockRejectedValueOnce(new Error('Session store unavailable'));
  const failure = await logout();
  expect(failure.status).toBe(500);
  expect(failure.cookies.get(COOKIE_NAME)).toBeUndefined();
  expect(log).toHaveBeenCalledWith('LMS request failed');
});

test('proxy permits public routes, separates portals and fails closed on session errors', async () => {
  const visit = (path, authenticated = false) => proxy(new NextRequest('https://example.org' + path, {
    headers: authenticated ? { cookie: COOKIE_NAME + '=' + token } : {},
  }));
  const redirect = async (path, authenticated = false) => new URL((await visit(path, authenticated)).headers.get('location'));
  expect((await visit('/api/auth/login')).status).toBe(200);
  expect((await visit('/login/admin')).status).toBe(200);
  expect((await visit('/api/auth/me')).status).toBe(401);
  expect((await visit('/api/admin/users')).status).toBe(401);
  expect((await redirect('/profile')).pathname).toBe('/login');
  const target = await redirect('/admin/users');
  expect(target.pathname).toBe('/login/admin');
  expect(target.searchParams.get('callbackUrl')).toBe('/admin/users');
  signInAs(student);
  expect((await visit('/api/admin/users', true)).status).toBe(403);
  expect((await redirect('/admin', true)).pathname).toBe('/');
  expect((await redirect('/login', true)).pathname).toBe('/');
  signInAs(admin);
  expect((await redirect('/register', true)).pathname).toBe('/admin');
  expect((await visit('/api/admin/users', true)).status).toBe(200);
  prisma.authSession.findUnique.mockRejectedValueOnce(new Error());
  expect((await visit('/profile', true)).status).toBe(503);
});
