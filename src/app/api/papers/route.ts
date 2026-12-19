import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { requireUser, serverError } from '@/server/auth/authorization';

export async function GET() {
  try {
    const user = await requireUser();

    const papers = await prisma.paper.findMany({
      where: user.role === 'ADMIN'
        ? {}
        : {
          grade: user.grade,
          medium: user.medium,
        },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(papers);
  } catch (error) {
    return serverError(error);
  }
}
