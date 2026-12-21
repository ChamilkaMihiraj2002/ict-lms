
import { describe, it, expect, vi, beforeEach } from "vitest";

import { POST } from "@/app/api/progress/route";
import { prisma } from "@/server/db/prisma";
import { getAuthSession } from "@/server/auth/session";
import { publicUserSelect } from "@/server/auth/authorization";

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    lesson: {
      findFirst: vi.fn(),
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

vi.mock("@/server/auth/session", () => ({
  getAuthSession: vi.fn(),
}));

const student = {
  id: "student-1",
  name: "Test Student",
  role: "STUDENT",
  grade: 10,
  medium: "ENGLISH",
  points: 0,
  completedLessonIds: [],
};

const admin = {
  ...student,
  id: "admin-1",
  role: "ADMIN",
  grade: 13,
};

function loginAs(user) {
  getAuthSession.mockResolvedValue({
    userId: user.id,
    role: user.role,
    adminMfa: user.role === "ADMIN",
  });

  prisma.user.findUnique.mockResolvedValue(user);
}

function request(body) {
  return new Request("http://localhost/api/progress", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();

  prisma.auditEvent.create.mockResolvedValue({
    id: "audit-1",
  });

  prisma.auditEvent.findMany.mockResolvedValue([]);
  prisma.incident.findFirst.mockResolvedValue(null);
  prisma.incident.create.mockResolvedValue({
    id: "incident-1",
  });

  loginAs(student);

  prisma.lesson.findFirst.mockResolvedValue({
    id: "lesson-1",
  });

  prisma.user.updateMany.mockResolvedValue({
    count: 1,
  });
});

describe("R3 Lesson Progress API", () => {
  it("records completion for an accessible lesson", async () => {
    const updatedUser = {
      ...student,
      points: 25,
      completedLessonIds: ["lesson-1"],
    };

    prisma.user.findUnique
      .mockResolvedValueOnce(student)
      .mockResolvedValueOnce(updatedUser);

    const response = await POST(
      request({ lessonId: "lesson-1" })
    );

    expect(response.status).toBe(200);

    expect(prisma.lesson.findFirst)
      .toHaveBeenCalledWith({
        where: {
          id: "lesson-1",
          module: {
            course: {
              grade: 10,
              medium: "ENGLISH",
            },
          },
        },
      });

    expect(prisma.user.updateMany)
      .toHaveBeenCalledWith({
        where: {
          id: student.id,
          NOT: {
            completedLessonIds: {
              has: "lesson-1",
            },
          },
        },
        data: {
          completedLessonIds: {
            push: "lesson-1",
          },
          points: {
            increment: 25,
          },
        },
      });

    expect(prisma.user.findUnique)
      .toHaveBeenLastCalledWith({
        where: { id: student.id },
        select: publicUserSelect,
      });

    expect(await response.json()).toEqual({
      user: updatedUser,
    });
  });

  it("supports administrator lesson access", async () => {
    loginAs(admin);

    const response = await POST(
      request({ lessonId: "lesson-1" })
    );

    expect(response.status).toBe(200);

    expect(prisma.lesson.findFirst)
      .toHaveBeenCalledWith({
        where: { id: "lesson-1" },
      });
  });

  it("uses an atomic predicate to avoid duplicate rewards", async () => {
    const completedUser = {
      ...student,
      points: 25,
      completedLessonIds: ["lesson-1"],
    };

    loginAs(completedUser);

    prisma.user.updateMany.mockResolvedValue({
      count: 0,
    });

    const response = await POST(
      request({ lessonId: "lesson-1" })
    );

    expect(response.status).toBe(200);

    expect(prisma.user.updateMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: student.id,
            NOT: {
              completedLessonIds: {
                has: "lesson-1",
              },
            },
          },
        })
      );

    expect(await response.json()).toEqual({
      user: completedUser,
    });
  });

  it.each([
    {},
    { lessonId: "" },
    { lessonId: " " },
    { lessonId: null },
    { lessonId: 123 },
    { lessonId: "a".repeat(129) },
    { lessonId: "lesson-1", points: 999 },
  ])("rejects invalid progress requests: %j", async (body) => {
    const response = await POST(request(body));

    expect(response.status).toBe(400);
    expect(prisma.lesson.findFirst)
      .not.toHaveBeenCalled();
    expect(prisma.user.updateMany)
      .not.toHaveBeenCalled();
  });

  it("rejects inaccessible lessons", async () => {
    prisma.lesson.findFirst.mockResolvedValue(null);

    const response = await POST(
      request({ lessonId: "missing-lesson" })
    );

    expect(response.status).toBe(404);
    expect(prisma.user.updateMany)
      .not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    getAuthSession.mockResolvedValue(null);

    const response = await POST(
      request({ lessonId: "lesson-1" })
    );

    expect(response.status).toBe(401);
    expect(prisma.lesson.findFirst)
      .not.toHaveBeenCalled();
  });

  it("rejects oversized requests", async () => {
    const oversized = new Request(
      "http://localhost/api/progress",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": "1048577",
        },
        body: "{}",
      }
    );

    const response = await POST(oversized);

    expect(response.status).toBe(413);
    expect(prisma.user.updateMany)
      .not.toHaveBeenCalled();
  });

  it("handles database failures without exposing details", async () => {
    vi.spyOn(console, "error")
      .mockImplementation(() => {});

    prisma.user.updateMany.mockRejectedValue(
      new Error("Private database error")
    );

    const response = await POST(
      request({ lessonId: "lesson-1" })
    );

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("Private database error");
  });
});
