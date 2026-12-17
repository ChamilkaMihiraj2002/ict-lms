// Run only against the isolated database and server described in docs/TESTING.md.
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { Secret, TOTP } from 'otpauth';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const password = randomBytes(24).toString('hex');
const newPassword = randomBytes(24).toString('hex');
const logCanaries = [password, newPassword];
process.env.JWT_SECRET ??= 'local-test-only-secret';

const connectionString = process.env.LMS_TEST_DATABASE_URL;
const base = process.env.LMS_TEST_BASE_URL || 'http://127.0.0.1:3107';
if (!connectionString || new URL(connectionString).hostname !== '127.0.0.1' || new URL(connectionString).port !== '55439' || new URL(base).hostname !== '127.0.0.1') throw new Error('Use the dedicated local test database on port 55439 and a local test server.');
const pool = new pg.Pool({ connectionString });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const suffix = Date.now();
const suiteIp = '2001:db8::' + randomBytes(2).toString('hex');
const userIds = [], itemIds = [];
let courseId;
let checks = 0;
async function api(path, cookie, method = 'GET', body, ip = suiteIp) {
  const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(ip ? { 'x-real-ip': ip } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  return { status: response.status, data, setCookie: response.headers.get('set-cookie'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
function status(result, expected) { assert.equal(result.status, expected, JSON.stringify(result.data)); checks++; }
async function account(role, grade = 10, medium = 'ENGLISH') {
  const email = `test-${role}-${grade}-${medium}-${suffix}@example.com`;
  const secret = new Secret({ size: 20 });
  let user;
  if (role === 'ADMIN') {
    const env = { ...process.env, DATABASE_URL: connectionString, LMS_ADMIN_EMAIL: email, LMS_ADMIN_NAME: 'Test Teacher', LMS_ADMIN_PASSWORD: password, LMS_ADMIN_TOTP_SECRET: secret.base32 };
    const provision = overrides => execFileSync(process.execPath, ['scripts/create-admin.mjs'], { env: { ...env, ...overrides }, stdio: 'pipe' });
    assert.throws(() => provision({ LMS_ADMIN_EMAIL: 'admin@ict.lk' }));
    assert.throws(() => provision({ LMS_ADMIN_PASSWORD: 'password1234' }));
    provision({});
    user = await prisma.user.findUniqueOrThrow({ where: { email: email.toLowerCase() } });
  } else {
    user = await prisma.user.create({ data: { email, name: 'Test Student', role, grade, medium, password: await bcrypt.hash(password, 12) } });
  }
  userIds.push(user.id);
  const totp = new TOTP({ secret }).generate();
  if (role === 'ADMIN') {
    status(await api('/api/auth/login', null, 'POST', { email, password }), 401);
    status(await api('/api/auth/login', null, 'POST', { email, password, totp: 'bad' }), 401);
  }
  if (role === 'ADMIN') status(await api('/api/auth/login', null, 'POST', { email, password, totp, portal: 'STUDENT' }), 401);
  const login = await api('/api/auth/login', null, 'POST', { email, password, totp, portal: role });
  status(login, 200);
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=lax', 'Expires=', 'Max-Age=604800']) assert.ok(login.setCookie.toLowerCase().includes(flag.toLowerCase()));
  assert.ok(!('password' in login.data.user) && !('totpSecret' in login.data.user));
  logCanaries.push(user.password, login.cookie.split('=')[1], secret.base32);
  if (role === 'ADMIN') {
    logCanaries.push(user.totpSecret);
    status(await api('/api/auth/login', null, 'POST', { email, password, totp }), 401);
  }
  return { ...user, cookie: login.cookie };
}
try {
  status(await api('/api/classroom'), 401);
  status(await api('/api/auth/login', null, 'POST', { email: 'admin@ict.lk', password: 'arbitrary' }), 401);
  assert.equal(await prisma.user.count({ where: { email: 'admin@ict.lk' } }), 0); checks++;
  const admin = await account('ADMIN');
  const student = await account('STUDENT');
  status(await api('/api/auth/login', null, 'POST', { email: student.email, password, totp: '123456', portal: 'ADMIN' }), 401);
  const redirect = await fetch(base + '/admin/classroom', { redirect: 'manual' });
  assert.equal(new URL(redirect.headers.get('location'), base).pathname, '/login/admin');
  for (const [path, hasFactor] of [['/login', false], ['/login/admin', true], ['/register', false]]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal((await response.text()).includes('name="totp"'), hasFactor);
  }
  for (const [path, cookie, heading] of [['/admin/classroom', admin.cookie, 'Bring your class together.'], ['/classroom', student.cookie, 'Your classroom, all in one place.']]) {
    const response = await fetch(base + path, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200); assert.ok((await response.text()).includes(heading)); checks++;
  }
  const other = await account('STUDENT', 11);
  const sinhala = await account('STUDENT', 10, 'SINHALA');
  for (const path of ['courses', 'lessons', 'papers', 'quizzes', 'users']) status(await api(`/api/admin/${path}`, student.cookie), 403);
  status(await api('/api/admin/users', student.cookie, 'PATCH', { userId: student.id, role: 'ADMIN' }), 403);
  const activity = { kind: 'ASSIGNMENT', title: 'HTML practice', description: 'Build an accessible page.', grade: 10, medium: 'ENGLISH', maxPoints: 50, dueAt: '2026-01-01T10:00:00Z' };
  status(await api('/api/classroom', student.cookie, 'POST', activity), 403);
  status(await api('/api/classroom', admin.cookie, 'POST', { ...activity, grade: 99 }), 400);
  const created = await api('/api/classroom', admin.cookie, 'POST', activity); status(created, 201); itemIds.push(created.data.id);
  const itemId = created.data.id;
  const announcement = await api('/api/classroom', admin.cookie, 'POST', { ...activity, kind: 'ANNOUNCEMENT', title: 'Class reminder' }); status(announcement, 201); itemIds.push(announcement.data.id);
  const scheduled = await api('/api/classroom', admin.cookie, 'POST', { ...activity, kind: 'CLASS', dueAt: '2026-12-01T10:00:00Z', endsAt: '2026-12-01T11:00:00Z', meetingUrl: 'https://meet.google.com/test' }); status(scheduled, 201); itemIds.push(scheduled.data.id);
  const listed = await api('/api/classroom', student.cookie); status(listed, 200); assert.equal(listed.data.items.filter(i => itemIds.includes(i.id)).length, 3); checks++;
  for (const u of [other, sinhala]) {
    assert.equal((await api('/api/classroom', u.cookie)).data.items.some(i => i.id === itemId), false); checks++;
    status(await api('/api/classroom/submissions', u.cookie, 'POST', { itemId, content: 'forged' }), 404);
  }
  status(await api('/api/classroom/submissions', student.cookie, 'POST', { itemId, content: 'answer', attachmentUrl: 'javascript:alert(1)' }), 400);
  const submit = await api('/api/classroom/submissions', student.cookie, 'POST', { itemId, content: '<main>Hello ICT</main>', attachmentUrl: 'https://example.com/answer' }); status(submit, 201);
  status(await api('/api/classroom/submissions', student.cookie, 'POST', { itemId, content: 'overwrite' }), 409);
  status(await api('/api/classroom/submissions', student.cookie, 'PATCH', { id: submit.data.id, score: 50, feedback: 'forged' }), 403);
  status(await api('/api/classroom/submissions', admin.cookie, 'PATCH', { id: submit.data.id, score: 51, feedback: 'too high' }), 400);
  status(await api('/api/classroom/submissions', admin.cookie, 'PATCH', { id: submit.data.id, score: 43, feedback: 'Good semantic structure.' }), 200);
  const graded = (await api('/api/classroom', student.cookie)).data.items.find(i => i.id === itemId).submissions[0];
  assert.equal(graded.score, 43); assert.equal(graded.feedback, 'Good semantic structure.'); checks++;
  status(await api('/api/classroom', admin.cookie, 'PUT', { ...activity, id: itemId, title: 'Updated instructions' }), 200);
  status(await api('/api/classroom', admin.cookie, 'PUT', { ...activity, id: itemId, grade: 11 }), 400);
  const course = await prisma.course.create({ data: { title: 'Test course', grade: 10, medium: 'ENGLISH', category: 'Programming', description: 'Integration test', modules: { create: { title: 'Module', description: 'Test', lessons: { create: { title: 'Test lesson', sections: [] } } } }, quizzes: { create: { title: 'Test quiz', description: 'Test', grade: 10, medium: 'ENGLISH', questions: { create: { text: 'HTML means?', options: [{ id: 0, text: 'Hypertext Markup Language' }, { id: 1, text: 'Other' }], correctAnswers: [0], explanation: 'Markup language' } } } } }, include: { modules: { include: { lessons: true } }, quizzes: { include: { questions: true } } } });
  courseId = course.id;
  const lessonId = course.modules[0].lessons[0].id, quiz = course.quizzes[0];
  status(await api('/api/progress', other.cookie, 'POST', { lessonId }), 404);
  const completed = await Promise.all(Array.from({ length: 5 }, () => api('/api/progress', student.cookie, 'POST', { lessonId })));
  completed.forEach(r => status(r, 200));
  const me = (await api('/api/auth/me', student.cookie)).data.user;
  assert.equal(me.points, student.points + 25); assert.equal(me.completedLessonIds.filter(id => id === lessonId).length, 1); checks++;
  const publicQuiz = await api(`/api/quizzes?id=${quiz.id}`, student.cookie); status(publicQuiz, 200);
  assert.ok(!('correctAnswers' in publicQuiz.data.questions[0])); assert.ok(!('explanation' in publicQuiz.data.questions[0])); checks++;
  status(await api(`/api/quizzes?id=${quiz.id}`, other.cookie), 404);
  status(await api('/api/submit', student.cookie, 'POST', { quizId: quiz.id, answers: { [quiz.questions[0].id]: [99] } }), 400);
  const quizResult = await api('/api/submit', student.cookie, 'POST', { quizId: quiz.id, studentName: 'Forged name', answers: { [quiz.questions[0].id]: [0] }, timeSpentSeconds: 30 }); status(quizResult, 201);
  assert.equal(quizResult.data.scorePercentage, 100); assert.equal(quizResult.data.studentName, student.name); checks++;
  status(await api(`/api/results?id=${quizResult.data.id}`, student.cookie), 200);
  status(await api(`/api/results?id=${quizResult.data.id}`, other.cookie), 404);
  const profile = await api('/api/auth/me', student.cookie, 'PATCH', { name: 'Updated Student', email: student.email, role: 'ADMIN', grade: 13 }); status(profile, 200);
  assert.equal(profile.data.user.role, 'STUDENT'); assert.equal(profile.data.user.grade, 10); checks++;
  // A stale administrator token must not retain access after demotion.
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'STUDENT' } });
  status(await api('/api/admin/users', admin.cookie), 403);
  status(await api('/api/classroom', admin.cookie, 'POST', activity), 403);
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
  status(await api(`/api/classroom?id=${itemId}`, admin.cookie, 'DELETE'), 200);
  assert.equal(await prisma.submission.count({ where: { itemId } }), 0); checks++;
  const logout = await api('/api/auth/logout', student.cookie, 'POST'); status(logout, 200);
  status(await api('/api/auth/me', student.cookie), 401);
  const signIn = (email, candidate, ip) => api('/api/auth/login', null, 'POST', { email, password: candidate }, ip);
  const wrong = await signIn(student.email, 'wrong');
  const unknown = await signIn(`absent-${suffix}@example.com`, 'wrong');
  status(wrong, 401);
  status(unknown, 401);
  assert.deepEqual(wrong.data, unknown.data);

  const registration = { name: 'Password Tester', email: `policy-${suffix}@example.com`, password: 'short' };
  for (const weak of ['short', 'password1234', 'a'.repeat(73)]) {
    status(await api('/api/auth/register', null, 'POST', { ...registration, password: weak }), 400);
  }
  const registered = await api('/api/auth/register', null, 'POST', { ...registration, password });
  status(registered, 200);
  userIds.push(registered.data.user.id);
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: registered.data.user.id } });
  assert.match(stored.password, /^\$2[aby]\$12\$/);
  assert.ok(await bcrypt.compare(password, stored.password));
  const second = await signIn(registration.email, password);
  status(second, 200);
  const change = (old, next) => api('/api/auth/password', registered.cookie, 'POST', { currentPassword: old, newPassword: next });
  status(await change('wrong', newPassword), 403);
  status(await change(password, 'password1234'), 400);
  status(await change(password, newPassword), 200);
  for (const cookie of [registered.cookie, second.cookie]) status(await api('/api/auth/me', cookie), 401);
  status(await signIn(registration.email, password), 401);
  const fresh = await signIn(registration.email, newPassword);
  status(fresh, 200);
  const digest = createHash('sha256').update(fresh.cookie.split('=')[1]).digest('hex');
  await prisma.authSession.update({ where: { digest }, data: { expiresAt: new Date(0) } });
  status(await api('/api/auth/me', fresh.cookie), 401);

  const ip = '2001:db8:1::' + randomBytes(2).toString('hex');
  for (let n = 0; n < 5; n++) status(await signIn(other.email.toUpperCase(), 'wrong', suiteIp + ':' + (n + 1)), 401);
  status(await signIn(other.email, password, ip), 429);
  for (let n = 0; n < 29; n++) status(await signIn(`missing-${suffix}-${n}@example.com`, 'wrong', ip), 401);
  status(await signIn(student.email, password, ip), 429);
  // Expire the blocked windows on the database clock and retry the same credentials.
  const blocked = await prisma.authAudit.findFirstOrThrow({ where: { event: 'login_blocked' }, orderBy: { id: 'desc' } });
  await prisma.loginBucket.update({ where: { key: blocked.source }, data: { expiresAt: new Date(0) } });
  status(await signIn(student.email, password, ip), 200);
  const audit = await prisma.authAudit.findMany({ where: { subject: { in: userIds } } });
  for (const event of ['register', 'login', 'password_changed', 'logout']) assert.ok(audit.some(a => a.flow === 'F07' && a.event === event));
  const failures = await prisma.authAudit.findMany({ where: { flow: 'F08' } });
  assert.ok(failures.some(a => a.event === 'login_blocked'));
  assert.ok(failures.every(a => /^[a-f0-9]{64}$/.test(a.subject) && /^[a-f0-9]{64}$/.test(a.source)));
  const auditText = JSON.stringify([...audit, ...failures]);
  const serverLog = process.env.LMS_TEST_SERVER_LOG ? await readFile(process.env.LMS_TEST_SERVER_LOG, 'utf8') : '';
  logCanaries.push(stored.password, digest, registered.cookie.split('=')[1], second.cookie.split('=')[1], fresh.cookie.split('=')[1]);
  for (const sensitive of logCanaries) assert.ok(!auditText.includes(sensitive) && !serverLog.includes(sensitive), 'Credential material appeared in audit or server logs');
  console.log(`PASS: ${checks} integration checks covering roles, cohorts, activities, grading, progress concurrency, quizzes, ownership, profile and logout.`);
} finally {
  await prisma.classroomItem.deleteMany({ where: { id: { in: itemIds } } });
  if (courseId) await prisma.course.delete({ where: { id: courseId } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect(); await pool.end();
}
