import { expect, test, vi } from 'vitest';
import * as courses from '@/app/api/admin/courses/route';
import * as lessons from '@/app/api/admin/lessons/route';
import * as papers from '@/app/api/admin/papers/route';
import * as quizzes from '@/app/api/admin/quizzes/route';
import * as users from '@/app/api/admin/users/route';
import * as publicPapers from '@/app/api/papers/route';
import * as login from '@/app/api/auth/login/route';
import { getAuthSession } from '@/server/auth/session';
import { prisma } from '@/server/db/prisma';

vi.mock('@/server/auth/session', () => ({ getAuthSession: vi.fn() }));
vi.mock('@/server/db/prisma', () => ({
  prisma: {
    paper: { findMany: vi.fn() },
    auditEvent: { create: vi.fn(), findMany: vi.fn() },
    incident: { findFirst: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

const routes = { courses, lessons, papers, quizzes, users, publicPapers, login };
const handlers = Object.entries(routes).flatMap(([resource, routes]) =>
  Object.entries(routes).map(([method, handle]) => [method, resource, handle])
);

test.each(handlers)('%s %s keeps internal errors out of responses and logs', async (method, resource, handle) => {
  const failure = new Error('private database details');
  vi.stubEnv('JWT_SECRET', 'local-test-only');
  getAuthSession.mockRejectedValue(failure);
  prisma.paper.findMany.mockRejectedValue(failure);
  prisma.$transaction.mockRejectedValue(failure);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await handle(new Request('https://example.org/' + resource, { method }));
  expect(response.status).toBe(500);
  expect(log).toHaveBeenCalledExactlyOnceWith(expect.any(String));
  expect(log.mock.calls[0][0]).not.toContain(failure.message);
  expect(await response.text()).not.toContain(failure.message);
});
