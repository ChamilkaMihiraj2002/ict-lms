import { NextResponse } from 'next/server';
import { requireUser, apiError } from '@/server/auth/authorization';
import { prisma } from '@/server/db/prisma';
import { writeAuditEvent } from '@/server/audit/audit';

export async function GET(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const outcome = searchParams.get('outcome');
    const take = Math.min(Number.parseInt(searchParams.get('take') || '100', 10) || 100, 500);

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
      details: { category: category || 'ALL', outcome: outcome || 'ALL', take },
    });

    return NextResponse.json({ events, incidents });
  } catch (error) {
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Audit review error:', error);
    return NextResponse.json({ error: 'Failed to load audit records.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireUser('ADMIN');
    const { incidentId, status } = await request.json();

    if (!incidentId || !['OPEN', 'INVESTIGATING', 'RESOLVED'].includes(status)) {
      return NextResponse.json(
        { error: 'Incident ID and a valid status are required.' },
        { status: 400 },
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
    const authError = apiError(error);
    if (authError) return authError;
    console.error('Incident update error:', error);
    return NextResponse.json({ error: 'Failed to update incident.' }, { status: 500 });
  }
}
