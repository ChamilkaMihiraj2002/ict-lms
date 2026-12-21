import { describe, it, expect } from "vitest";

import {
  idSchema,
  integerSchema,
  mediumSchema,
  titleSchema,
  descriptionSchema,
  safeUrlSchema,
  createCourseSchema,
  updateCourseSchema,
  createLessonSchema,
  updateLessonSchema,
  createPaperSchema,
  updatePaperSchema,
  createQuizSchema,
  updateQuizSchema,
  createSubmissionSchema,
  gradeSubmissionSchema,
  lessonProgressSchema,
  createClassroomSchema,
  updateClassroomSchema,
  quizSubmissionSchema,
} from "../../src/server/validation/schemas";

function reject(schema, value) {
  expect(schema.safeParse(value).success).toBe(false);
}

const course = {
  title: "ICT",
  grade: 10,
  category: "Programming",
  description: "Introduction to ICT",
};

const lesson = {
  moduleId: "module-1",
  title: "HTML basics",
};

const paper = {
  title: "ICT Paper",
  grade: 10,
  driveUrl: "https://drive.google.com/open?id=1234567890",
};

const question = {
  text: "What is 2 + 2?",
  options: [
    { id: 1, text: "3" },
    { id: 2, text: "4" },
  ],
  correctAnswers: [2],
};

const quiz = {
  courseId: "course-1",
  title: "ICT Quiz",
  description: "Practice quiz",
  grade: 10,
  questions: [question],
};

const classroom = {
  kind: "CLASS",
  title: "ICT Class",
  description: "Online lesson",
  grade: 10,
  medium: "ENGLISH",
};

describe("Shared validation schemas - T3.3 and T3.4", () => {
  it("trims identifiers", () => {
    expect(idSchema.parse("  item-1  ")).toBe("item-1");
  });

  it.each(["", " ", "a".repeat(129), null, 123])(
    "rejects invalid identifiers: %s",
    (value) => reject(idSchema, value),
  );

  it.each([6, 13, "6", " 10 "])(
    "accepts valid integer values: %s",
    (value) => {
      expect(integerSchema(6, 13).parse(value))
        .toBe(Number(value));
    },
  );

  it.each([5, 14, 6.5, "6.5", "abc", "", null, true, "-1"])(
    "rejects invalid grades: %s",
    (value) => reject(integerSchema(6, 13), value),
  );

  it("accepts signed integers within the configured range", () => {
    expect(integerSchema(-10, 10).parse("-5")).toBe(-5);
  });

  it("accepts supported mediums", () => {
    expect(mediumSchema.parse("ENGLISH")).toBe("ENGLISH");
    expect(mediumSchema.parse("SINHALA")).toBe("SINHALA");
  });

  it("rejects unsupported mediums", () => {
    reject(mediumSchema, "UNKNOWN");
  });

  it("validates title and description lengths", () => {
    expect(titleSchema.parse(" ICT ")).toBe("ICT");
    expect(descriptionSchema.parse(" Lesson ")).toBe("Lesson");

    reject(titleSchema, "");
    reject(titleSchema, "a".repeat(201));
    reject(descriptionSchema, " ");
    reject(descriptionSchema, "a".repeat(10001));
  });

  it.each([
    "https://example.com",
    "http://example.com",
  ])("accepts safe URL: %s", (url) => {
    expect(safeUrlSchema.parse(url)).toBe(url);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "ftp://example.com",
    "https://user@example.com",
    "https://:password@example.com",
    "https://user:password@example.com",
    "invalid-url",
    "https://example.com/" + "a".repeat(2048),
  ])("rejects unsafe URL: %s", (url) => {
    reject(safeUrlSchema, url);
  });
});

describe("Course validation", () => {
  it("applies course defaults", () => {
    const result = createCourseSchema.parse(course);

    expect(result.medium).toBe("ENGLISH");
    expect(result.iconName).toBe("BookOpen");
    expect(result.bannerGradient)
      .toBe("from-blue-600 to-cyan-500");
  });

  it("accepts valid course updates", () => {
    expect(updateCourseSchema.parse({
      ...course,
      id: "course-1",
    }).id).toBe("course-1");
  });

  it("rejects invalid course data", () => {
    reject(createCourseSchema, { ...course, grade: 15 });
    reject(createCourseSchema, {
      ...course,
      category: "Unknown",
    });
    reject(createCourseSchema, {
      ...course,
      unexpected: true,
    });
    reject(updateCourseSchema, course);
  });
});

