import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  parseAdminInteger,
  normalizeAdminMedium,
  handleAdminRouteError,
  handleAdminDeleteRequest,
} from '@/server/admin/route-helpers';

export async function GET() {
  try {
    await requireAdminActor();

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
    return handleAdminRouteError(
      error,
      'Admin fetch courses error',
      'Failed to fetch courses'
    );
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireAdminActor();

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
        grade: parseAdminInteger(grade),
        medium: normalizeAdminMedium(medium),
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
    return handleAdminRouteError(
      error,
      'Create course error',
      'Failed to create course'
    );
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAdminActor();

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
        {
          error:
            'Course ID, title, grade, category, and description are required',
        },
        { status: 400 }
      );
    }

    const updated = await prisma.course.update({
      where: { id },
      data: {
        title,
        grade: parseAdminInteger(grade),
        medium: normalizeAdminMedium(medium),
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
    return handleAdminRouteError(
      error,
      'Update course error',
      'Failed to update course'
    );
  }
}

export async function DELETE(request: Request) {
  return handleAdminDeleteRequest(request, {
    missingIdMessage: 'Course ID is required',
    auditAction: 'DELETE_COURSE',
    resourceType: 'COURSE',
    deleteRecord: (id) => prisma.course.delete({ where: { id } }),
    logMessage: 'Delete course error',
    responseMessage: 'Failed to delete course',
  });
}
