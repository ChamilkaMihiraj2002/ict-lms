import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from 'vitest';

import { GET } from '../../src/app/api/papers/route';
import { prisma } from '@/server/db/prisma';
import { getAuthSession } from '@/server/auth/session';

vi.mock('@/server/db/prisma', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
    paper: {
      findMany: vi.fn(),
    },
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

vi.mock('@/server/auth/session', () => ({
  getAuthSession: vi.fn(),
}));

describe('Papers API - R2 Access Control and Data Isolation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.auditEvent.create.mockResolvedValue({ id: 'audit-1' });
    prisma.auditEvent.findMany.mockResolvedValue([]);
    prisma.incident.findFirst.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('T2.1: restricts students to their own grade and medium', async () => {
    const student = {
      id: 'student-1',
      role: 'STUDENT',
      grade: 10,
      medium: 'ENGLISH',
    };

    const papers = [
      {
        id: 'paper-1',
        title: 'Grade 10 English Paper',
        grade: 10,
        medium: 'ENGLISH',
      },
    ];

    getAuthSession.mockResolvedValue({
      userId: student.id,
      role: 'STUDENT',
      adminMfa: false,
    });

    prisma.user.findUnique.mockResolvedValue(student);
    prisma.paper.findMany.mockResolvedValue(papers);

    const response = await GET();

    expect(response.status).toBe(200);

    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: student.id },
      })
    );

    expect(prisma.paper.findMany).toHaveBeenCalledWith({
      where: {
        grade: 10,
        medium: 'ENGLISH',
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    expect(await response.json()).toEqual(papers);
  });

  it('T2.3: allows administrators to access all cohorts', async () => {
    const admin = {
      id: 'admin-1',
      role: 'ADMIN',
      grade: 13,
      medium: 'ENGLISH',
    };

    const papers = [
      {
        id: 'paper-1',
        grade: 10,
        medium: 'ENGLISH',
      },
      {
        id: 'paper-2',
        grade: 11,
        medium: 'SINHALA',
      },
    ];

    getAuthSession.mockResolvedValue({
      userId: admin.id,
      role: 'ADMIN',
      adminMfa: true,
    });

    prisma.user.findUnique.mockResolvedValue(admin);
    prisma.paper.findMany.mockResolvedValue(papers);

    const response = await GET();

    expect(response.status).toBe(200);

    expect(prisma.paper.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: {
        createdAt: 'desc',
      },
    });

    expect(await response.json()).toEqual(papers);
  });

  it('T2.2: denies unauthenticated access to papers', async () => {
    getAuthSession.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(401);

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.paper.findMany).not.toHaveBeenCalled();
  });

  it('handles database failures without exposing internal details', async () => {
    const student = {
      id: 'student-1',
      role: 'STUDENT',
      grade: 10,
      medium: 'ENGLISH',
    };

    vi.spyOn(console, 'error').mockImplementation(() => {});

    getAuthSession.mockResolvedValue({
      userId: student.id,
      role: 'STUDENT',
      adminMfa: false,
    });

    prisma.user.findUnique.mockResolvedValue(student);

    prisma.paper.findMany.mockRejectedValue(
      new Error('Internal database failure')
    );

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(500);

    expect(body.error).toBe(
      'Unable to save or load data. Please try again.'
    );

    expect(JSON.stringify(body)).not.toContain(
      'Internal database failure'
    );
  });
});
