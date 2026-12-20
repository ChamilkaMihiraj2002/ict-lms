import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  parseAdminInteger,
  normalizeAdminMedium,
  handleAdminRouteError,
} from '@/server/admin/route-helpers';

export async function GET() {
  try {
    await requireAdminActor();

    const papers = await prisma.paper.findMany({
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(papers);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Admin fetch papers error',
      'Failed to fetch papers'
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
      year,
      driveUrl,
      description,
    } = await request.json();

    if (!title || !grade || !driveUrl) {
      return NextResponse.json(
        { error: 'Paper title, grade, and Google Drive URL are required.' },
        { status: 400 }
      );
    }

    const paper = await prisma.paper.create({
      data: {
        title,
        grade: parseAdminInteger(grade),
        medium: normalizeAdminMedium(medium),
        year: year ? parseAdminInteger(year) : undefined,
        driveUrl,
        description,
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      'CREATE_PAPER',
      'PAPER',
      paper.id,
      {
        title: paper.title,
        grade: paper.grade,
        medium: paper.medium,
      }
    );

    return NextResponse.json(paper);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Create paper API error',
      'Failed to create paper'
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
      year,
      driveUrl,
      description,
    } = await request.json();

    if (!id || !title || !grade || !driveUrl) {
      return NextResponse.json(
        { error: 'Paper ID, title, grade, and Google Drive URL are required.' },
        { status: 400 }
      );
    }

    const updated = await prisma.paper.update({
      where: { id },
      data: {
        title,
        grade: parseAdminInteger(grade),
        medium: normalizeAdminMedium(medium),
        year: year ? parseAdminInteger(year) : undefined,
        driveUrl,
        description,
      },
    });

    await writeAdminAuditEvent(
      actor.id,
      'UPDATE_PAPER',
      'PAPER',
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
      'Update paper API error',
      'Failed to update paper'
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
        { error: 'Paper ID is required' },
        { status: 400 }
      );
    }

    await prisma.paper.delete({
      where: { id },
    });

    await writeAdminAuditEvent(
      actor.id,
      'DELETE_PAPER',
      'PAPER',
      id
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Delete paper error',
      'Failed to delete paper'
    );
  }
}
