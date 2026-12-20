import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  handleAdminRouteError,
  handleAdminDeleteRequest,
  buildQuizQuestionsData,
} from '@/server/admin/route-helpers';
import { validateRequest } from "@/server/validation/request";

import {
  createQuizSchema,
  updateQuizSchema,
} from "@/server/validation/schemas";

export async function GET() {
  try {
    await requireAdminActor();

    const quizzes = await prisma.quiz.findMany({
      include: {
        course: true,
        questions: true,
      },
      orderBy: { id: 'desc' },
    });

    return NextResponse.json(quizzes);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Fetch admin quizzes error',
      'Failed to fetch quizzes'
    );
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireAdminActor();

    const validation = await validateRequest(
      request,
      createQuizSchema,
    );

    if (!validation.success) {
      return validation.response;
    }

    const {
      courseId,
      title,
      description,
      grade,
      medium,
      durationMinutes,
      passingScore,
      questions,
    } = validation.data;

    const quiz = await prisma.quiz.create({
      data: {
        courseId,
        title,
        description,
        grade,
        medium,
        durationMinutes,
        passingScore,
        questions: {
          create: buildQuizQuestionsData(questions),
        },
      },
      include: {
        questions: true,
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      "CREATE_QUIZ",
      "QUIZ",
      quiz.id,
      {
        title: quiz.title,
        grade: quiz.grade,
        medium: quiz.medium,
      },
    );

    return NextResponse.json(quiz);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Create quiz API error",
      "Failed to create quiz",
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAdminActor();

    const validation = await validateRequest(
      request,
      updateQuizSchema,
    );

    if (!validation.success) {
      return validation.response;
    }

    const {
      id,
      courseId,
      title,
      description,
      grade,
      medium,
      durationMinutes,
      passingScore,
      questions,
    } = validation.data;

    const updated = await prisma.$transaction(
      async (tx) => {
        await tx.question.deleteMany({
          where: { quizId: id },
        });

        return tx.quiz.update({
          where: { id },
          data: {
            courseId,
            title,
            description,
            grade,
            medium,
            durationMinutes,
            passingScore,
            questions: {
              create:
                buildQuizQuestionsData(questions),
            },
          },
          include: {
            questions: true,
          },
        });
      },
    );

    await writeAdminAuditEvent(
      actor.id,
      "UPDATE_QUIZ",
      "QUIZ",
      updated.id,
      {
        grade: updated.grade,
        medium: updated.medium,
        title: updated.title,
      },
    );

    return NextResponse.json(updated);
  } catch (error) {
    return handleAdminRouteError(
      error,
      "Update quiz API error",
      "Failed to update quiz",
    );
  }
}

export async function DELETE(request: Request) {
  return handleAdminDeleteRequest(request, {
    missingIdMessage: 'Quiz ID is required',
    auditAction: 'DELETE_QUIZ',
    resourceType: 'QUIZ',
    deleteRecord: (id) => prisma.quiz.delete({ where: { id } }),
    logMessage: 'Delete quiz error',
    responseMessage: 'Failed to delete quiz',
  });
}
