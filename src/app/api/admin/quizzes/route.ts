import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  parseAdminInteger,
  normalizeAdminMedium,
  handleAdminRouteError,
  buildQuizQuestionsData,
} from '@/server/admin/route-helpers';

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
    const body = await request.json();

    const {
      courseId,
      title,
      description,
      grade,
      medium = 'ENGLISH',
      durationMinutes = 10,
      passingScore = 70,
      questions = [],
    } = body;

    if (!courseId || !title || !description || questions.length === 0) {
      return NextResponse.json(
        { error: 'Course, quiz title, description, and at least 1 question are required.' },
        { status: 400 }
      );
    }

    const quiz = await prisma.quiz.create({
      data: {
        courseId,
        title,
        description,
        grade: parseAdminInteger(grade),
        medium: normalizeAdminMedium(medium),
        durationMinutes: parseAdminInteger(durationMinutes),
        passingScore: parseAdminInteger(passingScore),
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
      'CREATE_QUIZ',
      'QUIZ',
      quiz.id,
      {
        title: quiz.title,
        grade: quiz.grade,
        medium: quiz.medium,
      }
    );

    return NextResponse.json(quiz);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Create quiz API error',
      'Failed to create quiz'
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAdminActor();
    const body = await request.json();

    const {
      id,
      courseId,
      title,
      description,
      grade,
      medium = 'ENGLISH',
      durationMinutes = 10,
      passingScore = 70,
      questions = [],
    } = body;

    if (!id || !courseId || !title || !description || questions.length === 0) {
      return NextResponse.json(
        { error: 'Quiz ID, course, title, description, and questions are required.' },
        { status: 400 }
      );
    }

    // Delete existing questions for this quiz and recreate updated ones
    await prisma.question.deleteMany({
      where: { quizId: id },
    });

    const updated = await prisma.quiz.update({
      where: { id },
      data: {
        courseId,
        title,
        description,
        grade: parseAdminInteger(grade),
        medium: normalizeAdminMedium(medium),
        durationMinutes: parseAdminInteger(durationMinutes),
        passingScore: parseAdminInteger(passingScore),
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
      'UPDATE_QUIZ',
      'QUIZ',
      updated.id,
      {
        grade: updated.grade,
        medium: updated.medium,
        title: updated.title,
      }
    );

    return NextResponse.json(updated);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Update quiz API error',
      'Failed to update quiz'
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
        { error: 'Quiz ID is required' },
        { status: 400 }
      );
    }

    await prisma.quiz.delete({
      where: { id },
    });

    await writeAdminAuditEvent(
      actor.id,
      'DELETE_QUIZ',
      'QUIZ',
      id
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Delete quiz error',
      'Failed to delete quiz'
    );
  }
}
