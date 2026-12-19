import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/server/db/prisma';
import { issueSession, sessionResponse } from '@/server/auth/session';
import { publicUserSelect, serverError } from '@/server/auth/authorization';
import { loginKeys, reserveLogin } from '@/server/auth/throttle';
import { matchingStep } from '@/server/auth/mfa.mjs';
import { writeAuditEvent } from '@/server/audit/audit';

const dummyHash = bcrypt.hashSync('unused dummy comparison', 12);

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const keys = loginKeys(request, email.toLowerCase());
    const reservation = await reserveLogin(keys);

    async function denied(blocked = false, actorId?: string) {
      await prisma.authAudit.create({
        data: {
          flow: 'F08',
          event: blocked ? 'login_blocked' : 'login_failed',
          subject: keys.account,
          source: keys.ip,
        },
      });
      await writeAuditEvent({
        actorId,
        category: 'AUTHENTICATION',
        action: 'LOGIN',
        outcome: 'FAILURE',
        resourceType: 'USER',
        resourceId: actorId,
        details: { reason: blocked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS' },
      });
      return NextResponse.json(
        { error: 'Unable to sign in with those credentials.' },
        { status: blocked ? 429 : 401 },
      );
    }

    if (!reservation) return await denied(true);

    const matches = email && email.length <= 254
      ? await prisma.user.findMany({
          where: { email: { in: [email, email.toLowerCase()] } },
          select: { ...publicUserSelect, password: true, totpSecret: true },
        })
      : [];
    const user = matches.find((candidate) => candidate.email === email) ?? matches[0];
    const password = typeof body?.password === 'string' ? body.password : '';
    const valid = await bcrypt.compare(password, user?.password ?? dummyHash);

    if (!valid || !user || (body?.portal !== undefined && body.portal !== user.role)) {
      return await denied(false, user?.id);
    }

    const { password: stored, totpSecret, ...profile } = user;
    const admin = user.role === 'ADMIN';
    const step = admin ? matchingStep(totpSecret, body?.totp) : null;
    if (admin && step === null) return await denied(false, user.id);

    const session = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "User"
        WHERE id = ${user.id}
          AND email = ${user.email}
          AND password = ${stored}
          AND role::text = ${user.role}
        FOR UPDATE
      `;
      if (!locked.length) return null;

      if (admin && step !== null) {
        const consumed = await tx.user.updateMany({
          where: {
            id: user.id,
            totpSecret,
            OR: [
              { lastTotpStep: null },
              { lastTotpStep: { lt: step } },
            ],
          },
          data: { lastTotpStep: step },
        });
        if (!consumed.count) return null;
      }

      for (const dimension of ['ip', 'account'] as const) {
        await tx.loginBucket.updateMany({
          where: { key: keys[dimension], expiresAt: reservation[dimension] },
          data: { attempts: { decrement: 1 } },
        });
      }
      return issueSession(tx, user.id, admin, 'login');
    });

    if (!session) return await denied(false, user.id);

    await writeAuditEvent({
      actorId: user.id,
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: user.id,
    });
    return sessionResponse(profile, session);
  } catch (error) {
    return serverError(error);
  }
}
