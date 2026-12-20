import { NextResponse } from 'next/server';
import { requireUser, apiError } from '@/server/auth/authorization';

/**
 * Require an authenticated administrator.
 */
export async function requireAdminActor() {
  return requireUser('ADMIN');
}

/**
 * Convert a value to an integer using base 10.
 */
export function parseAdminInteger(value: unknown): number {
  return parseInt(String(value), 10);
}

/**
 * Normalize the medium value.
 * Only SINHALA is treated as Sinhala; all other values default to ENGLISH.
 */
export function normalizeAdminMedium(
  medium: string
): 'SINHALA' | 'ENGLISH' {
  return medium === 'SINHALA' ? 'SINHALA' : 'ENGLISH';
}

/**
 * Handle errors consistently across admin API routes.
 * Authentication and authorization errors retain their original responses.
 */
export function handleAdminRouteError(
  error: unknown,
  logMessage: string,
  responseMessage: string
) {
  const authError = apiError(error);

  if (authError) {
    return authError;
  }

  console.error(logMessage);

  return NextResponse.json(
    { error: responseMessage },
    { status: 500 }
  );
}

/**
 * Build nested quiz question creation data.
 * Shared by quiz POST and PUT operations.
 */
export function buildQuizQuestionsData(questions: any[]) {
  return questions.map((q: any) => ({
    text: q.text,
    type: q.type || 'single',
    options: q.options,
    correctAnswers: q.correctAnswers,
    explanation: q.explanation || '',
  }));
}

/**
 * Build nested sub-lesson, video and PDF creation data.
 * Shared by lesson POST and PUT operations.
 */
export function buildSubLessonsData(subLessons: any[]) {
  return subLessons.map((sl: any) => ({
    title: sl.title,
    content: sl.content,
    order: sl.order || 1,
    videos: {
      create: (sl.videos || []).map(
        (v: any, vIdx: number) => ({
          title: v.title,
          youtubeUrl: v.youtubeUrl,
          order: v.order || vIdx + 1,
        })
      ),
    },
    pdfs: {
      create: (sl.pdfs || []).map(
        (p: any, pIdx: number) => ({
          title: p.title,
          pdfUrl: p.pdfUrl,
          order: p.order || pIdx + 1,
        })
      ),
    },
  }));
}
