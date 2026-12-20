
import { describe, it, expect, vi, beforeEach } from "vitest";

import { GET as getQuizzes } from "@/app/api/quizzes/route";
import { GET as getResults } from "@/app/api/results/route";
import { POST as submitQuiz } from "@/app/api/submit/route";

import { prisma } from "@/server/db/prisma";
import { getAuthSession } from "@/server/auth/session";

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
    quiz: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    quizResult: {
      findMany: vi.fn(),
      create: vi.fn(),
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
};

const admin = {
  id: "admin-1",
  name: "Administrator",
  role: "ADMIN",
  grade: 13,
  medium: "ENGLISH",
};

const questions = [
  {
    id: "q1",
    quizId: "quiz-1",
    text: "Choose the correct answer",
    type: "single",
    options: [
      { id: 1, text: "HTML" },
      { id: 2, text: "CSS" },
    ],
    correctAnswers: [1],
    explanation: "HTML defines structure.",
  },
  {
    id: "q2",
    quizId: "quiz-1",
    text: "Choose two answers",
    type: "multiple",
    options: [
      { id: 1, text: "A" },
      { id: 2, text: "B" },
      { id: 3, text: "C" },
    ],
    correctAnswers: [1, 2],
    explanation: "A and B are correct.",
  },
];

const quiz = {
  id: "quiz-1",
  title: "ICT Quiz",
  grade: 10,
  medium: "ENGLISH",
  passingScore: 70,
  questions,
};

const validSubmission = {
  quizId: "quiz-1",
  answers: {
    q1: [1],
    q2: [1, 2],
  },
  timeSpentSeconds: 60,
};

const storedResult = {
  id: "result-1",
  quizId: "quiz-1",
  userId: student.id,
  scorePercentage: 100,
  passed: true,
  quiz: { title: quiz.title },
  user: { name: student.name },
};

function loginAs(user) {
  getAuthSession.mockResolvedValue({
    userId: user.id,
    role: user.role,
    adminMfa: user.role === "ADMIN",
  });

  prisma.user.findUnique.mockResolvedValue(user);
}

function getRequest(path) {
  return new Request(`http://localhost${path}`);
}

function postRequest(body) {
  return new Request("http://localhost/api/submit", {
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
});

describe("R3 Quizzes API", () => {
  it("lists quizzes restricted to the student cohort", async () => {
    prisma.quiz.findMany.mockResolvedValue([]);

    const response = await getQuizzes(
      getRequest("/api/quizzes")
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);

    expect(prisma.quiz.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            grade: 10,
            medium: "ENGLISH",
          },
        })
      );
  });

  it("allows administrators to list all quizzes", async () => {
    loginAs(admin);
    prisma.quiz.findMany.mockResolvedValue([]);

    const response = await getQuizzes(
      getRequest("/api/quizzes")
    );

    expect(response.status).toBe(200);

    expect(prisma.quiz.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
        })
      );
  });

  it("retrieves a quiz by its validated ID", async () => {
    const publicQuiz = {
      id: quiz.id,
      title: quiz.title,
      questions: [],
    };

    prisma.quiz.findMany.mockResolvedValue([
      publicQuiz,
    ]);

    const response = await getQuizzes(
      getRequest("/api/quizzes?id=quiz-1")
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(publicQuiz);

    expect(prisma.quiz.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "quiz-1",
            grade: 10,
            medium: "ENGLISH",
          },
        })
      );
  });

  it("does not select correct answers or explanations", async () => {
    prisma.quiz.findMany.mockResolvedValue([]);

    await getQuizzes(getRequest("/api/quizzes"));

    const query =
      prisma.quiz.findMany.mock.calls[0][0];

    expect(query.include.questions.select).toEqual({
      id: true,
      quizId: true,
      text: true,
      type: true,
      options: true,
    });

    expect(query.include.questions.select)
      .not.toHaveProperty("correctAnswers");

    expect(query.include.questions.select)
      .not.toHaveProperty("explanation");
  });

  it.each([
    "",
    "%20",
    "a".repeat(129),
  ])("rejects invalid quiz IDs: %s", async (id) => {
    const response = await getQuizzes(
      getRequest(`/api/quizzes?id=${id}`)
    );

    expect(response.status).toBe(400);
    expect(prisma.quiz.findMany)
      .not.toHaveBeenCalled();
  });

  it("returns 404 for an inaccessible quiz", async () => {
    prisma.quiz.findMany.mockResolvedValue([]);

    const response = await getQuizzes(
      getRequest("/api/quizzes?id=missing")
    );

    expect(response.status).toBe(404);
  });

  it("rejects unauthenticated requests", async () => {
    getAuthSession.mockResolvedValue(null);

    const response = await getQuizzes(
      getRequest("/api/quizzes")
    );

    expect(response.status).toBe(401);
    expect(prisma.quiz.findMany)
      .not.toHaveBeenCalled();
  });

  it("handles database errors", async () => {
    vi.spyOn(console, "error")
      .mockImplementation(() => {});

    prisma.quiz.findMany.mockRejectedValue(
      new Error("Private database error")
    );

    const response = await getQuizzes(
      getRequest("/api/quizzes")
    );

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("Private database error");
  });
});

