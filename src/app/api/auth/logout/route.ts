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
}
