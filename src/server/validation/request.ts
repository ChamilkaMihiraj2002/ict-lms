import { NextResponse } from "next/server";
import { z } from "zod";

// T3.3: Maximum JSON request size (1 MiB).
const MAX_BODY_BYTES = 1024 * 1024;

type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; response: NextResponse };

function rejectRequest(
  message: string,
  status: number,
): ValidationResult<never> {
  return {
    success: false,
    response: NextResponse.json(
      { error: message },
      { status },
    ),
  };
}

// T3.3: Limit request size before parsing JSON.
export async function validateRequest<T>(
  request: Request,
  schema: z.ZodType<T>,
  maxBytes = MAX_BODY_BYTES,
): Promise<ValidationResult<T>> {
  const contentLength = request.headers.get(
    "content-length",
  );

  if (
    contentLength !== null &&
    Number(contentLength) > maxBytes
  ) {
    return rejectRequest("Request body too large", 413);
  }

  if (!request.body) {
    return rejectRequest("Request body is required", 400);
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });

  let totalBytes = 0;
  const chunks: string[] = [];
  let body: unknown;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);

        return rejectRequest(
          "Request body too large",
          413,
        );
      }

      chunks.push(
        decoder.decode(value, { stream: true }),
      );
    }

    chunks.push(decoder.decode());
    body = JSON.parse(chunks.join(""));
  } catch {
    return rejectRequest("Invalid JSON request", 400);
  } finally {
    reader.releaseLock();
  }

  const result = schema.safeParse(body);

  if (!result.success) {
    return {
      success: false,
      response: NextResponse.json(
        {
          error: "Invalid input",
          details: result.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400 },
      ),
    };
  }

  return {
    success: true,
    data: result.data,
  };
}