import { z } from "zod";

// T3.3: Shared identifier validation.
export const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(128);

// T3.3: Accept integers and numeric form strings.
export function integerSchema(
  min: number,
  max: number,
) {
  return z.preprocess(
    (value) =>
      typeof value === "string" &&
      /^-?\d+$/.test(value.trim())
        ? Number(value)
        : value,
    z.number().int().min(min).max(max),
  );
}

// T3.3: Allowed teaching mediums.
export const mediumSchema = z.enum([
  "ENGLISH",
  "SINHALA",
]);

export const titleSchema = z
  .string()
  .trim()
  .min(1)
  .max(200);

export const descriptionSchema = z
  .string()
  .trim()
  .min(1)
  .max(10000);

// T3.4: Allow only HTTP and HTTPS URLs.
export const safeUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine(
    (value) => {
      try {
        const url = new URL(value);

        return (
          (url.protocol === "http:" ||
            url.protocol === "https:") &&
          !url.username &&
          !url.password
        );
      } catch {
        return false;
      }
    },
    {
      message: "Only HTTP and HTTPS URLs are allowed",
    },
  );

// T3.3: Course input validation.
const courseFields = {
  title: titleSchema,
  grade: integerSchema(6, 13),
  medium: mediumSchema.default("ENGLISH"),
  category: z.enum([
  "Programming",
  "Web Development",
  "Networking",
  "Hardware & Systems",
  "Cybersecurity",
  "Databases",
]),
  description: descriptionSchema,
  iconName: z.string().trim().min(1).max(100),
  bannerGradient: z.string().trim().min(1).max(200),
};

export const createCourseSchema = z
  .object({
    ...courseFields,
    iconName: courseFields.iconName.default("BookOpen"),
    bannerGradient:
      courseFields.bannerGradient.default(
        "from-blue-600 to-cyan-500",
      ),
  })
  .strict();

export const updateCourseSchema = z
  .object({
    ...courseFields,
    id: idSchema,
    iconName: courseFields.iconName.optional(),
    bannerGradient:
      courseFields.bannerGradient.optional(),
  })
  .strict();

  // T3.3 and T3.4: Nested lesson content validation.

const videoSchema = z.object({
  title: titleSchema,
  youtubeUrl: safeUrlSchema,
  order: integerSchema(1, 1000).optional(),
});

const pdfSchema = z.object({
  title: titleSchema,
  pdfUrl: safeUrlSchema,
  order: integerSchema(1, 1000).optional(),
});

const subLessonSchema = z.object({
  title: titleSchema,

  content: z
    .string()
    .max(100000)
    .nullable()
    .optional(),

  order: integerSchema(1, 1000).optional(),

  videos: z
    .array(videoSchema)
    .max(50)
    .optional(),

  pdfs: z
    .array(pdfSchema)
    .max(50)
    .optional(),
});

// T3.3: Validate structured lesson sections.
const sectionSchema = z.object({
  heading: z.string().max(200),
  text: z.string().max(100000),

  codeSnippet: z
    .object({
      language: z.string().trim().min(1).max(50),
      code: z.string().max(50000),
    })
    .optional(),

  tip: z.string().max(5000).optional(),
});

const sectionsSchema = z
  .array(sectionSchema)
  .max(100);

const subLessonsSchema = z
  .array(subLessonSchema)
  .max(100);

export const createLessonSchema = z
  .object({
    moduleId: idSchema,
    title: titleSchema,
    order: integerSchema(1, 1000).default(1),
    durationMinutes: integerSchema(1, 1440).default(15),
    sections: sectionsSchema.default([]),
    subLessons: subLessonsSchema.optional(),
  })
  .strict();

export const updateLessonSchema = z
  .object({
    id: idSchema,
    title: titleSchema,
    order: integerSchema(1, 1000).optional(),
    durationMinutes: integerSchema(1, 1440).optional(),
    sections: sectionsSchema.optional(),
    subLessons: subLessonsSchema.optional(),
  })
  .strict();

  // T3.3 and T3.4: Paper input and URL validation.
const paperFields = {
  title: titleSchema,
  grade: integerSchema(6, 13),
  medium: mediumSchema.default("ENGLISH"),

  year: z.preprocess(
    (value) =>
      value === "" || value === null
        ? undefined
        : value,
    integerSchema(1900, 2100).optional(),
  ),

  driveUrl: safeUrlSchema,

  description: z
    .string()
    .max(10000)
    .nullable()
    .optional(),
};

