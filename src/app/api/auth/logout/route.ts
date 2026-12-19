import { cookies } from 'next/headers';
import { prisma } from '@/server/db/prisma';
import { COOKIE_NAME, clearedSessionResponse, tokenDigest } from '@/server/auth/session';
import { serverError } from '@/server/auth/authorization';
import { writeAuditEvent } from '@/server/audit/audit';

export async function POST() {
  try {
    const token = (await cookies()).get(COOKIE_NAME)?.value;
    if (token) {
      const session = await prisma.$transaction(async (tx) => {
        const deleted = await tx.authSession.delete({
          where: { digest: tokenDigest(token) },
          select: { userId: true },
        });
        await tx.authAudit.create({
          data: { flow: 'F07', event: 'logout', subject: deleted.userId },
        });
        return deleted;
      });
      await writeAuditEvent({
        actorId: session.userId,
        category: 'AUTHENTICATION',
        action: 'LOGOUT',
        outcome: 'SUCCESS',
        resourceType: 'USER',
        resourceId: session.userId,
      });
    }
    return clearedSessionResponse();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
      return clearedSessionResponse();
    }
    return serverError(error);
  }
}
