import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/server/db/prisma';
import { ApiError, requireUser, serverError } from '@/server/auth/authorization';
import { passwordError } from '@/server/auth/password.mjs';
import { clearedSessionResponse } from '@/server/auth/session';

export async function POST(request: Request) {
  try {
    const { id } = await requireUser();
    const { currentPassword, newPassword } = await request.json();
    const error = passwordError(newPassword);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const user = await prisma.user.findUniqueOrThrow({ where: { id }, select: { password: true } });
    if (typeof currentPassword !== 'string' || !await bcrypt.compare(currentPassword, user.password)) {
      throw new ApiError('Current password is incorrect.', 403);
    }
    const password = await bcrypt.hash(newPassword, 12);
    await prisma.$transaction(async tx => {
      const changed = await tx.user.updateMany({ where: { id, password: user.password }, data: { password } });
      if (!changed.count) throw new ApiError('Please sign in again.', 401);
      await tx.authSession.deleteMany({ where: { userId: id } });
      await tx.authAudit.create({ data: { flow: 'F07', event: 'password_changed', subject: id } });
    });
    return clearedSessionResponse();
  } catch (error) { return serverError(error); }
}
