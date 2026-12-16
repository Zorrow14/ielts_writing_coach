/**
 * POST /api/tests/[id]/submit: hands in both tasks of a full test from their
 * saved drafts (the page saves both first). Called by the Submit button, when
 * the clock reaches zero, and by the results page for a test whose time ran
 * out with the tab closed. Safe to repeat. Marking is separate (/mark, per
 * attempt), as for a single task.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { submitFullTest } from "@/lib/db/full-tests";
import { RequestLog, errorResponse } from "@/lib/log";
import { isUuid, notFound } from "@/lib/route-helpers";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/tests/[id]/submit", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const outcome = await dbCall("submitFullTest", () => submitFullTest(userId, id));
    if (!outcome) return notFound(log);
    return log.finish(Response.json(outcome));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not hand in the test. Your drafts are saved; try again.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
