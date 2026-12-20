
import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  GET,
  POST,
  PUT,
  DELETE,
} from "@/app/api/classroom/route";

import {
  POST as submitAssignment,
  PATCH as gradeSubmission,
} from "@/app/api/classroom/submissions/route";

import { prisma } from "@/server/db/prisma";
import { getAuthSession } from "@/server/auth/session";

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
    classroomItem: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    submission: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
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

const admin = {
  id: "admin-1",
  name: "Administrator",
  role: "ADMIN",
  grade: 13,
  medium: "ENGLISH",
};

const student = {
  id: "student-1",
  name: "Student",
  role: "STUDENT",
  grade: 10,
  medium: "ENGLISH",
};

const assignment = {
  kind: "ASSIGNMENT",
  title: "HTML Assignment",
  description: "Create a simple HTML page.",
  grade: 10,
  medium: "ENGLISH",
  dueAt: "2027-01-20T10:00:00Z",
  maxPoints: 50,
};

const existingItem = {
  id: "item-1",
  ...assignment,
};

function loginAs(user) {
  getAuthSession.mockResolvedValue({
    userId: user.id,
    role: user.role,
    adminMfa: user.role === "ADMIN",
  });

  prisma.user.findUnique.mockResolvedValue(user);
}

function request(method, body, path = "/api/classroom") {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
    },
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body) }),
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

  loginAs(admin);
});