describe("Lesson validation", () => {
  it("applies lesson defaults", () => {
    const result = createLessonSchema.parse(lesson);

    expect(result.order).toBe(1);
    expect(result.durationMinutes).toBe(15);
    expect(result.sections).toEqual([]);
  });

  it("accepts valid nested lesson content", () => {
    const result = createLessonSchema.parse({
      ...lesson,
      sections: [{
        heading: "Introduction",
        text: "Learn HTML",
        codeSnippet: {
          language: "html",
          code: "<p>Hello</p>",
        },
        tip: "Practice",
      }],
      subLessons: [{
        title: "Example",
        content: null,
        order: 1,
        videos: [{
          title: "Video",
          youtubeUrl: "https://www.youtube.com/watch?v=123",
        }],
        pdfs: [{
          title: "PDF",
          pdfUrl: "https://drive.google.com/open?id=123",
        }],
      }],
    });

    expect(result.subLessons).toHaveLength(1);
  });

  it("rejects unsafe nested video URLs", () => {
    reject(createLessonSchema, {
      ...lesson,
      subLessons: [{
        title: "Video",
        videos: [{
          title: "Invalid",
          youtubeUrl: "javascript:alert(1)",
        }],
      }],
    });
  });

  it("rejects unsafe nested PDF URLs", () => {
    reject(createLessonSchema, {
      ...lesson,
      subLessons: [{
        title: "PDF",
        pdfs: [{
          title: "Invalid",
          pdfUrl: "file:///test.pdf",
        }],
      }],
    });
  });

  it("rejects oversized lesson content", () => {
    reject(createLessonSchema, {
      ...lesson,
      sections: [{
        heading: "Test",
        text: "a".repeat(100001),
      }],
    });
  });

  it("rejects invalid duration and order", () => {
    reject(createLessonSchema, {
      ...lesson,
      durationMinutes: 0,
    });

    reject(createLessonSchema, {
      ...lesson,
      order: 1001,
    });
  });

  it("accepts a valid lesson update", () => {
    expect(updateLessonSchema.parse({
      id: "lesson-1",
      title: "Updated lesson",
    }).id).toBe("lesson-1");
  });
});

describe("Paper validation", () => {
  it.each(["", null, undefined])(
    "normalizes an optional year: %s",
    (year) => {
      expect(createPaperSchema.parse({
        ...paper,
        year,
      }).year).toBeUndefined();
    },
  );

  it("accepts a numeric year string", () => {
    expect(createPaperSchema.parse({
      ...paper,
      year: "2026",
    }).year).toBe(2026);
  });

  it("rejects invalid years and URLs", () => {
    reject(createPaperSchema, { ...paper, year: 1800 });
    reject(createPaperSchema, { ...paper, year: 2101 });

    reject(createPaperSchema, {
      ...paper,
      driveUrl: "javascript:alert(1)",
    });
  });

  it("accepts a valid paper update", () => {
    expect(updatePaperSchema.parse({
      ...paper,
      id: "paper-1",
    }).id).toBe("paper-1");
  });
});

describe("Quiz validation", () => {
  it("applies quiz and question defaults", () => {
    const result = createQuizSchema.parse(quiz);

    expect(result.durationMinutes).toBe(10);
    expect(result.passingScore).toBe(70);
    expect(result.questions[0].type).toBe("single");
    expect(result.questions[0].explanation).toBe("");
  });

  it("rejects duplicate option IDs", () => {
    reject(createQuizSchema, {
      ...quiz,
      questions: [{
        ...question,
        options: [
          { id: 1, text: "A" },
          { id: 1, text: "B" },
        ],
        correctAnswers: [1],
      }],
    });
  });

  it("rejects duplicate correct answers", () => {
    reject(createQuizSchema, {
      ...quiz,
      questions: [{
        ...question,
        type: "multiple",
        correctAnswers: [2, 2],
      }],
    });
  });

  it("rejects answers referencing nonexistent options", () => {
    reject(createQuizSchema, {
      ...quiz,
      questions: [{
        ...question,
        correctAnswers: [99],
      }],
    });
  });

  it("rejects multiple answers for a single-answer question", () => {
    reject(createQuizSchema, {
      ...quiz,
      questions: [{
        ...question,
        type: "single",
        correctAnswers: [1, 2],
      }],
    });
  });

  it("accepts valid multiple-answer questions", () => {
    const result = createQuizSchema.parse({
      ...quiz,
      questions: [{
        ...question,
        type: "multiple",
        correctAnswers: [1, 2],
      }],
    });

    expect(result.questions[0].correctAnswers)
      .toEqual([1, 2]);
  });

  it("rejects empty quizzes and invalid passing scores", () => {
    reject(createQuizSchema, {
      ...quiz,
      questions: [],
    });

    reject(createQuizSchema, {
      ...quiz,
      passingScore: 101,
    });
  });

  it("accepts valid quiz updates", () => {
    expect(updateQuizSchema.parse({
      ...quiz,
      id: "quiz-1",
    }).id).toBe("quiz-1");
  });
});

