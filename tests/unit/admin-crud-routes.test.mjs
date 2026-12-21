import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/authorization', () => ({
  requireUser: vi.fn(),
  apiError: vi.fn(() => null),
}));

vi.mock('@/server/db/prisma', () => ({
  prisma: {
    $transaction: vi.fn(),
    course: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    lesson: {
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    subLesson: {
      deleteMany: vi.fn(),
    },
    paper: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    quiz: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    question: {
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock('@/server/audit/audit', () => ({
  writeAdminAuditEvent: vi.fn(),
  writeAuditEvent: vi.fn(),
}));

import * as courses from '@/app/api/admin/courses/route';
import * as lessons from '@/app/api/admin/lessons/route';
import * as papers from '@/app/api/admin/papers/route';
import * as quizzes from '@/app/api/admin/quizzes/route';
import * as users from '@/app/api/admin/users/route';
import { apiError, requireUser } from '@/server/auth/authorization';
import { prisma } from '@/server/db/prisma';
import { writeAdminAuditEvent } from '@/server/audit/audit';

const admin = { id: 'admin-1', role: 'ADMIN' };

function request(method, body, url = 'https://example.org/api/admin') {
  return new Request(url, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
}

describe('admin CRUD routes', () => {
beforeEach(() => {
  vi.resetAllMocks();

  prisma.$transaction.mockImplementation(
    async (callback) => callback(prisma)
  );
    requireUser.mockResolvedValue(admin);
    apiError.mockReturnValue(null);
    writeAdminAuditEvent.mockResolvedValue(undefined);

    for (const model of [prisma.course, prisma.lesson, prisma.paper, prisma.quiz]) {
      model.findMany?.mockResolvedValue([]);
      model.create.mockResolvedValue({});
      model.update.mockResolvedValue({});
      model.delete.mockResolvedValue({});
    }

    prisma.subLesson.deleteMany.mockResolvedValue({ count: 0 });
    prisma.question.deleteMany.mockResolvedValue({ count: 0 });
    prisma.user.findMany.mockResolvedValue([]);
  });

  it.each([
    [
      'courses',
      courses.GET,
      prisma.course.findMany,
      {
        include: {
          modules: { include: { lessons: true } },
          quizzes: true,
        },
        orderBy: { createdAt: 'desc' },
      },
    ],
    [
      'papers',
      papers.GET,
      prisma.paper.findMany,
      { orderBy: { createdAt: 'desc' } },
    ],
    [
      'quizzes',
      quizzes.GET,
      prisma.quiz.findMany,
      {
        include: { course: true, questions: true },
        orderBy: { id: 'desc' },
      },
    ],
    [
      'users',
      users.GET,
      prisma.user.findMany,
      {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          grade: true,
          medium: true,
          points: true,
          streakDays: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      },
    ],
  ])('GET %s returns the selected records', async (_name, handler, findMany, query) => {
    const records = [{ id: 'record-1' }];
    findMany.mockResolvedValue(records);

    const response = await handler();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(records);
    expect(requireUser).toHaveBeenCalledWith('ADMIN');
    expect(findMany).toHaveBeenCalledWith(query);
  });

  it.each([
    ['courses', courses.GET, prisma.course.findMany],
    ['papers', papers.GET, prisma.paper.findMany],
    ['quizzes', quizzes.GET, prisma.quiz.findMany],
    ['users', users.GET, prisma.user.findMany],
  ])('GET %s returns the authorization response when access is denied', async (_name, handler, findMany) => {
    const denied = Response.json({ error: 'Forbidden' }, { status: 403 });
    requireUser.mockRejectedValueOnce(new Error('Forbidden'));
    apiError.mockReturnValueOnce(denied);

    const response = await handler();

    expect(response.status).toBe(403);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['course', courses.POST, prisma.course.create, {}],
    ['lesson', lessons.POST, prisma.lesson.create, {}],
    ['paper', papers.POST, prisma.paper.create, {}],
    ['quiz', quizzes.POST, prisma.quiz.create, {}],
  ])('POST %s rejects missing required fields', async (_name, handler, create, body) => {
    const response = await handler(request('POST', body));

    expect(response.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    expect(writeAdminAuditEvent).not.toHaveBeenCalled();
  });

  it('POST courses uses the default presentation and creates its main module', async () => {
    const course = { id: 'course-1', title: 'Algebra', grade: 10, medium: 'ENGLISH' };
    prisma.course.create.mockResolvedValue(course);

    const response = await courses.POST(request('POST', {
      title: 'Algebra',
      grade: '10',
      category: 'Programming',
      description: 'Foundations',
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(course);
    expect(prisma.course.create).toHaveBeenCalledWith({
      data: {
        title: 'Algebra',
        grade: 10,
        medium: 'ENGLISH',
        category: 'Programming',
        description: 'Foundations',
        iconName: 'BookOpen',
        bannerGradient: 'from-blue-600 to-cyan-500',
        modules: {
          create: [{
            title: 'Main Module',
            description: 'Main topics for this course',
            order: 1,
          }],
        },
      },
      include: { modules: true },
    });
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      admin.id,
      'CREATE_COURSE',
      'COURSE',
      course.id,
      { title: course.title, grade: course.grade, medium: course.medium }
    );
  });

  it('POST lessons applies defaults and builds nested sub-lesson media', async () => {
    const lesson = { id: 'lesson-1', title: 'Introduction' };
    prisma.lesson.create.mockResolvedValue(lesson);

    const response = await lessons.POST(request('POST', {
      moduleId: 'module-1',
      title: 'Introduction',
      subLessons: [{
        title: 'Overview',
        content: 'Overview content',
        videos: [{ title: 'Video', youtubeUrl: 'https://example.org/video' }],
        pdfs: [{ title: 'Handout', pdfUrl: 'https://example.org/handout.pdf' }],
      }],
    }));

    expect(response.status).toBe(200);
    expect(prisma.lesson.create).toHaveBeenCalledWith({
      data: {
        moduleId: 'module-1',
        title: 'Introduction',
        order: 1,
        durationMinutes: 15,
        sections: [],
        subLessons: {
          create: [{
            title: 'Overview',
            content: 'Overview content',
            order: 1,
            videos: {
              create: [{
                title: 'Video',
                youtubeUrl: 'https://example.org/video',
                order: 1,
              }],
            },
            pdfs: {
              create: [{
                title: 'Handout',
                pdfUrl: 'https://example.org/handout.pdf',
                order: 1,
              }],
            },
          }],
        },
      },
    });
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      admin.id,
      'CREATE_LESSON',
      'LESSON',
      lesson.id,
      { moduleId: 'module-1', title: 'Introduction', publication: 'CREATED' }
    );
  });

  it('POST lessons uses empty sections and omits nested sub-lessons when absent', async () => {
    await lessons.POST(request('POST', {
      moduleId: 'module-1',
      title: 'Introduction',
    }));

    expect(prisma.lesson.create).toHaveBeenCalledWith({
      data: {
        moduleId: 'module-1',
        title: 'Introduction',
        order: 1,
        durationMinutes: 15,
        sections: [],
      },
    });
  });

  it('POST papers parses an optional year and normalizes the medium', async () => {
    const paper = { id: 'paper-1', title: 'Final exam', grade: 11, medium: 'SINHALA' };
    prisma.paper.create.mockResolvedValue(paper);

    const response = await papers.POST(request('POST', {
      title: 'Final exam',
      grade: '11',
      medium: 'SINHALA',
      year: '2025',
      driveUrl: 'https://drive.example.org/paper',
      description: 'Annual exam',
    }));

    expect(response.status).toBe(200);
    expect(prisma.paper.create).toHaveBeenCalledWith({
      data: {
        title: 'Final exam',
        grade: 11,
        medium: 'SINHALA',
        year: 2025,
        driveUrl: 'https://drive.example.org/paper',
        description: 'Annual exam',
      },
    });
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      admin.id,
      'CREATE_PAPER',
      'PAPER',
      paper.id,
      { title: paper.title, grade: paper.grade, medium: paper.medium }
    );
  });

  it('POST quizzes applies defaults and maps quiz questions', async () => {
    const quiz = { id: 'quiz-1', title: 'Algebra quiz', grade: 10, medium: 'ENGLISH' };
    prisma.quiz.create.mockResolvedValue(quiz);

    const response = await quizzes.POST(request('POST', {
      courseId: 'course-1',
      title: 'Algebra quiz',
      description: 'A short quiz',
      grade: '10',
      questions: [{
        text: '2 + 2?',
        options: [
  { id: 1, text: '3' },
  { id: 2, text: '4' },
],
correctAnswers: [2],
      }],
    }));

    expect(response.status).toBe(200);
    expect(prisma.quiz.create).toHaveBeenCalledWith({
      data: {
        courseId: 'course-1',
        title: 'Algebra quiz',
        description: 'A short quiz',
        grade: 10,
        medium: 'ENGLISH',
        durationMinutes: 10,
        passingScore: 70,
        questions: {
  create: [{
    text: '2 + 2?',
    type: 'single',
    options: [
      { id: 1, text: '3' },
      { id: 2, text: '4' },
    ],
    correctAnswers: [2],
    explanation: '',
  }],
},
      },
      include: { questions: true },
    });
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      admin.id,
      'CREATE_QUIZ',
      'QUIZ',
      quiz.id,
      { title: quiz.title, grade: quiz.grade, medium: quiz.medium }
    );
  });

  it('PUT lessons replaces supplied sub-lessons but leaves them alone when omitted', async () => {
    prisma.lesson.update.mockResolvedValue({ id: 'lesson-1', title: 'Updated' });

    const omittedResponse = await lessons.PUT(request('PUT', {
      id: 'lesson-1',
      title: 'Updated',
    }));

    expect(omittedResponse.status).toBe(200);
    expect(prisma.subLesson.deleteMany).not.toHaveBeenCalled();
    expect(prisma.lesson.update).toHaveBeenLastCalledWith({
      where: { id: 'lesson-1' },
      data: { title: 'Updated' },
    });

    const replacementResponse = await lessons.PUT(request('PUT', {
      id: 'lesson-1',
      title: 'Updated',
      order: '2',
      durationMinutes: '30',
      sections: [
  {
    heading: 'Practice',
    text: 'Practice content',
  },
],
      subLessons: [],
    }));

    expect(replacementResponse.status).toBe(200);
    expect(prisma.subLesson.deleteMany).toHaveBeenCalledWith({
      where: { lessonId: 'lesson-1' },
    });
    expect(prisma.lesson.update).toHaveBeenLastCalledWith({
      where: { id: 'lesson-1' },
      data: {
        title: 'Updated',
        order: 2,
        durationMinutes: 30,
        sections: [
  {
    heading: 'Practice',
    text: 'Practice content',
  },
],
        subLessons: { create: [] },
      },
    });
  });

  it('PUT quizzes deletes and recreates the supplied questions', async () => {
    const quiz = { id: 'quiz-1', title: 'Updated quiz' };
    prisma.quiz.update.mockResolvedValue(quiz);

    const response = await quizzes.PUT(request('PUT', {
      id: 'quiz-1',
      courseId: 'course-1',
      title: 'Updated quiz',
      description: 'Updated description',
      grade: '11',
      medium: 'SINHALA',
      durationMinutes: '20',
      passingScore: '80',
      questions: [{
        text: 'Choose one',
        type: 'multiple',
        options: [
  { id: 1, text: 'A' },
  { id: 2, text: 'B' },
],
correctAnswers: [1, 2],
        explanation: 'Both are correct',
      }],
    }));

    expect(response.status).toBe(200);
    expect(prisma.question.deleteMany).toHaveBeenCalledWith({
      where: { quizId: 'quiz-1' },
    });
    expect(prisma.quiz.update).toHaveBeenCalledWith({
      where: { id: 'quiz-1' },
      data: {
        courseId: 'course-1',
        title: 'Updated quiz',
        description: 'Updated description',
        grade: 11,
        medium: 'SINHALA',
        durationMinutes: 20,
        passingScore: 80,
        questions: {
          create: [{
            text: 'Choose one',
            type: 'multiple',
            options: [
  { id: 1, text: 'A' },
  { id: 2, text: 'B' },
],
correctAnswers: [1, 2],
            explanation: 'Both are correct',
          }],
        },
      },
      include: { questions: true },
    });
  });

  it('PUT papers leaves an omitted year undefined and uses the default medium', async () => {
    prisma.paper.update.mockResolvedValue({ id: 'paper-1', title: 'Updated' });

    const response = await papers.PUT(request('PUT', {
      id: 'paper-1',
      title: 'Updated',
      grade: '12',
      driveUrl: 'https://drive.example.org/updated',
    }));

    expect(response.status).toBe(200);
    expect(prisma.paper.update).toHaveBeenCalledWith({
      where: { id: 'paper-1' },
      data: {
        title: 'Updated',
        grade: 12,
        medium: 'ENGLISH',
        year: undefined,
        driveUrl: 'https://drive.example.org/updated',
        description: undefined,
      },
    });
  });

  it('PUT papers parses a supplied year and normalizes the medium', async () => {
    await papers.PUT(request('PUT', {
      id: 'paper-1',
      title: 'Updated',
      grade: '12',
      medium: 'SINHALA',
      year: '2024',
      driveUrl: 'https://drive.example.org/updated',
    }));

    expect(prisma.paper.update).toHaveBeenCalledWith({
      where: { id: 'paper-1' },
      data: {
        title: 'Updated',
        grade: 12,
        medium: 'SINHALA',
        year: 2024,
        driveUrl: 'https://drive.example.org/updated',
        description: undefined,
      },
    });
  });

  it('PUT courses includes supplied optional presentation fields', async () => {
    prisma.course.update.mockResolvedValue({ id: 'course-1', title: 'Updated' });

    const response = await courses.PUT(request('PUT', {
      id: 'course-1',
      title: 'Updated',
      grade: '12',
      category: 'Networking',
      description: 'Updated details',
      iconName: 'Atom',
      bannerGradient: 'from-indigo-500 to-purple-500',
    }));

    expect(response.status).toBe(200);
    expect(prisma.course.update).toHaveBeenCalledWith({
      where: { id: 'course-1' },
      data: {
        title: 'Updated',
        grade: 12,
        medium: 'ENGLISH',
        category: 'Networking',
        description: 'Updated details',
        iconName: 'Atom',
        bannerGradient: 'from-indigo-500 to-purple-500',
      },
    });
  });

  it('PUT courses omits optional presentation fields when they are not supplied', async () => {
    prisma.course.update.mockResolvedValue({ id: 'course-1', title: 'Updated' });

    await courses.PUT(request('PUT', {
      id: 'course-1',
      title: 'Updated',
      grade: '12',
      category: 'Networking',
      description: 'Updated details',
    }));

    expect(prisma.course.update).toHaveBeenCalledWith({
      where: { id: 'course-1' },
      data: {
        title: 'Updated',
        grade: 12,
        medium: 'ENGLISH',
        category: 'Networking',
        description: 'Updated details',
      },
    });
  });

  it.each([
    ['course', courses.PUT, prisma.course.update, {}],
    ['lesson', lessons.PUT, prisma.lesson.update, {}],
    ['paper', papers.PUT, prisma.paper.update, {}],
    ['quiz', quizzes.PUT, prisma.quiz.update, {}],
  ])('PUT %s rejects missing required fields', async (_name, handler, update, body) => {
    const response = await handler(request('PUT', body));

    expect(response.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
    expect(writeAdminAuditEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['course', courses.DELETE, prisma.course.delete, 'Course ID is required', 'DELETE_COURSE', 'COURSE'],
    ['lesson', lessons.DELETE, prisma.lesson.delete, 'Lesson ID is required', 'DELETE_LESSON', 'LESSON'],
    ['paper', papers.DELETE, prisma.paper.delete, 'Paper ID is required', 'DELETE_PAPER', 'PAPER'],
    ['quiz', quizzes.DELETE, prisma.quiz.delete, 'Quiz ID is required', 'DELETE_QUIZ', 'QUIZ'],
  ])('DELETE %s returns its resource-specific validation error', async (_name, handler, remove, message) => {
    const response = await handler(request('DELETE', undefined));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: message });
    expect(remove).not.toHaveBeenCalled();
    expect(writeAdminAuditEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['course', courses.DELETE, prisma.course.delete, 'DELETE_COURSE', 'COURSE'],
    ['lesson', lessons.DELETE, prisma.lesson.delete, 'DELETE_LESSON', 'LESSON'],
    ['paper', papers.DELETE, prisma.paper.delete, 'DELETE_PAPER', 'PAPER'],
    ['quiz', quizzes.DELETE, prisma.quiz.delete, 'DELETE_QUIZ', 'QUIZ'],
  ])('DELETE %s deletes and audits the requested record', async (_name, handler, remove, action, resourceType) => {
    const response = await handler(request(
      'DELETE',
      undefined,
      'https://example.org/api/admin?id=record-1'
    ));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(remove).toHaveBeenCalledWith({ where: { id: 'record-1' } });
    expect(writeAdminAuditEvent).toHaveBeenCalledWith(
      admin.id,
      action,
      resourceType,
      'record-1'
    );
  });

  it('returns a safe server error when an admin delete fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    prisma.course.delete.mockRejectedValue(new Error('Private database details'));

    const response = await courses.DELETE(request(
      'DELETE',
      undefined,
      'https://example.org/api/admin?id=record-1'
    ));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Failed to delete course',
    });
    expect(writeAdminAuditEvent).not.toHaveBeenCalled();
  });
});