export const createPaperSchema = z
  .object(paperFields)
  .strict();

export const updatePaperSchema = z
  .object({
    ...paperFields,
    id: idSchema,
  })
  .strict();

  // T3.3: Quiz question and answer validation.
const questionOptionSchema = z.object({
  id: integerSchema(0, 2147483647),
  text: z.string().trim().min(1).max(5000),
});

const questionSchema = z
  .object({
    text: z.string().trim().min(1).max(10000),

    type: z
      .enum(["single", "multiple"])
      .default("single"),

    options: z
      .array(questionOptionSchema)
      .min(2)
      .max(20),

    correctAnswers: z
      .array(integerSchema(0, 2147483647))
      .min(1)
      .max(20),

    explanation: z
      .string()
      .max(10000)
      .default(""),
  })
  .superRefine((question, ctx) => {
    const optionIds = new Set(
      question.options.map((option) => option.id),
    );

    if (optionIds.size !== question.options.length) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Option IDs must be unique",
      });
    }

    const answerIds = new Set(
      question.correctAnswers,
    );

    if (
      answerIds.size !==
      question.correctAnswers.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["correctAnswers"],
        message: "Correct answers must be unique",
      });
    }

    if (
      question.correctAnswers.some(
        (answer) => !optionIds.has(answer),
      )
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["correctAnswers"],
        message:
          "Correct answers must reference valid options",
      });
    }

    if (
      question.type === "single" &&
      question.correctAnswers.length !== 1
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["correctAnswers"],
        message:
          "Single-answer questions require exactly one correct answer",
      });
    }
  });

const quizFields = {
  courseId: idSchema,
  title: titleSchema,
  description: descriptionSchema,
  grade: integerSchema(6, 13),
  medium: mediumSchema.default("ENGLISH"),

  durationMinutes:
    integerSchema(1, 1440).default(10),

  passingScore:
    integerSchema(0, 100).default(70),

  questions: z
    .array(questionSchema)
    .min(1)
    .max(200),
};

export const createQuizSchema = z
  .object(quizFields)
  .strict();

export const updateQuizSchema = z
  .object({
    ...quizFields,
    id: idSchema,
  })
  .strict();

  // T3.3 and T3.4: Assignment submission validation.
export const createSubmissionSchema = z
  .object({
    itemId: idSchema,

    content: z
      .string()
      .max(20000)
      .trim()
      .min(1),

    attachmentUrl: z.preprocess(
      (value) =>
        value === "" || value === null
          ? undefined
          : value,
      safeUrlSchema.optional(),
    ),
  })
  .strict();

// T3.3: Assignment grading validation.
export const gradeSubmissionSchema = z
  .object({
    id: idSchema,

    score: z
      .number()
      .int()
      .min(0)
      .max(2147483647),

    feedback: z
      .string()
      .max(10000)
      .trim(),
  })
  .strict();

// T3.3 and T3.4: Lesson progress validation.
export const lessonProgressSchema = z
  .object({
    lessonId: idSchema,
  })
  .strict();

  // T3.3 and T3.4: Classroom activity validation.
const classroomFields = {
  kind: z.enum([
    "ASSIGNMENT",
    "ANNOUNCEMENT",
    "CLASS",
  ]),

  title: z.string().max(160).trim().min(1),

  description: z
    .string()
    .max(10000)
    .trim()
    .min(1),

  grade: z.number().int().min(6).max(13),

  medium: mediumSchema,

  dueAt: z
    .string()
    .max(50)
    .nullable()
    .optional(),

  endsAt: z
    .string()
    .max(50)
    .nullable()
    .optional(),

  meetingUrl: z.preprocess(
    (value) =>
      value === "" || value === null
        ? undefined
        : value,
    safeUrlSchema.optional(),
  ),

  maxPoints: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional(),
};

export const createClassroomSchema = z
  .object(classroomFields)
  .strict();

export const updateClassroomSchema = z
  .object({
    ...classroomFields,
    id: idSchema,
  })
  .strict();

// T3.3: Quiz submission validation.
export const quizSubmissionSchema = z
  .object({
    quizId: idSchema,

    answers: z
      .record(
        idSchema,
        z.array(
          z.number()
            .int()
            .min(0)
            .max(2147483647),
        ).max(20),
      )
      .refine(
        (answers) =>
          Object.keys(answers).length <= 200,
        {
          message: "Too many quiz answers",
        },
      ),

    timeSpentSeconds: z
      .number()
      .int()
      .min(0)
      .max(86400)
      .default(0),
  })
  .strict();