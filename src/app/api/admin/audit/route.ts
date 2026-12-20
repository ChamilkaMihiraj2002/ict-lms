import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/prisma';
import { writeAuditEvent } from '@/server/audit/audit';
import {
  requireAdminActor,
  handleAdminRouteError,
} from '@/server/admin/route-helpers';

export async function GET(request: Request) {
  try {
    const actor = await requireAdminActor();
    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const outcome = searchParams.get('outcome');
    const take = Math.min(
      Number.parseInt(searchParams.get('take') || '100', 10) || 100,
      500
    );

    const events = await prisma.auditEvent.findMany({
      where: {
        ...(category ? { category } : {}),
        ...(outcome ? { outcome } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });

    const incidents = await prisma.incident.findMany({
      orderBy: { createdAt: 'desc' },
      take,
    });

    await writeAuditEvent({
      actorId: actor.id,
      category: 'AUDIT',
      action: 'VIEW_AUDIT_RECORDS',
      outcome: 'SUCCESS',
      resourceType: 'AUDIT',
      details: {
        category: category || 'ALL',
        outcome: outcome || 'ALL',
        take,
      },
    });

    return NextResponse.json({ events, incidents });
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Audit review error:',
      'Failed to load audit records.'
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireAdminActor();
    const { incidentId, status } = await request.json();

    if (
      !incidentId ||
      !['OPEN', 'INVESTIGATING', 'RESOLVED'].includes(status)
    ) {
      return NextResponse.json(
        { error: 'Incident ID and a valid status are required.' },
        { status: 400 }
      );
    }

    const incident = await prisma.incident.update({
      where: { id: incidentId },
      data: {
        status,
        ...(status === 'RESOLVED' ? { resolvedAt: new Date() } : {}),
      },
    });

    await writeAuditEvent({
      actorId: actor.id,
      category: 'INCIDENT_RESPONSE',
      action: 'UPDATE_INCIDENT',
      outcome: 'SUCCESS',
      resourceType: 'INCIDENT',
      resourceId: incident.id,
      details: { status },
    });

    return NextResponse.json(incident);
  } catch (error) {
    return handleAdminRouteError(
      error,
      'Incident update error:',
      'Failed to update incident.'
    );
  }
}
