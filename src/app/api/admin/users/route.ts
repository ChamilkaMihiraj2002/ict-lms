import { personalAdminIdentity } from '@/server/auth/mfa.mjs';
import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  handleAdminRouteError,
} from '@/server/admin/route-helpers';

export async function GET() {
  try {
    await requireAdminActor();

    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        grade: true,
        medium: true,
        points: true,
        streakDays: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(users);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Fetch admin users error',
      'Failed to fetch users'
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireAdminActor();
    const { userId, grade, medium, role } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      );
    }

    if (
      (grade !== undefined &&
        (!Number.isInteger(grade) || grade < 6 || grade > 13)) ||
      (medium !== undefined &&
        !['ENGLISH', 'SINHALA'].includes(medium)) ||
      (role !== undefined &&
        !['ADMIN', 'STUDENT'].includes(role))
    ) {
      return NextResponse.json(
        { error: 'Choose a valid grade, medium and role.' },
        { status: 400 }
      );
    }

    if (role === 'ADMIN') {
      const enrolled = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          email: true,
          totpSecret: true,
        },
      });

      if (
        !enrolled?.totpSecret ||
        !personalAdminIdentity(enrolled.name, enrolled.email)
      ) {
        return NextResponse.json(
          {
            error:
              'Enroll this personal account with the administrator provisioning command first.',
          },
          { status: 400 }
        );
      }
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(grade !== undefined && {
          grade: Number.parseInt(String(grade), 10),
        }),
        ...(medium !== undefined && { medium }),
        ...(role !== undefined && {
          role,
          sessions: { deleteMany: {} },
        }),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        grade: true,
        medium: true,
        points: true,
        streakDays: true,
      },
    });

    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'UPDATE_USER',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: updated.id,
      details: { grade, medium, role },
    });

    return NextResponse.json(updated);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Update user error',
      'Failed to update user'
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireAdminActor();

    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('id');

    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      );
    }

    await prisma.user.delete({
      where: { id: userId },
    });

    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'DELETE_USER',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: userId,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Delete user error',
      'Failed to delete user'
    );
  }
}
