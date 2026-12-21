import { prisma } from '@/server/db/prisma';
import { redact } from '@/server/audit/redaction';

export interface AuditEventInput {
  actorId?: string;
  category: string;
  action: string;
  outcome: 'SUCCESS' | 'FAILURE' | 'DENIED';
  resourceType?: string;
  resourceId?: string;
  details?: Record<string, unknown>;
}

export async function writeAuditEvent(input: AuditEventInput): Promise<void> {
  const event = await prisma.auditEvent.create({
    data: {
      actorId: input.actorId,
      category: input.category,
      action: input.action,
      outcome: input.outcome,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      details: input.details ? redact(input.details) as object : undefined,
    },
  });

  if (input.category === 'AUTHENTICATION' &&
      input.action === 'LOGIN' &&
      input.outcome === 'FAILURE') {
    await createRepeatedLoginIncident(event.id);
  }
}
export async function writeAdminAuditEvent(
  actorId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  details?: Record<string, unknown>,
): Promise<void> {
  return writeAuditEvent({
    actorId,
    category: 'ADMINISTRATION',
    action,
    outcome: 'SUCCESS',
    resourceType,
    resourceId,
    details,
  });
}
async function createRepeatedLoginIncident(eventId: string): Promise<void> {
  const windowStart = new Date(Date.now() - 10 * 60 * 1000);
  const failures = await prisma.auditEvent.findMany({
    where: {
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'FAILURE',
      createdAt: { gte: windowStart },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (failures.length < 5) return;

  const existing = await prisma.incident.findFirst({
    where: {
      type: 'REPEATED_LOGIN_FAILURE',
      status: 'OPEN',
      createdAt: { gte: windowStart },
    },
  });
  if (existing) return;

  await prisma.incident.create({
    data: {
      type: 'REPEATED_LOGIN_FAILURE',
      severity: 'HIGH',
      status: 'OPEN',
      title: 'Repeated failed login attempts detected',
      details: redact({
        failureCount: failures.length,
        windowMinutes: 10,
        source: 'Audit events',
      }) as object,
      evidenceIds: [eventId, ...failures.slice(0, 9).map((failure) => failure.id)],
    },
  });
}
