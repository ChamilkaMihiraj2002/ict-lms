
import { NextResponse } from "next/server";
import { prisma } from "@/server/db/prisma";
import {
  ApiError,
  requireUser,
  serverError,
} from "@/server/auth/authorization";
import { gradeQuiz } from "@/features/quizzes/lib/grading";
import type { Question } from "@/types";
import { validateRequest } from "@/server/validation/request";
import { quizSubmissionSchema } from "@/server/validation/schemas";

export async function POST(request: Request) {
  try {
    const user = await requireUser();

    // T3.3: Validate request size and quiz submission.
    const validation = await validateRequest(
      request,
      quizSubmissionSchema,
    );

    if (!validation.success) {
      return validation.response;
    }

    const {
      quizId,
      answers,
      timeSpentSeconds,
    } = validation.data;

    const quiz = await prisma.quiz.findFirst({
      where: {
        id: quizId,
        ...(user.role === "ADMIN"
          ? {}
          : {
              grade: user.grade,
              medium: user.medium,
            }),
      },
      include: {
        questions: true,
      },
    });

    if (!quiz) {
      throw new ApiError(
        "Quiz not found for your class.",
        404,
      );
    }

    let graded;

    try {
      graded = gradeQuiz(
        quiz.questions as unknown as Question[],
        answers,
        quiz.passingScore,
      );
    } catch (e) {
      throw new ApiError((e as Error).message);
    }

    const result = await prisma.quizResult.create({
      data: {
        ...graded,
        details: JSON.parse(
          JSON.stringify(graded.details),
        ),
        quizId: quiz.id,
        userId: user.id,
        timeSpentSeconds,
      },
    });

    return NextResponse.json(
      {
        ...result,
        quizTitle: quiz.title,
        studentName: user.name,
      },
      { status: 201 },
    );
  } catch (error) {
    return serverError(error);
  }
}