describe("R3 Classroom API", () => {
  it("lists activities for administrators", async () => {
    prisma.classroomItem.findMany.mockResolvedValue([
      existingItem,
    ]);

    const response = await GET();

    expect(response.status).toBe(200);

    expect(prisma.classroomItem.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
        })
      );

    expect((await response.json()).items)
      .toEqual([existingItem]);
  });

  it("restricts students to their own cohort", async () => {
    loginAs(student);

    prisma.classroomItem.findMany.mockResolvedValue([]);

    const response = await GET();

    expect(response.status).toBe(200);

    expect(prisma.classroomItem.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            grade: 10,
            medium: "ENGLISH",
          },
          include: expect.objectContaining({
            submissions: expect.objectContaining({
              where: { userId: student.id },
            }),
          }),
        })
      );
  });

  it("rejects unauthenticated requests", async () => {
    getAuthSession.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(401);
    expect(prisma.classroomItem.findMany)
      .not.toHaveBeenCalled();
  });

  it("creates a valid assignment", async () => {
    prisma.classroomItem.create.mockResolvedValue(
      existingItem
    );

    const response = await POST(
      request("POST", assignment)
    );

    expect(response.status).toBe(201);

    expect(prisma.classroomItem.create)
      .toHaveBeenCalledWith({
        data: expect.objectContaining({
          title: assignment.title,
          grade: 10,
          maxPoints: 50,
        }),
      });
  });

  it.each([
    { grade: 14 },
    { title: "" },
    { medium: "INVALID" },
    { kind: "INVALID" },
    { maxPoints: -1 },
    { meetingUrl: "javascript:alert(1)" },
    { unexpectedField: true },
  ])("rejects invalid activity data: %j", async (patch) => {
    const response = await POST(
      request("POST", {
        ...assignment,
        ...patch,
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.classroomItem.create)
      .not.toHaveBeenCalled();
  });

  it("rejects an invalid due date", async () => {
    const response = await POST(
      request("POST", {
        ...assignment,
        dueAt: "invalid-date",
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.classroomItem.create)
      .not.toHaveBeenCalled();
  });

  it("rejects student activity creation", async () => {
    loginAs(student);

    const response = await POST(
      request("POST", assignment)
    );

    expect(response.status).toBe(403);
    expect(prisma.classroomItem.create)
      .not.toHaveBeenCalled();
  });

  it("rejects oversized activity requests", async () => {
    const oversized = new Request(
      "http://localhost/api/classroom",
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
    expect(prisma.classroomItem.create)
      .not.toHaveBeenCalled();
  });

  it("updates an existing activity", async () => {
    prisma.classroomItem.findUnique.mockResolvedValue(
      existingItem
    );

    prisma.classroomItem.update.mockResolvedValue({
      ...existingItem,
      title: "Updated Assignment",
    });

    const response = await PUT(
      request("PUT", {
        ...assignment,
        id: "item-1",
        title: "Updated Assignment",
      })
    );

    expect(response.status).toBe(200);

    expect(prisma.classroomItem.update)
      .toHaveBeenCalledWith({
        where: { id: "item-1" },
        data: expect.objectContaining({
          title: "Updated Assignment",
        }),
      });
  });

  it("rejects invalid update input", async () => {
    const response = await PUT(
      request("PUT", {
        ...assignment,
        id: "",
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.classroomItem.update)
      .not.toHaveBeenCalled();
  });

  it("rejects invalid update dates", async () => {
    const response = await PUT(
      request("PUT", {
        ...assignment,
        id: "item-1",
        dueAt: "invalid-date",
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.classroomItem.update)
      .not.toHaveBeenCalled();
  });

  it("returns 404 for a missing activity", async () => {
    prisma.classroomItem.findUnique.mockResolvedValue(null);

    const response = await PUT(
      request("PUT", {
        ...assignment,
        id: "missing-item",
      })
    );

    expect(response.status).toBe(404);
    expect(prisma.classroomItem.update)
      .not.toHaveBeenCalled();
  });

  it.each([
    { kind: "ANNOUNCEMENT" },
    { grade: 11 },
    { medium: "SINHALA" },
    { maxPoints: 100 },
  ])("prevents changing published properties: %j",
    async (patch) => {
      prisma.classroomItem.findUnique.mockResolvedValue(
        existingItem
      );

      const response = await PUT(
        request("PUT", {
          ...assignment,
          id: "item-1",
          ...patch,
        })
      );

      expect(response.status).toBe(400);
      expect(prisma.classroomItem.update)
        .not.toHaveBeenCalled();
    }
  );

  it("deletes an activity using a validated ID", async () => {
    prisma.classroomItem.deleteMany.mockResolvedValue({
      count: 1,
    });

    const response = await DELETE(
      request(
        "DELETE",
        undefined,
        "/api/classroom?id=item-1"
      )
    );

    expect(response.status).toBe(200);

    expect(prisma.classroomItem.deleteMany)
      .toHaveBeenCalledWith({
        where: { id: "item-1" },
      });

    expect(await response.json()).toEqual({
      success: true,
    });
  });

  it.each([
    "/api/classroom",
    "/api/classroom?id=",
    "/api/classroom?id=%20",
    `/api/classroom?id=${"a".repeat(129)}`,
  ])("rejects invalid deletion IDs: %s", async (path) => {
    const response = await DELETE(
      request("DELETE", undefined, path)
    );

    expect(response.status).toBe(400);
    expect(prisma.classroomItem.deleteMany)
      .not.toHaveBeenCalled();
  });
});

describe("R3 Classroom Submissions API", () => {
  const submission = {
    itemId: "item-1",
    content: "My HTML assignment",
    attachmentUrl: "https://example.com/work",
  };

  const grading = {
    id: "submission-1",
    score: 40,
    feedback: "Good work",
  };

  beforeEach(() => {
    loginAs(student);

    prisma.classroomItem.findFirst.mockResolvedValue(
      existingItem
    );

    prisma.submission.findUnique.mockResolvedValue(null);
  });

  it("creates a valid student submission", async () => {
    prisma.submission.create.mockResolvedValue({
      id: "submission-1",
    });

    const response = await submitAssignment(
      request("POST", submission)
    );

    expect(response.status).toBe(201);

    expect(prisma.classroomItem.findFirst)
      .toHaveBeenCalledWith({
        where: {
          id: "item-1",
          kind: "ASSIGNMENT",
          grade: student.grade,
          medium: student.medium,
        },
      });

    expect(prisma.submission.create)
      .toHaveBeenCalledWith({
        data: {
          itemId: "item-1",
          userId: student.id,
          content: submission.content,
          attachmentUrl: submission.attachmentUrl,
        },
      });
  });

  it("accepts submissions without attachments", async () => {
    prisma.submission.create.mockResolvedValue({
      id: "submission-1",
    });

    const response = await submitAssignment(
      request("POST", {
        itemId: "item-1",
        content: "  Completed assignment  ",
      })
    );

    expect(response.status).toBe(201);

    expect(prisma.submission.create)
      .toHaveBeenCalledWith({
        data: expect.objectContaining({
          content: "Completed assignment",
          attachmentUrl: null,
        }),
      });
  });

  it.each([
    { itemId: "" },
    { content: "" },
    { content: "a".repeat(20001) },
    { attachmentUrl: "javascript:alert(1)" },
    { attachmentUrl: "data:text/html,bad" },
    { attachmentUrl: "https://user:pass@example.com" },
    { unexpectedField: true },
  ])("rejects invalid submissions: %j", async (patch) => {
    const response = await submitAssignment(
      request("POST", {
        ...submission,
        ...patch,
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.submission.create)
      .not.toHaveBeenCalled();
  });

  it("rejects unavailable assignments", async () => {
    prisma.classroomItem.findFirst.mockResolvedValue(null);

    const response = await submitAssignment(
      request("POST", submission)
    );

    expect(response.status).toBe(404);
    expect(prisma.submission.create)
      .not.toHaveBeenCalled();
  });

  it("rejects duplicate submissions", async () => {
    prisma.submission.findUnique.mockResolvedValue({
      id: "existing-submission",
    });

    const response = await submitAssignment(
      request("POST", submission)
    );

    expect(response.status).toBe(409);
    expect(prisma.submission.create)
      .not.toHaveBeenCalled();
  });

  it("handles concurrent duplicate submissions", async () => {
    prisma.submission.create.mockRejectedValue({
      code: "P2002",
    });

    const response = await submitAssignment(
      request("POST", submission)
    );

    expect(response.status).toBe(409);
  });

  it("handles other database errors safely", async () => {
    vi.spyOn(console, "error")
      .mockImplementation(() => {});

    prisma.submission.create.mockRejectedValue({
      code: "P9999",
    });

    const response = await submitAssignment(
      request("POST", submission)
    );

    expect(response.status).toBe(500);
  });

  it("allows administrators to grade submissions", async () => {
    loginAs(admin);

    prisma.submission.findUnique.mockResolvedValue({
      id: "submission-1",
      item: { maxPoints: 50 },
    });

    prisma.submission.update.mockResolvedValue(grading);

    const response = await gradeSubmission(
      request("PATCH", grading)
    );

    expect(response.status).toBe(200);

    expect(prisma.submission.update)
      .toHaveBeenCalledWith({
        where: { id: "submission-1" },
        data: {
          score: 40,
          feedback: "Good work",
          gradedAt: expect.any(Date),
        },
      });
  });

  it("rejects grading by students", async () => {
    const response = await gradeSubmission(
      request("PATCH", grading)
    );

    expect(response.status).toBe(403);
    expect(prisma.submission.update)
      .not.toHaveBeenCalled();
  });

  it.each([
    { id: "" },
    { score: -1 },
    { score: 1.5 },
    { feedback: "a".repeat(10001) },
  ])("rejects invalid grading data: %j", async (patch) => {
    loginAs(admin);

    const response = await gradeSubmission(
      request("PATCH", {
        ...grading,
        ...patch,
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.submission.update)
      .not.toHaveBeenCalled();
  });

  it("rejects grading missing submissions", async () => {
    loginAs(admin);

    const response = await gradeSubmission(
      request("PATCH", grading)
    );

    expect(response.status).toBe(404);
    expect(prisma.submission.update)
      .not.toHaveBeenCalled();
  });

  it("rejects scores exceeding maximum marks", async () => {
    loginAs(admin);

    prisma.submission.findUnique.mockResolvedValue({
      id: "submission-1",
      item: { maxPoints: 50 },
    });

    const response = await gradeSubmission(
      request("PATCH", {
        ...grading,
        score: 51,
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.submission.update)
      .not.toHaveBeenCalled();
  });
});
