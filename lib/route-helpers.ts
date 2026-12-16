/**
 * Small pieces every writing route repeats: reading a JSON body, checking a
 * path id, and turning a Gemini failure into a response the learner can act
 * on. Server-only (it imports lib/gemini's error classes).
 */
import * as z from "zod";
import { GeminiCallError, GeminiOutputError } from "./gemini";
import { errorResponse, type RequestLog } from "./log";

/** Parses the body against `schema`; on failure returns the 400 to send. */
export async function readBody<T extends z.ZodTypeAny>(
  request: Request,
  log: RequestLog,
  schema: T,
  message: string,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: Response }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: errorResponse(log, 400, "Expected a JSON body.", {
        errorKind: "validation",
        detail: "json parse failed",
      }),
    };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: errorResponse(log, 400, message, {
        errorKind: "validation",
        detail: parsed.error.issues[0]?.path.join(".") || "body",
      }),
    };
  }
  return { ok: true, data: parsed.data };
}

const uuid = z.uuid();

/** A malformed id is a 404 like any other unknown id, not a database error. */
export function isUuid(value: string): boolean {
  return uuid.safeParse(value).success;
}

export function notFound(log: RequestLog, what = "That attempt"): Response {
  return errorResponse(log, 404, `${what} was not found.`, { errorKind: "not_found" });
}

/**
 * A Gemini failure as a response, or null when `error` is something else.
 * `doing` finishes "Could not ..." for the learner, e.g. "mark your answer".
 */
export function geminiFailure(log: RequestLog, error: unknown, doing: string): Response | null {
  if (error instanceof GeminiOutputError) {
    return errorResponse(log, 502, `The AI returned something unusable, so we could not ${doing}. Try again.`, {
      errorKind: "gemini_output",
    });
  }
  if (error instanceof GeminiCallError) {
    const status =
      error.kind === "quota" ? 429 : error.kind === "timeout" ? 504 : error.kind === "overloaded" ? 503 : 502;
    const message =
      error.kind === "quota"
        ? "The AI service has hit its own rate limit. Wait a minute and try again."
        : error.kind === "timeout"
          ? `The AI took too long, so we could not ${doing}. Try again.`
          : `Could not reach the AI to ${doing}. Try again in a moment.`;
    return errorResponse(log, status, message, {
      errorKind: `gemini_${error.kind}`,
      detail: `gemini ${error.kind}`,
    });
  }
  return null;
}

/** Far more than any Task 1 or Task 2 answer; stops a runaway paste filling the row. */
export const MAX_TEXT_CHARS = 20_000;
