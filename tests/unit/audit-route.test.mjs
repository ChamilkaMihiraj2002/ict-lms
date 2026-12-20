
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/server/auth/authorization', () => ({
  requireUser: vi.fn(),
  apiError: vi.fn(() => null),
}));

vi.mock('@/server/db/prisma', () => ({
  prisma: {
    auditEvent: {
      findMany: vi.fn(),
    },
    incident: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock('@/server/audit/audit', () => ({
  writeAuditEvent: vi.fn(),
}));

import { GET, PATCH } from '@/app/api/admin/audit/route';
import { requireUser, apiError } from '@/server/auth/authorization';
import { prisma } from '@/server/db/prisma';
import { writeAuditEvent } from '@/server/audit/audit';

describe('Admin Audit API - R5', () => {
  const admin = {
    id: 'admin-1',
    role: 'ADMIN',
  };

  beforeEach(() => {
    vi.resetAllMocks();

    apiError.mockReturnValue(null);
    requireUser.mockResolvedValue(admin);

    prisma.auditEvent.findMany.mockResolvedValue([]);
    prisma.incident.findMany.mockResolvedValue([]);

    prisma.incident.update.mockResolvedValue({
      id: 'incident-1',
      status: 'INVESTIGATING',
    });

    writeAuditEvent.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // GET TESTS

  it('GET returns audit events and incidents for an administrator', async () => {
    const events = [
      { id: 'event-1', action: 'LOGIN' },
    ];

    const incidents = [
      { id: 'incident-1', status: 'OPEN' },
    ];

    prisma.auditEvent.findMany.mockResolvedValue(events);
    prisma.incident.findMany.mockResolvedValue(incidents);

    const response = await GET(
      new Request('http://localhost/api/admin/audit')
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      events,
      incidents,
    });

    expect(requireUser).toHaveBeenCalledWith('ADMIN');

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: admin.id,
        action: 'VIEW_AUDIT_RECORDS',
        outcome: 'SUCCESS',
      })
    );
  });

  it('GET applies category, outcome and take filters', async () => {
    const request = new Request(
      'http://localhost/api/admin/audit?category=AUTHENTICATION&outcome=FAILURE&take=25'
    );

    const response = await GET(request);

    expect(response.status).toBe(200);

    expect(prisma.auditEvent.findMany).toHaveBeenCalledWith({
      where: {
        category: 'AUTHENTICATION',
        outcome: 'FAILURE',
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 25,
    });
  });

  it('GET limits the requested take value to 500', async () => {
    const request = new Request(
      'http://localhost/api/admin/audit?take=900'
    );

    const response = await GET(request);

    expect(response.status).toBe(200);

    expect(prisma.auditEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 500,
      })
    );
  });

  it('GET defaults take to 100 when the requested value is zero or invalid', async () => {
    for (const value of ['0', 'invalid']) {
      const request = new Request(
        `http://localhost/api/admin/audit?take=${value}`
      );

      const response = await GET(request);

      expect(response.status).toBe(200);

      expect(prisma.auditEvent.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          take: 100,
        })
      );
    }
  });

  it('GET returns an authorization response when access is denied', async () => {
    const denied = Response.json(
      { error: 'Forbidden' },
      { status: 403 }
    );

    requireUser.mockRejectedValueOnce(
      new Error('Forbidden')
    );

    apiError.mockReturnValueOnce(denied);

    const response = await GET(
      new Request('http://localhost/api/admin/audit')
    );

    expect(response.status).toBe(403);

    expect(prisma.auditEvent.findMany).not.toHaveBeenCalled();
    expect(prisma.incident.findMany).not.toHaveBeenCalled();
  });

  it('GET handles database errors safely', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    prisma.auditEvent.findMany.mockRejectedValue(
      new Error('Private database details')
    );

    const response = await GET(
      new Request('http://localhost/api/admin/audit')
    );

    expect(response.status).toBe(500);

    expect(await response.json()).toEqual({
      error: 'Failed to load audit records.',
    });
  });

  // PATCH TESTS

  it('PATCH updates an incident status', async () => {
    const incident = {
      id: 'incident-1',
      status: 'INVESTIGATING',
    };

    prisma.incident.update.mockResolvedValue(incident);

    const request = new Request(
      'http://localhost/api/admin/audit',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          incidentId: 'incident-1',
          status: 'INVESTIGATING',
        }),
      }
    );

    const response = await PATCH(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(incident);

    expect(prisma.incident.update).toHaveBeenCalledWith({
      where: {
        id: 'incident-1',
      },
      data: {
        status: 'INVESTIGATING',
      },
    });

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: admin.id,
        action: 'UPDATE_INCIDENT',
        outcome: 'SUCCESS',
        resourceId: 'incident-1',
      })
    );
  });

  it('PATCH records resolvedAt when resolving an incident', async () => {
    prisma.incident.update.mockImplementation(
      async ({ data }) => ({
        id: 'incident-1',
        ...data,
      })
    );

    const request = new Request(
      'http://localhost/api/admin/audit',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          incidentId: 'incident-1',
          status: 'RESOLVED',
        }),
      }
    );

    const response = await PATCH(request);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.status).toBe('RESOLVED');
    expect(result.resolvedAt).toBeTruthy();

    expect(prisma.incident.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'incident-1',
        },
        data: expect.objectContaining({
          status: 'RESOLVED',
          resolvedAt: expect.any(Date),
        }),
      })
    );
  });

  it.each([
    [{ incidentId: '', status: 'OPEN' }],
    [{ incidentId: 'incident-1', status: 'INVALID' }],
    [{ incidentId: 'incident-1', status: '' }],
    [{ status: 'OPEN' }],
  ])(
    'PATCH rejects invalid input: %j',
    async (body) => {
      const request = new Request(
        'http://localhost/api/admin/audit',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        }
      );

      const response = await PATCH(request);

      expect(response.status).toBe(400);
      expect(prisma.incident.update).not.toHaveBeenCalled();
    }
  );

  it('PATCH returns authorization errors', async () => {
    const denied = Response.json(
      { error: 'Forbidden' },
      { status: 403 }
    );

    requireUser.mockRejectedValueOnce(
      new Error('Forbidden')
    );

    apiError.mockReturnValueOnce(denied);

    const request = new Request(
      'http://localhost/api/admin/audit',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          incidentId: 'incident-1',
          status: 'OPEN',
        }),
      }
    );

    const response = await PATCH(request);

    expect(response.status).toBe(403);
    expect(prisma.incident.update).not.toHaveBeenCalled();
  });

  it('PATCH handles database errors safely', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    prisma.incident.update.mockRejectedValue(
      new Error('Private database details')
    );

    const request = new Request(
      'http://localhost/api/admin/audit',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          incidentId: 'incident-1',
          status: 'OPEN',
        }),
      }
    );

    const response = await PATCH(request);

    expect(response.status).toBe(500);

    expect(await response.json()).toEqual({
      error: 'Failed to update incident.',
    });
  });
});
