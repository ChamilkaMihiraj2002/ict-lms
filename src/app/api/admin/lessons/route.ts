import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  handleAdminRouteError,
  handleAdminDeleteRequest,
  buildSubLessonsData,
} from '@/server/admin/route-helpers';
import { validateRequest } from "@/server/validation/request";

import {
  createLessonSchema,
  updateLessonSchema,
} from "@/server/validation/schemas";


export async function POST(request: Request) {
  try {
    const actor = await requireAdminActor();

    const validation = await validateRequest(
      request,
      createLessonSchema,
    );

    if (!validation.success) {
      return validation.response;
    }

    const {
      moduleId,
      title,
      order,
      durationMinutes,
      sections,
      subLessons,
    } = validation.data;

    const lesson = await prisma.lesson.create({
      data: {
        moduleId,
        title,
        order,
        durationMinutes,
        sections,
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
      "CREATE_LESSON",
      "LESSON",
      lesson.id,
      {
        moduleId,
        title,
        publication: "CREATED",
      },
    );

    return NextResponse.json(lesson);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Create lesson error",
      "Failed to create lesson",
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAdminActor();

    const validation = await validateRequest(
      request,
      updateLessonSchema,
    );

    if (!validation.success) {
      return validation.response;
    }

    const {
      id,
      title,
      order,
      durationMinutes,
      sections,
      subLessons,
    } = validation.data;

    const updated = await prisma.$transaction(
      async (tx) => {
        if (subLessons !== undefined) {
          await tx.subLesson.deleteMany({
            where: { lessonId: id },
          });
        }

        return tx.lesson.update({
          where: { id },
          data: {
            title,

            ...(order !== undefined
              ? { order }
              : {}),

            ...(durationMinutes !== undefined
              ? { durationMinutes }
              : {}),

            ...(sections !== undefined
              ? { sections }
              : {}),

            ...(subLessons !== undefined
              ? {
                  subLessons: {
                    create:
                      buildSubLessonsData(subLessons),
                  },
                }
              : {}),
          },
        });
      },
    );

    await writeAdminAuditEvent(
      actor.id,
      "UPDATE_LESSON",
      "LESSON",
      updated.id,
      {
        title: updated.title,
        publication: "UPDATED",
      },
    );

    return NextResponse.json(updated);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Update lesson error",
      "Failed to update lesson",
    );
  }
}

export async function DELETE(request: Request) {
  return handleAdminDeleteRequest(request, {
    missingIdMessage: 'Lesson ID is required',
    auditAction: 'DELETE_LESSON',
    resourceType: 'LESSON',
    deleteRecord: (id) => prisma.lesson.delete({ where: { id } }),
    logMessage: 'Delete lesson error',
    responseMessage: 'Failed to delete lesson',
  });
}
