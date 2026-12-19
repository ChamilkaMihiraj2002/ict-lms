import { requireUser, apiError } from '@/server/auth/authorization';
import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAuditEvent } from '@/server/audit/audit';

export async function GET() {
  try {
    await requireUser('ADMIN');
    const quizzes = await prisma.quiz.findMany({
      include: {
        course: true,
        questions: true,
      },
      orderBy: { id: 'desc' },
    });
    return NextResponse.json(quizzes);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Fetch admin quizzes error:', error);
    return NextResponse.json({ error: 'Failed to fetch quizzes' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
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
        grade: parseInt(String(grade), 10),
        medium: medium === 'SINHALA' ? 'SINHALA' : 'ENGLISH',
        durationMinutes: parseInt(String(durationMinutes), 10),
        passingScore: parseInt(String(passingScore), 10),
        questions: {
          create: questions.map((q: any) => ({
            text: q.text,
            type: q.type || 'single',
            options: q.options,
            correctAnswers: q.correctAnswers,
            explanation: q.explanation || '',
          })),
        },
      },
      include: {
        questions: true,
      },
    });
    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'CREATE_QUIZ',
      outcome: 'SUCCESS',
      resourceType: 'QUIZ',
      resourceId: quiz.id,
      details: { title: quiz.title, grade: quiz.grade, medium: quiz.medium },
    });

    return NextResponse.json(quiz);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Create quiz API error:', error);
    return NextResponse.json({ error: 'Failed to create quiz' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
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
        grade: parseInt(String(grade), 10),
        medium: medium === 'SINHALA' ? 'SINHALA' : 'ENGLISH',
        durationMinutes: parseInt(String(durationMinutes), 10),
        passingScore: parseInt(String(passingScore), 10),
        questions: {
          create: questions.map((q: any) => ({
            text: q.text,
            type: q.type || 'single',
            options: q.options,
            correctAnswers: q.correctAnswers,
            explanation: q.explanation || '',
          })),
        },
      },
      include: {
        questions: true,
      },
    });
    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'UPDATE_QUIZ',
      outcome: 'SUCCESS',
      resourceType: 'QUIZ',
      resourceId: updated.id,
      details: { grade: updated.grade, medium: updated.medium, title: updated.title },
    });

    return NextResponse.json(updated);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Update quiz API error:', error);
    return NextResponse.json({ error: 'Failed to update quiz' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Quiz ID is required' }, { status: 400 });
    }

    await prisma.quiz.delete({
      where: { id },
    });
    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'DELETE_QUIZ',
      outcome: 'SUCCESS',
      resourceType: 'QUIZ',
      resourceId: id,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Delete quiz error:', error);
    return NextResponse.json({ error: 'Failed to delete quiz' }, { status: 500 });
  }
}
