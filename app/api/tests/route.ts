/**
 * POST /api/tests: starts a full test (Phase 4) from a Task 1 prompt and a
 * Task 2 prompt the learner has just generated (/api/prompts and
 * /api/prompts/task2). Creates both attempts (exam mode) and the full_tests
 * row in one statement; the 60-minute clock starts now. No Gemini call and
 * no allowance: the two prompts already spent theirs.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { createFullTest } from "@/lib/db/full-tests";
import { RequestLog, errorResponse } from "@/lib/log";
import { notFound, readBody } from "@/lib/route-helpers";

const requestSchema = z.object({
  task1PromptId: z.uuid(),
  task2PromptId: z.uuid(),
});

export async function POST(request: Request) {
  const log = new RequestLog("/api/tests", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, requestSchema, "A full test needs a Task 1 and a Task 2 prompt.");
    if (!body.ok) return body.response;

    const testId = await dbCall("createFullTest", () => createFullTest(userId, body.data));
    if (!testId) return notFound(log, "Those prompts");

    return log.finish(Response.json({ testId }, { status: 201 }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not start the full test. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
