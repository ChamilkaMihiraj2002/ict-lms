
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/server/db/prisma', () => ({
  prisma: {
    auditEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    incident: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  },
}));

import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent, writeAuditEvent } from '@/server/audit/audit';
import { redact } from '@/server/audit/redaction';

describe('Audit event service - R5', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    prisma.auditEvent.create.mockResolvedValue({
      id: 'event-1',
    });

    prisma.auditEvent.findMany.mockResolvedValue([]);

    prisma.incident.findFirst.mockResolvedValue(null);

    prisma.incident.create.mockResolvedValue({
      id: 'incident-1',
    });
  });

  it('stores an audit event with the supplied information', async () => {
    await writeAuditEvent({
      actorId: 'admin-1',
      category: 'ADMIN',
      action: 'UPDATE_USER',
      outcome: 'SUCCESS',
      resourceType: 'USER',
      resourceId: 'user-1',
      details: {
        changedRole: 'ADMIN',
        reason: 'Role update',
      },
    });

    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: {
        actorId: 'admin-1',
        category: 'ADMIN',
        action: 'UPDATE_USER',
        outcome: 'SUCCESS',
        resourceType: 'USER',
        resourceId: 'user-1',
        details: {
          changedRole: 'ADMIN',
          reason: 'Role update',
        },
      },
    });
  });

  it('records admin audit events with the standard success category', async () => {
    await writeAdminAuditEvent(
      'admin-1',
      'DELETE_COURSE',
      'COURSE',
      'course-1'
    );

    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: {
        actorId: 'admin-1',
        category: 'ADMINISTRATION',
        action: 'DELETE_COURSE',
        outcome: 'SUCCESS',
        resourceType: 'COURSE',
        resourceId: 'course-1',
        details: undefined,
      },
    });
  });

  it('redacts sensitive information before storing audit details', async () => {
    await writeAuditEvent({
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      details: {
        username: 'student1',
        password: 'private-password',
        accessToken: 'private-token',
        nested: {
          secret: 'private-secret',
          message: 'Login attempt',
        },
      },
    });

    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        details: {
          username: 'student1',
          nested: {
            message: 'Login attempt',
          },
        },
      }),
    });
  });

  it('redacts sensitive keys inside arrays and preserves null and primitive values', () => {
    const result = redact([
      {
        password: 'private-password',
        username: 'student1',
      },
      null,
      false,
      0,
      'safe-value',
    ]);

    expect(result).toEqual([
      {
        username: 'student1',
      },
      null,
      false,
      0,
      'safe-value',
    ]);
  });

  it('stores undefined details when no details are supplied', async () => {
    await writeAuditEvent({
      category: 'ADMIN',
      action: 'VIEW_USERS',
      outcome: 'SUCCESS',
    });

    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        details: undefined,
      }),
    });
  });

  it('does not check repeated login failures for non-failed login events', async () => {
    await writeAuditEvent({
      category: 'ADMIN',
      action: 'UPDATE_USER',
      outcome: 'SUCCESS',
    });

    expect(prisma.auditEvent.findMany).not.toHaveBeenCalled();
    expect(prisma.incident.findFirst).not.toHaveBeenCalled();
    expect(prisma.incident.create).not.toHaveBeenCalled();
  });

  it('does not create an incident when fewer than five login failures exist', async () => {
    prisma.auditEvent.findMany.mockResolvedValue([
      { id: 'failure-1' },
      { id: 'failure-2' },
      { id: 'failure-3' },
      { id: 'failure-4' },
    ]);

    await writeAuditEvent({
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'FAILURE',
    });

    expect(prisma.auditEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: 'AUTHENTICATION',
          action: 'LOGIN',
          outcome: 'FAILURE',
          createdAt: expect.objectContaining({
            gte: expect.any(Date),
          }),
        }),
        orderBy: {
          createdAt: 'desc',
        },
      })
    );

    expect(prisma.incident.findFirst).not.toHaveBeenCalled();
    expect(prisma.incident.create).not.toHaveBeenCalled();
  });

  it('creates a high-severity incident after five or more failed logins', async () => {
    const failures = [
      { id: 'failure-1' },
      { id: 'failure-2' },
      { id: 'failure-3' },
      { id: 'failure-4' },
      { id: 'failure-5' },
    ];

    prisma.auditEvent.findMany.mockResolvedValue(failures);

    await writeAuditEvent({
      actorId: 'user-1',
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'FAILURE',
    });

    expect(prisma.incident.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: 'REPEATED_LOGIN_FAILURE',
          status: 'OPEN',
          createdAt: expect.objectContaining({
            gte: expect.any(Date),
          }),
        }),
      })
    );

    expect(prisma.incident.create).toHaveBeenCalledWith({
      data: {
        type: 'REPEATED_LOGIN_FAILURE',
        severity: 'HIGH',
        status: 'OPEN',
        title: 'Repeated failed login attempts detected',
        details: {
          failureCount: 5,
          windowMinutes: 10,
          source: 'Audit events',
        },
        evidenceIds: [
          'event-1',
          'failure-1',
          'failure-2',
          'failure-3',
          'failure-4',
          'failure-5',
        ],
      },
    });
  });

  it('does not create a duplicate incident when an open incident already exists', async () => {
    prisma.auditEvent.findMany.mockResolvedValue([
      { id: 'failure-1' },
      { id: 'failure-2' },
      { id: 'failure-3' },
      { id: 'failure-4' },
      { id: 'failure-5' },
    ]);

    prisma.incident.findFirst.mockResolvedValue({
      id: 'existing-incident',
      status: 'OPEN',
    });

    await writeAuditEvent({
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'FAILURE',
    });

    expect(prisma.incident.findFirst).toHaveBeenCalled();
    expect(prisma.incident.create).not.toHaveBeenCalled();
  });

  it('propagates audit event database errors', async () => {
    prisma.auditEvent.create.mockRejectedValue(
      new Error('Database unavailable')
    );

    await expect(
      writeAuditEvent({
        category: 'ADMIN',
        action: 'UPDATE_USER',
        outcome: 'SUCCESS',
      })
    ).rejects.toThrow('Database unavailable');

    expect(prisma.auditEvent.findMany).not.toHaveBeenCalled();
  });
});
