import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/prisma';

export const COOKIE_NAME = 'ict_lms_token';
const lifetime = 7 * 86400;
const flags = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;
export const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');

export async function issueSession(tx: Prisma.TransactionClient, userId: string, adminMfa: boolean, event: 'register' | 'login') {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + lifetime * 1000);
  await tx.authSession.create({ data: { digest: tokenDigest(token), userId, adminMfa, expiresAt: expires } });
  await tx.authAudit.create({ data: { flow: 'F07', event, subject: userId } });
  return { token, expires };
}

export function sessionResponse(user: object, session: { token: string, expires: Date }) {
  const response = NextResponse.json({ success: true, user });
  response.cookies.set(COOKIE_NAME, session.token, { ...flags, expires: session.expires, maxAge: lifetime });
  return response;
}

export function clearedSessionResponse() {
  const response = NextResponse.json({ success: true });
  response.cookies.set(COOKIE_NAME, '', { ...flags, expires: new Date(0), maxAge: 0 });
  return response;
}

export async function verifySession(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const session = await prisma.authSession.findUnique({
    where: { digest: tokenDigest(token) },
    select: { userId: true, expiresAt: true, adminMfa: true, user: { select: { role: true } } },
  });
  if (!session || session.expiresAt <= new Date() || (session.user.role === 'ADMIN' && !session.adminMfa)) return null;
  return { userId: session.userId, role: session.user.role, adminMfa: session.adminMfa };
}

export async function getAuthSession() {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  return token ? verifySession(token) : null;
}
