
import { requireUser, apiError } from '@/server/auth/authorization';
import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';

export async function GET() {
  try {
    await requireUser('ADMIN');

    const courses = await prisma.course.findMany({
      include: {
        modules: {
          include: {
            lessons: true,
          },
        },
        quizzes: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(courses);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;

    console.error('Admin fetch courses error');
    return NextResponse.json(
      { error: 'Failed to fetch courses' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser('ADMIN');

    const {
      title,
      grade,
      medium = 'ENGLISH',
      category,
      description,
      iconName = 'BookOpen',
      bannerGradient = 'from-blue-600 to-cyan-500',
    } = await request.json();

    if (!title || !grade || !category || !description) {
      return NextResponse.json(
        { error: 'Title, grade, category, and description are required' },
        { status: 400 }
      );
    }

    const course = await prisma.course.create({
      data: {
        title,
        grade: parseInt(String(grade), 10),
        medium: medium === 'SINHALA' ? 'SINHALA' : 'ENGLISH',
        category,
        description,
        iconName,
        bannerGradient,
        modules: {
          create: [{
            title: 'Main Module',
            description: 'Main topics for this course',
            order: 1,
          }],
        },
      },
      include: {
        modules: true,
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      'CREATE_COURSE',
      'COURSE',
      course.id,
      {
        title: course.title,
        grade: course.grade,
        medium: course.medium,
      }
    );

    return NextResponse.json(course);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;

    console.error('Create course error');
    return NextResponse.json(
      { error: 'Failed to create course' },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireUser('ADMIN');

    const {
      id,
      title,
      grade,
      medium = 'ENGLISH',
      category,
      description,
      iconName,
      bannerGradient,
    } = await request.json();

    if (!id || !title || !grade || !category || !description) {
      return NextResponse.json(
        { error: 'Course ID, title, grade, category, and description are required' },
        { status: 400 }
      );
    }

    const updated = await prisma.course.update({
      where: { id },
      data: {
        title,
        grade: parseInt(String(grade), 10),
        medium: medium === 'SINHALA' ? 'SINHALA' : 'ENGLISH',
        category,
        description,
        ...(iconName ? { iconName } : {}),
        ...(bannerGradient ? { bannerGradient } : {}),
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      'UPDATE_COURSE',
      'COURSE',
      updated.id,
      {
        grade: updated.grade,
        medium: updated.medium,
        title: updated.title,
      }
    );

    return NextResponse.json(updated);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;

    console.error('Update course error');
    return NextResponse.json(
      { error: 'Failed to update course' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireUser('ADMIN');

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { error: 'Course ID is required' },
        { status: 400 }
      );
    }

    await prisma.course.delete({
      where: { id },
    });

    await writeAdminAuditEvent(
      actor.id,
      'DELETE_COURSE',
      'COURSE',
      id
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;

    console.error('Delete course error');
    return NextResponse.json(
      { error: 'Failed to delete course' },
      { status: 500 }
    );
  }
}