describe("R3 Results API", () => {
  it("lists only the authenticated user's results", async () => {
    prisma.quizResult.findMany.mockResolvedValue([
      storedResult,
    ]);

    const response = await getResults(
      getRequest("/api/results")
    );

    expect(response.status).toBe(200);

    expect(prisma.quizResult.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: student.id,
          },
          take: 100,
        })
      );

    const results = await response.json();

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: "result-1",
      quizTitle: quiz.title,
      studentName: student.name,
    });

    expect(results[0]).not.toHaveProperty("quiz");
    expect(results[0]).not.toHaveProperty("user");
  });

  it("returns an empty result list", async () => {
    prisma.quizResult.findMany.mockResolvedValue([]);

    const response = await getResults(
      getRequest("/api/results")
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it("retrieves an owned result by validated ID", async () => {
    prisma.quizResult.findMany.mockResolvedValue([
      storedResult,
    ]);

    const response = await getResults(
      getRequest("/api/results?id=result-1")
    );

    expect(response.status).toBe(200);

    expect(prisma.quizResult.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: student.id,
            id: "result-1",
          },
          take: 1,
        })
      );

    expect(await response.json()).toMatchObject({
      id: "result-1",
      quizTitle: quiz.title,
    });
  });

  it.each([
    "",
    "%20",
    "a".repeat(129),
  ])("rejects invalid result IDs: %s", async (id) => {
    const response = await getResults(
      getRequest(`/api/results?id=${id}`)
    );

    expect(response.status).toBe(400);
    expect(prisma.quizResult.findMany)
      .not.toHaveBeenCalled();
  });

  it("does not expose another user's result", async () => {
    prisma.quizResult.findMany.mockResolvedValue([]);

    const response = await getResults(
      getRequest("/api/results?id=other-result")
    );

    expect(response.status).toBe(404);

    expect(prisma.quizResult.findMany)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: student.id,
            id: "other-result",
          },
        })
      );
  });

  it("rejects unauthenticated requests", async () => {
    getAuthSession.mockResolvedValue(null);

    const response = await getResults(
      getRequest("/api/results")
    );

    expect(response.status).toBe(401);
    expect(prisma.quizResult.findMany)
      .not.toHaveBeenCalled();
  });

  it("handles database errors safely", async () => {
    vi.spyOn(console, "error")
      .mockImplementation(() => {});

    prisma.quizResult.findMany.mockRejectedValue(
      new Error("Private database error")
    );

    const response = await getResults(
      getRequest("/api/results")
    );

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("Private database error");
  });
});

