import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/server/db/prisma';
import { publicUserSelect, serverError } from '@/server/auth/authorization';
import { passwordError } from '@/server/auth/password.mjs';
import { issueSession, sessionResponse } from '@/server/auth/session';

export async function POST(request: Request) {
  try {
    const { name, email, password, grade = 10, medium = 'ENGLISH' } = await request.json();
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof name !== 'string' || !name.trim() || name.length > 100) {
      return NextResponse.json({ error: 'Enter a valid name and email address.' }, { status: 400 });
    }
    const error = passwordError(password);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const hashed = await bcrypt.hash(password, 12);
    const { user, session } = await prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: {
        name: name.trim(), email: email.trim().toLowerCase(), password: hashed,
        grade: parseInt(String(grade), 10), medium: medium === 'SINHALA' ? 'SINHALA' : 'ENGLISH',
        role: 'STUDENT', points: 100, streakDays: 1,
      }, select: publicUserSelect });
      return { user, session: await issueSession(tx, user.id, false, 'register') };
    });
    return sessionResponse(user, session);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return NextResponse.json({ error: 'Unable to create account with these details.' }, { status: 400 });
    }
    return serverError(error);
  }
}
