import { requireUser, apiError } from '@/server/auth/authorization';
import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAuditEvent } from '@/server/audit/audit';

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
    console.error('Admin fetch courses error:', error);
    return NextResponse.json({ error: 'Failed to fetch courses' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
    const { title, grade, medium = 'ENGLISH', category, description, iconName = 'BookOpen', bannerGradient = 'from-blue-600 to-cyan-500' } = await request.json();

    if (!title || !grade || !category || !description) {
      return NextResponse.json({ error: 'Title, grade, category, and description are required' }, { status: 400 });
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
            order: 1
          }]
        }
      },
      include: {
        modules: true
      }
    });
    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'CREATE_COURSE',
      outcome: 'SUCCESS',
      resourceType: 'COURSE',
      resourceId: course.id,
      details: { title: course.title, grade: course.grade, medium: course.medium },
    });

    return NextResponse.json(course);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Create course error:', error);
    return NextResponse.json({ error: 'Failed to create course' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
    const { id, title, grade, medium = 'ENGLISH', category, description, iconName, bannerGradient } = await request.json();

    if (!id || !title || !grade || !category || !description) {
      return NextResponse.json({ error: 'Course ID, title, grade, category, and description are required' }, { status: 400 });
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
    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'UPDATE_COURSE',
      outcome: 'SUCCESS',
      resourceType: 'COURSE',
      resourceId: updated.id,
      details: { grade: updated.grade, medium: updated.medium, title: updated.title },
    });

    return NextResponse.json(updated);
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Update course error:', error);
    return NextResponse.json({ error: 'Failed to update course' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Course ID is required' }, { status: 400 });
    }

    await prisma.course.delete({
      where: { id },
    });
    await writeAuditEvent({
      actorId: actor.id,
      category: 'ADMINISTRATION',
      action: 'DELETE_COURSE',
      outcome: 'SUCCESS',
      resourceType: 'COURSE',
      resourceId: id,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Delete course error:', error);
    return NextResponse.json({ error: 'Failed to delete course' }, { status: 500 });
  }
}