describe("R3 Quiz Submission API", () => {
  beforeEach(() => {
    prisma.quiz.findFirst.mockResolvedValue(quiz);

    prisma.quizResult.create.mockImplementation(
      async ({ data }) => ({
        id: "result-1",
        ...data,
      })
    );
  });

  it("grades and saves a valid quiz submission", async () => {
    const response = await submitQuiz(
      postRequest(validSubmission)
    );

    expect(response.status).toBe(201);

    expect(prisma.quiz.findFirst)
      .toHaveBeenCalledWith({
        where: {
          id: "quiz-1",
          grade: 10,
          medium: "ENGLISH",
        },
        include: {
          questions: true,
        },
      });

    expect(prisma.quizResult.create)
      .toHaveBeenCalledWith({
        data: expect.objectContaining({
          quizId: quiz.id,
          userId: student.id,
          scorePercentage: 100,
          passed: true,
          timeSpentSeconds: 60,
        }),
      });

    expect(await response.json()).toMatchObject({
      scorePercentage: 100,
      passed: true,
      quizTitle: quiz.title,
      studentName: student.name,
    });
  });

  it("grades unanswered questions correctly", async () => {
    const response = await submitQuiz(
      postRequest({
        quizId: quiz.id,
        answers: {},
      })
    );

    expect(response.status).toBe(201);

    expect(prisma.quizResult.create)
      .toHaveBeenCalledWith({
        data: expect.objectContaining({
          scorePercentage: 0,
          passed: false,
          timeSpentSeconds: 0,
        }),
      });
  });

  it("supports administrator quiz submissions", async () => {
    loginAs(admin);

    const response = await submitQuiz(
      postRequest(validSubmission)
    );

    expect(response.status).toBe(201);

    expect(prisma.quiz.findFirst)
      .toHaveBeenCalledWith({
        where: { id: quiz.id },
        include: { questions: true },
      });

    expect(prisma.quizResult.create)
      .toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: admin.id,
        }),
      });
  });

  it.each([
    { quizId: "" },
    { quizId: "a".repeat(129) },
    { answers: null },
    { answers: [] },
    { answers: { q1: "1" } },
    { answers: { q1: [-1] } },
    { answers: { q1: [1.5] } },
    { timeSpentSeconds: -1 },
    { timeSpentSeconds: 86401 },
    { scorePercentage: 100 },
  ])("rejects invalid submission fields: %j", async (patch) => {
    const response = await submitQuiz(
      postRequest({
        ...validSubmission,
        ...patch,
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.quiz.findFirst)
      .not.toHaveBeenCalled();
    expect(prisma.quizResult.create)
      .not.toHaveBeenCalled();
  });

  it.each([
    { unknown: [1] },
    { q1: [99] },
    { q1: [1, 2] },
    { q2: [1, 1] },
  ])("rejects forged quiz answers: %j", async (answers) => {
    const response = await submitQuiz(
      postRequest({
        ...validSubmission,
        answers,
      })
    );

    expect(response.status).toBe(400);
    expect(prisma.quizResult.create)
      .not.toHaveBeenCalled();
  });

  it("rejects quizzes outside the student cohort", async () => {
    prisma.quiz.findFirst.mockResolvedValue(null);

    const response = await submitQuiz(
      postRequest(validSubmission)
    );

    expect(response.status).toBe(404);
    expect(prisma.quizResult.create)
      .not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const request = new Request(
      "http://localhost/api/submit",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: "{invalid",
      }
    );

    const response = await submitQuiz(request);

    expect(response.status).toBe(400);
    expect(prisma.quiz.findFirst)
      .not.toHaveBeenCalled();
  });

  it("rejects oversized request bodies", async () => {
    const request = new Request(
      "http://localhost/api/submit",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": "1048577",
        },
        body: "{}",
      }
    );

    const response = await submitQuiz(request);

    expect(response.status).toBe(413);
    expect(prisma.quiz.findFirst)
      .not.toHaveBeenCalled();
  });

  it("rejects unauthenticated submissions", async () => {
    getAuthSession.mockResolvedValue(null);

    const response = await submitQuiz(
      postRequest(validSubmission)
    );

    expect(response.status).toBe(401);
    expect(prisma.quizResult.create)
      .not.toHaveBeenCalled();
  });

  it("handles result storage failures safely", async () => {
    vi.spyOn(console, "error")
      .mockImplementation(() => {});

    prisma.quizResult.create.mockRejectedValue(
      new Error("Private database error")
    );

    const response = await submitQuiz(
      postRequest(validSubmission)
    );

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("Private database error");
  });
});