describe("Assignment and progress validation", () => {
  const submission = {
    itemId: "item-1",
    content: "My assignment",
  };

  it.each(["", null, undefined])(
    "normalizes optional attachment: %s",
    (attachmentUrl) => {
      expect(createSubmissionSchema.parse({
        ...submission,
        attachmentUrl,
      }).attachmentUrl).toBeUndefined();
    },
  );

  it("accepts a safe attachment URL", () => {
    expect(createSubmissionSchema.parse({
      ...submission,
      attachmentUrl: "https://example.com/file.pdf",
    }).attachmentUrl).toBe("https://example.com/file.pdf");
  });

  it("rejects unsafe or oversized submissions", () => {
    reject(createSubmissionSchema, {
      ...submission,
      content: " ",
    });

    reject(createSubmissionSchema, {
      ...submission,
      content: "a".repeat(20001),
    });

    reject(createSubmissionSchema, {
      ...submission,
      attachmentUrl: "javascript:alert(1)",
    });
  });

  it("accepts valid grading data", () => {
    expect(gradeSubmissionSchema.parse({
      id: "submission-1",
      score: 80,
      feedback: " Good work ",
    }).feedback).toBe("Good work");
  });

  it("rejects invalid scores", () => {
    for (const score of [-1, 2.5, "80", 2147483648]) {
      reject(gradeSubmissionSchema, {
        id: "submission-1",
        score,
        feedback: "",
      });
    }
  });

  it("validates lesson progress identifiers", () => {
    expect(lessonProgressSchema.parse({
      lessonId: "lesson-1",
    }).lessonId).toBe("lesson-1");

    reject(lessonProgressSchema, { lessonId: "" });

    reject(lessonProgressSchema, {
      lessonId: "lesson-1",
      userId: "other-user",
    });
  });
});

describe("Classroom validation", () => {
  it.each(["", null, undefined])(
    "normalizes optional meeting URL: %s",
    (meetingUrl) => {
      expect(createClassroomSchema.parse({
        ...classroom,
        meetingUrl,
      }).meetingUrl).toBeUndefined();
    },
  );

  it("accepts a valid meeting URL", () => {
    expect(createClassroomSchema.parse({
      ...classroom,
      meetingUrl: "https://meet.google.com/test",
    }).meetingUrl).toBe("https://meet.google.com/test");
  });

  it("rejects invalid classroom data", () => {
    reject(createClassroomSchema, {
      ...classroom,
      kind: "UNKNOWN",
    });

    reject(createClassroomSchema, {
      ...classroom,
      grade: 14,
    });

    reject(createClassroomSchema, {
      ...classroom,
      maxPoints: 1001,
    });

    reject(createClassroomSchema, {
      ...classroom,
      meetingUrl: "javascript:alert(1)",
    });
  });

  it("accepts valid classroom updates", () => {
    expect(updateClassroomSchema.parse({
      ...classroom,
      id: "class-1",
    }).id).toBe("class-1");
  });
});

describe("Quiz submission validation", () => {
  const submission = {
    quizId: "quiz-1",
    answers: { "question-1": [1, 2] },
  };

  it("applies default time spent", () => {
    expect(quizSubmissionSchema.parse(submission)
      .timeSpentSeconds).toBe(0);
  });

  it("accepts a valid time spent value", () => {
    expect(quizSubmissionSchema.parse({
      ...submission,
      timeSpentSeconds: 60,
    }).timeSpentSeconds).toBe(60);
  });

  it("rejects too many questions", () => {
    const answers = Object.fromEntries(
      Array.from({ length: 201 }, (_, i) => [
        `question-${i}`,
        [1],
      ]),
    );

    reject(quizSubmissionSchema, {
      ...submission,
      answers,
    });
  });

  it("rejects too many answers for one question", () => {
    reject(quizSubmissionSchema, {
      ...submission,
      answers: {
        "question-1": Array(21).fill(1),
      },
    });
  });

  it("rejects invalid answer IDs", () => {
    reject(quizSubmissionSchema, {
      ...submission,
      answers: { "question-1": [-1] },
    });

    reject(quizSubmissionSchema, {
      ...submission,
      answers: { "question-1": ["1"] },
    });
  });

  it("rejects invalid time spent", () => {
    reject(quizSubmissionSchema, {
      ...submission,
      timeSpentSeconds: -1,
    });

    reject(quizSubmissionSchema, {
      ...submission,
      timeSpentSeconds: 86401,
    });
  });
});