/**
 * One notebook entry: PATCH edits it, DELETE removes it.
 *
 * Both statements carry user_id in their WHERE clause, so another user's id
 * gets a 404 without touching the row; that is the ownership check.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { deleteVocab, updateVocab } from "@/lib/db/vocab";
import { RequestLog, errorResponse } from "@/lib/log";
import { isUuid, notFound, readBody } from "@/lib/route-helpers";
import { vocabInputSchema } from "@/lib/vocab-input";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/vocab/[id]", "PATCH");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log, "That entry");

    const body = await readBody(request, log, vocabInputSchema, "Enter a phrase of up to 120 characters.");
    if (!body.ok) return body.response;

    const result = await dbCall("updateVocab", () => updateVocab(userId, id, body.data));
    if (result === "missing") return notFound(log, "That entry");
    if (result === "duplicate") {
      return errorResponse(log, 409, "Another entry already has that phrase.", { errorKind: "duplicate" });
    }
    return log.finish(Response.json({ status: "updated" }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not save the entry. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/vocab/[id]", "DELETE");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log, "That entry");

    const deleted = await dbCall("deleteVocab", () => deleteVocab(userId, id));
    if (!deleted) return notFound(log, "That entry");
    return log.finish(Response.json({ status: "deleted" }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not delete the entry. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
