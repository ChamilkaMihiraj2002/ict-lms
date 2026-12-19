<<<<<<< HEAD
import { NextResponse } from 'next/server';
import { COOKIE_NAME, getAuthSession } from '@/server/auth/session';
import { writeAuditEvent } from '@/server/audit/audit';

export async function POST() {
  const session = await getAuthSession();
  const response = NextResponse.json({ success: true, message: 'Logged out successfully' });
  response.cookies.set(COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  if (session) {
    await writeAuditEvent({
      actorId: session.userId,
      category: 'AUTHENTICATION',
      action: 'LOGOUT',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: session.userId,
    });
  }
  return response;
=======
import { cookies } from 'next/headers';
import { prisma } from '@/server/db/prisma';
import { COOKIE_NAME, clearedSessionResponse, tokenDigest } from '@/server/auth/session';
import { serverError } from '@/server/auth/authorization';

export async function POST() {
  try {
    const token = (await cookies()).get(COOKIE_NAME)?.value;
    if (token) await prisma.$transaction(async tx => {
      const session = await tx.authSession.delete({ where: { digest: tokenDigest(token) }, select: { userId: true } });
      await tx.authAudit.create({ data: { flow: 'F07', event: 'logout', subject: session.userId } });
    });
    return clearedSessionResponse();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return clearedSessionResponse();
    return serverError(error);
  }
>>>>>>> 40b83e3a1f823b61b4cc6c8fa99c300516d5e59e
}
