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
const userIds = [], itemIds = [], paperIds = [];
let courseId;
let checks = 0;
async function api(path, cookie, method = 'GET', body, ip = suiteIp) {
  const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(ip ? { 'x-real-ip': ip } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  return { status: response.status, data, setCookie: response.headers.get('set-cookie'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
function status(result, expected) { assert.equal(result.status, expected, JSON.stringify(result.data)); checks++; }
async function account(role, grade = 10, medium = 'ENGLISH', label = 'primary') {
  const email = `test-${role}-${grade}-${medium}-${label}-${suffix}@example.com`;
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

  // R2 - T2.1 and T2.2: Trusted cohort and paper isolation.

  const peer = await account('STUDENT', 10, 'ENGLISH', 'peer');

  const paperFixtures = [
    { grade: 10, medium: 'ENGLISH' },
    { grade: 11, medium: 'ENGLISH' },
    { grade: 10, medium: 'SINHALA' },
  ];

  for (const fixture of paperFixtures) {
    const paper = await prisma.paper.create({
      data: {
        title: `R2 test paper ${fixture.grade}-${fixture.medium}-${suffix}`,
        grade: fixture.grade,
        medium: fixture.medium,
        driveUrl: 'https://example.com/test-paper',
      },
    });

    paperIds.push(paper.id);
  }

  status(await api('/api/papers'), 401);

  // Client-supplied filters must not override the trusted cohort.
  for (const path of [
    '/api/papers',
    '/api/papers?grade=11',
    '/api/papers?medium=SINHALA',
    '/api/papers?grade=11&medium=SINHALA',
  ]) {
    const response = await api(path, student.cookie);
    status(response, 200);

    assert.ok(Array.isArray(response.data));

    assert.ok(response.data.every(
      paper => paper.grade === student.grade &&
        paper.medium === student.medium
    ));

    assert.ok(response.data.some(
      paper => paper.id === paperIds[0]
    ));

    assert.ok(!response.data.some(
      paper => paper.id === paperIds[1] ||
        paper.id === paperIds[2]
    ));

    checks++;
  }

  // Verify that other cohorts receive their own papers.
  for (const [user, expectedPaperId] of [
    [other, paperIds[1]],
    [sinhala, paperIds[2]],
  ]) {
    const response = await api('/api/papers', user.cookie);
    status(response, 200);

    assert.ok(response.data.every(
      paper => paper.grade === user.grade &&
        paper.medium === user.medium
    ));

    assert.ok(response.data.some(
      paper => paper.id === expectedPaperId
    ));

    checks++;
  }

  // Administrators can access papers across all cohorts.
  const adminPapers = await api('/api/papers', admin.cookie);
  status(adminPapers, 200);

  assert.ok(paperIds.every(
    id => adminPapers.data.some(paper => paper.id === id)
  ));

  checks++;
  console.log('PASS: R2 T2.1/T2.2 paper cohort isolation');



  // R2 - T2.3: Administrator-only API authorization.

  const adminOperations = [
    { resource: 'users', methods: ['GET', 'PATCH', 'DELETE'] },
    { resource: 'courses', methods: ['GET', 'POST', 'PUT', 'DELETE'] },
    { resource: 'lessons', methods: ['POST', 'PUT', 'DELETE'] },
    { resource: 'papers', methods: ['GET', 'POST', 'PUT', 'DELETE'] },
    { resource: 'quizzes', methods: ['GET', 'POST', 'PUT', 'DELETE'] },
  ];

  for (const { resource, methods } of adminOperations) {
    for (const method of methods) {
      const path = `/api/admin/${resource}`;
      const body = ['POST', 'PUT', 'PATCH'].includes(method)
        ? {}
        : undefined;

      status(await api(path, student.cookie, method, body), 403);
      status(await api(path, null, method, body), 401);
    }
  }

  console.log('PASS: R2 T2.3 administrator endpoint restrictions');

  for (const resource of ['users', 'courses', 'papers', 'quizzes']) {
    status(await api(`/api/admin/${resource}`, admin.cookie), 200);
  }

  const adminUsers = await api('/api/admin/users', admin.cookie);
  status(adminUsers, 200);

  assert.ok(adminUsers.data.every(user =>
    !('password' in user) &&
    !('totpSecret' in user)
  ));

  checks++;

  console.log('PASS: R2 T2.3 authorized administrator access');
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

  // R2 - T2.2: Submission ownership and same-cohort privacy.

  const peerSubmission = await api(
    '/api/classroom/submissions',
    peer.cookie,
    'POST',
    {
      itemId,
      content: 'R2 submission ownership test',
      userId: student.id,
    }
  );

  status(peerSubmission, 201);

  // The supplied userId must be ignored.
  assert.equal(peerSubmission.data.userId, peer.id);

  const storedSubmission = await prisma.submission.findUniqueOrThrow({
    where: { id: peerSubmission.data.id },
  });

  assert.equal(storedSubmission.userId, peer.id);
  checks++;

  // The original student must not see the peer's submission.
  const studentClassroom = await api('/api/classroom', student.cookie);
  status(studentClassroom, 200);

  const studentActivity = studentClassroom.data.items.find(
    item => item.id === itemId
  );

  assert.ok(studentActivity);
  assert.equal(studentActivity.submissions.length, 1);
  assert.equal(studentActivity.submissions[0].userId, student.id);
  checks++;

  // The peer must not see the original student's submission.
  const peerClassroom = await api('/api/classroom', peer.cookie);
  status(peerClassroom, 200);

  const peerActivity = peerClassroom.data.items.find(
    item => item.id === itemId
  );

  assert.ok(peerActivity);
  assert.equal(peerActivity.submissions.length, 1);
  assert.equal(peerActivity.submissions[0].userId, peer.id);
  checks++;

  // Administrators can review both submissions.
  const adminClassroom = await api('/api/classroom', admin.cookie);
  status(adminClassroom, 200);

  const adminActivity = adminClassroom.data.items.find(
    item => item.id === itemId
  );

  assert.ok(adminActivity);
  assert.equal(adminActivity.submissions.length, 2);
  checks++;

  console.log('PASS: R2 T2.2 submission ownership and privacy');

  status(await api('/api/classroom', admin.cookie, 'PUT', { ...activity, id: itemId, title: 'Updated instructions' }), 200);
  status(await api('/api/classroom', admin.cookie, 'PUT', { ...activity, id: itemId, grade: 11 }), 400);
  const course = await prisma.course.create({ data: { title: 'Test course', grade: 10, medium: 'ENGLISH', category: 'Programming', description: 'Integration test', modules: { create: { title: 'Module', description: 'Test', lessons: { create: { title: 'Test lesson', sections: [] } } } }, quizzes: { create: { title: 'Test quiz', description: 'Test', grade: 10, medium: 'ENGLISH', questions: { create: { text: 'HTML means?', options: [{ id: 0, text: 'Hypertext Markup Language' }, { id: 1, text: 'Other' }], correctAnswers: [0], explanation: 'Markup language' } } } } }, include: { modules: { include: { lessons: true } }, quizzes: { include: { questions: true } } } });
  courseId = course.id;
  const lessonId = course.modules[0].lessons[0].id, quiz = course.quizzes[0];

  // R2 - T2.2: Course and lesson resource isolation.

  const ownCourses = await api('/api/courses', student.cookie);
  status(ownCourses, 200);

  assert.ok(ownCourses.data.some(c => c.id === course.id));

  assert.ok(ownCourses.data.every(
    c => c.grade === student.grade &&
      c.medium === student.medium
  ));
  checks++;

  // Users from another grade or medium must not see this course.
  for (const user of [other, sinhala]) {
    const response = await api('/api/courses', user.cookie);
    status(response, 200);

    assert.ok(!response.data.some(c => c.id === course.id));

    assert.ok(response.data.every(
      c => c.grade === user.grade &&
        c.medium === user.medium
    ));
    checks++;
  }

  // Same grade but different medium must not access the lesson.
  status(
    await api('/api/progress', sinhala.cookie, 'POST', { lessonId }),
    404
  );

  console.log('PASS: R2 T2.2 course and lesson isolation');

  status(await api('/api/progress', other.cookie, 'POST', { lessonId }), 404);
  const completed = await Promise.all(Array.from({ length: 5 }, () => api('/api/progress', student.cookie, 'POST', { lessonId })));
  completed.forEach(r => status(r, 200));
  const me = (await api('/api/auth/me', student.cookie)).data.user;
  assert.equal(me.points, student.points + 25); assert.equal(me.completedLessonIds.filter(id => id === lessonId).length, 1); checks++;
  const publicQuiz = await api(`/api/quizzes?id=${quiz.id}`, student.cookie); status(publicQuiz, 200);
  assert.ok(!('correctAnswers' in publicQuiz.data.questions[0])); assert.ok(!('explanation' in publicQuiz.data.questions[0])); checks++;
  status(await api(`/api/quizzes?id=${quiz.id}`, other.cookie), 404);

  // R2 - T2.2: Quiz access and submission isolation.

  status(
    await api(`/api/quizzes?id=${quiz.id}`, sinhala.cookie),
    404
  );

  const crossCohortQuizBody = {
    quizId: quiz.id,
    answers: { [quiz.questions[0].id]: [0] },
    timeSpentSeconds: 30,
  };

  for (const user of [other, sinhala]) {
    status(
      await api('/api/submit', user.cookie, 'POST', crossCohortQuizBody),
      404
    );

    const unauthorizedResults = await prisma.quizResult.count({
      where: {
        quizId: quiz.id,
        userId: user.id,
      },
    });

    assert.equal(unauthorizedResults, 0);
    checks++;
  }

  console.log('PASS: R2 T2.2 quiz access and submission isolation');

  status(await api('/api/submit', student.cookie, 'POST', { quizId: quiz.id, answers: { [quiz.questions[0].id]: [99] } }), 400);
  const quizResult = await api('/api/submit', student.cookie, 'POST', { quizId: quiz.id, studentName: 'Forged name', answers: { [quiz.questions[0].id]: [0] }, timeSpentSeconds: 30 }); status(quizResult, 201);
  assert.equal(quizResult.data.scorePercentage, 100); assert.equal(quizResult.data.studentName, student.name); checks++;
  status(await api(`/api/results?id=${quizResult.data.id}`, student.cookie), 200);
  status(await api(`/api/results?id=${quizResult.data.id}`, other.cookie), 404);

  // R2 - T2.2: Private results must remain private
  // even between students belonging to the same cohort.

  status(
    await api(`/api/results?id=${quizResult.data.id}`, peer.cookie),
    404
  );

  const peerResults = await api('/api/results', peer.cookie);
  status(peerResults, 200);

  assert.ok(!peerResults.data.some(
    result => result.id === quizResult.data.id
  ));

  checks++;

  console.log('PASS: R2 T2.2 quiz result ownership');

  const profile = await api('/api/auth/me', student.cookie, 'PATCH', { name: 'Updated Student', email: student.email, role: 'ADMIN', grade: 13 }); status(profile, 200);
  assert.equal(profile.data.user.role, 'STUDENT'); assert.equal(profile.data.user.grade, 10); checks++;

  // R2 - T2.4: Verify current database privileges
  // even when an existing session has not been deleted.

  await prisma.user.update({
    where: { id: admin.id },
    data: { role: 'STUDENT' },
  });

  for (const { resource, methods } of adminOperations) {
    for (const method of methods) {
      const path = `/api/admin/${resource}`;

      const body = ['POST', 'PUT', 'PATCH'].includes(method)
        ? {}
        : undefined;

      status(await api(path, admin.cookie, method, body), 403);
    }
  }

  status(
    await api('/api/classroom', admin.cookie, 'POST', activity),
    403
  );

  // Restore the test administrator for the remaining tests.
  await prisma.user.update({
    where: { id: admin.id },
    data: { role: 'ADMIN' },
  });

  status(await api('/api/admin/users', admin.cookie), 200);

  console.log('PASS: R2 T2.4 current database privilege enforcement');

  status(await api(`/api/classroom?id=${itemId}`, admin.cookie, 'DELETE'), 200);
  assert.equal(await prisma.submission.count({ where: { itemId } }), 0); checks++;

  // R2 - T2.4: Verify role changes through the real admin API.

  // A student without MFA enrollment must not become an admin.
  status(
    await api('/api/admin/users', admin.cookie, 'PATCH', {
      userId: peer.id,
      role: 'ADMIN',
    }),
    400
  );

  const unchangedPeer = await prisma.user.findUniqueOrThrow({
    where: { id: peer.id },
  });

  assert.equal(unchangedPeer.role, 'STUDENT');
  checks++;

  // Create a second test session to simulate another signed-in device.
  const secondAdminToken = randomBytes(32).toString('hex');

  const secondAdminDigest = createHash('sha256')
    .update(secondAdminToken)
    .digest('hex');

  await prisma.authSession.create({
    data: {
      digest: secondAdminDigest,
      userId: admin.id,
      adminMfa: true,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });

  const secondAdminCookie =
    `ict_lms_token=${secondAdminToken}`;

  logCanaries.push(secondAdminToken);

  // Verify both sessions are valid before the role changes.
  status(await api('/api/admin/users', admin.cookie), 200);
  status(await api('/api/admin/users', secondAdminCookie), 200);

  // Demote the temporary test administrator using the actual API.
  const demotion = await api(
    '/api/admin/users',
    admin.cookie,
    'PATCH',
    {
      userId: admin.id,
      role: 'STUDENT',
    }
  );

  status(demotion, 200);
  assert.equal(demotion.data.role, 'STUDENT');
  checks++;

  // All previously issued sessions must be revoked.
  const remainingSessions = await prisma.authSession.count({
    where: { userId: admin.id },
  });

  assert.equal(remainingSessions, 0);
  checks++;

  // Neither previously valid cookie may access protected endpoints.
  for (const cookie of [admin.cookie, secondAdminCookie]) {
    status(await api('/api/auth/me', cookie), 401);
    status(await api('/api/admin/users', cookie), 401);

    status(
      await api('/api/classroom', cookie, 'POST', activity),
      401
    );
  }

  console.log('PASS: R2 T2.4 role change and all-session revocation');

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
  await prisma.paper.deleteMany({
    where: { id: { in: paperIds } }
  });

  await prisma.classroomItem.deleteMany({
    where: { id: { in: itemIds } }
  });

  if (courseId) {
    await prisma.course.delete({
      where: { id: courseId }
    });
  }

  await prisma.user.deleteMany({
    where: { id: { in: userIds } }
  });

  await prisma.$disconnect();
  await pool.end();
}