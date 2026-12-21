import { NextResponse } from 'next/server';
import { requireUser, apiError } from '@/server/auth/authorization';
import { writeAdminAuditEvent } from '@/server/audit/audit';
import { idSchema } from "@/server/validation/schemas";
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
  return Number.parseInt(String(value), 10);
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

type AdminDeleteRouteOptions = {
  missingIdMessage: string;
  auditAction: string;
  resourceType: string;
  deleteRecord: (id: string) => Promise<unknown>;
  logMessage: string;
  responseMessage: string;
};

/**
 * Handle the shared authorization, validation, audit, and response flow for admin deletes.
 */
export async function handleAdminDeleteRequest(
  request: Request,
  options: AdminDeleteRouteOptions
) {
  try {
    const actor = await requireAdminActor();
// T3.4: Validate query parameters before database operations.
const rawId = new URL(request.url)
  .searchParams.get("id");

const validation = idSchema.safeParse(rawId);

if (!validation.success) {
  return NextResponse.json(
    {
      error: rawId
        ? "Invalid resource ID"
        : options.missingIdMessage,
    },
    { status: 400 },
  );
}

const id = validation.data;

    await options.deleteRecord(id);
    await writeAdminAuditEvent(
      actor.id,
      options.auditAction,
      options.resourceType,
      id
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAdminRouteError(
      error,
      options.logMessage,
      options.responseMessage
    );
  }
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
