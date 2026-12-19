import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
<<<<<<< HEAD
import { createJWT, COOKIE_NAME } from '@/server/auth/session';
import { writeAuditEvent } from '@/server/audit/audit';
=======
import { prisma } from '@/server/db/prisma';
import { issueSession, sessionResponse } from '@/server/auth/session';
import { publicUserSelect, serverError } from '@/server/auth/authorization';
import { loginKeys, reserveLogin } from '@/server/auth/throttle';
import { matchingStep } from '@/server/auth/mfa.mjs';

const dummyHash = bcrypt.hashSync('unused dummy comparison', 12);
>>>>>>> 40b83e3a1f823b61b4cc6c8fa99c300516d5e59e

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const keys = loginKeys(request, email.toLowerCase());
    const reservation = await reserveLogin(keys);
    async function denied(blocked = false) {
      await prisma.authAudit.create({ data: { flow: 'F08', event: blocked ? 'login_blocked' : 'login_failed', subject: keys.account, source: keys.ip } });
      return NextResponse.json({ error: 'Unable to sign in with those credentials.' }, { status: blocked ? 429 : 401 });
    }
    if (!reservation) return await denied(true);
    const matches = email && email.length <= 254 ? await prisma.user.findMany({
      where: { email: { in: [email, email.toLowerCase()] } },
      select: { ...publicUserSelect, password: true, totpSecret: true },
    }) : [];
    // Prefer the exact address for legacy accounts that differ only by case.
    const user = matches.find(candidate => candidate.email === email) ?? matches[0];
    const password = typeof body?.password === 'string' ? body.password : '';
    const valid = await bcrypt.compare(password, user?.password ?? dummyHash);
    if (!valid || !user || (body.portal !== undefined && body.portal !== user.role)) return await denied();
    const { password: stored, totpSecret, ...profile } = user;
    const admin = user.role === 'ADMIN';
    const step = admin ? matchingStep(totpSecret, body.totp) : null;
    if (admin && step === null) return await denied();

    const session = await prisma.$transaction(async tx => {
      // Lock the credential row and recheck the snapshot before issuing a session.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${user.id} AND email = ${user.email} AND password = ${stored}
        AND role::text = ${user.role} FOR UPDATE`;
      if (!locked.length) return null;
      if (admin && step !== null) {
        const consumed = await tx.user.updateMany({ where: { id: user.id, totpSecret, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] }, data: { lastTotpStep: step } });
        if (!consumed.count) return null;
      }
      for (const dimension of ['ip', 'account'] as const) {
        await tx.loginBucket.updateMany({ where: { key: keys[dimension], expiresAt: reservation[dimension] }, data: { attempts: { decrement: 1 } } });
      }
      return issueSession(tx, user.id, admin, 'login');
    });
<<<<<<< HEAD

    if (!user) {
      await writeAuditEvent({
        category: 'AUTHENTICATION',
        action: 'LOGIN',
        outcome: 'FAILURE',
        details: { reason: 'INVALID_CREDENTIALS' },
      });
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      await writeAuditEvent({
        actorId: user.id,
        category: 'AUTHENTICATION',
        action: 'LOGIN',
        outcome: 'FAILURE',
        details: { reason: 'INVALID_CREDENTIALS' },
      });
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const { password: _, ...userWithoutPassword } = user;
    const token = await createJWT({
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      grade: user.grade,
    });

    const response = NextResponse.json({ user: userWithoutPassword, success: true });
    response.cookies.set(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60, // 7 days
    });

    await writeAuditEvent({
      actorId: user.id,
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: user.id,
    });

    return response;
  } catch (error) {
    console.error('Login API error:', error);
    return NextResponse.json({ error: 'Internal server error during login' }, { status: 500 });
  }
=======
    return session ? sessionResponse(profile, session) : await denied();
  } catch (error) { return serverError(error); }
>>>>>>> 40b83e3a1f823b61b4cc6c8fa99c300516d5e59e
}
