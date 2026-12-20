import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  parseAdminInteger,
  handleAdminRouteError,
  buildSubLessonsData,
} from '@/server/admin/route-helpers';

export async function POST(request: Request) {
  try {
    const actor = await requireAdminActor();

    const {
      moduleId,
      title,
      order = 1,
      durationMinutes = 15,
      sections,
      subLessons,
    } = await request.json();

    if (!moduleId || !title) {
      return NextResponse.json(
        { error: 'moduleId and title are required' },
        { status: 400 }
      );
    }

    const lesson = await prisma.lesson.create({
      data: {
        moduleId,
        title,
        order: parseAdminInteger(order),
        durationMinutes: parseAdminInteger(durationMinutes),
        sections: sections || [],
        ...(subLessons
          ? {
              subLessons: {
                create: buildSubLessonsData(subLessons),
              },
            }
          : {}),
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      'CREATE_LESSON',
      'LESSON',
      lesson.id,
      {
        moduleId,
        title,
        publication: 'CREATED',
      }
    );

    return NextResponse.json(lesson);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Create lesson error',
      'Failed to create lesson'
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAdminActor();

    const {
      id,
      title,
      order,
      durationMinutes,
      sections,
      subLessons,
    } = await request.json();

    if (!id || !title) {
      return NextResponse.json(
        { error: 'Lesson ID and title are required' },
        { status: 400 }
      );
    }

    if (subLessons !== undefined) {
      // Delete existing sub-lessons to cleanly replace them
      await prisma.subLesson.deleteMany({
        where: { lessonId: id },
      });
    }

    const updated = await prisma.lesson.update({
      where: { id },
      data: {
        title,
        ...(order !== undefined
          ? { order: parseAdminInteger(order) }
          : {}),
        ...(durationMinutes !== undefined
          ? { durationMinutes: parseAdminInteger(durationMinutes) }
          : {}),
        ...(sections !== undefined ? { sections } : {}),
        ...(subLessons !== undefined
          ? {
              subLessons: {
                create: buildSubLessonsData(subLessons),
              },
            }
          : {}),
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      'UPDATE_LESSON',
      'LESSON',
      updated.id,
      {
        title: updated.title,
        publication: 'UPDATED',
      }
    );

    return NextResponse.json(updated);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Update lesson error',
      'Failed to update lesson'
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireAdminActor();

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { error: 'Lesson ID is required' },
        { status: 400 }
      );
    }

    await prisma.lesson.delete({
      where: { id },
    });

    await writeAdminAuditEvent(
      actor.id,
      'DELETE_LESSON',
      'LESSON',
      id
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Delete lesson error',
      'Failed to delete lesson'
    );
  }
}
