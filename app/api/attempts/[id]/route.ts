/**
 * PATCH /api/attempts/[id]: autosaves the draft (the editor calls it every few
 * seconds). Only while drafting: a submitted attempt answers 409, so a late
 * autosave can never overwrite the text that was marked.
 *
 * DELETE /api/attempts/[id] { confirm: true } (Phase 8): deletes the caller's
 * attempt; its evaluations, mistakes and full test go with it by cascade. The
 * body must say confirm: true, which only the confirmation dialog sends. Not
 * the caller's attempt: 404, the same as a missing one.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { deleteAttempt } from "@/lib/db/history";
import { saveDraft } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { MAX_TEXT_CHARS, isUuid, notFound, readBody } from "@/lib/route-helpers";


const deleteSchema = z.object({ confirm: z.literal(true) });

const requestSchema = z.object({
  draftText: z.string().max(MAX_TEXT_CHARS),
  timeUsedSec: z.number().int().min(0).max(24 * 3600),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]", "PATCH");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const body = await readBody(request, log, requestSchema, "The draft could not be saved: it is too long.");
    if (!body.ok) return body.response;

    const saved = await dbCall("saveDraft", () => saveDraft(userId, id, body.data));
    if (!saved) {
      return errorResponse(log, 409, "This answer has already been submitted, so the draft was not changed.", {
        errorKind: "not_drafting",
      });
    }
    return log.finish(Response.json({ savedAt: new Date().toISOString() }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not save the draft. Keep writing; it will retry.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]", "DELETE");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const body = await readBody(request, log, deleteSchema, "Confirm the deletion first.");
    if (!body.ok) return body.response;

    const deleted = await dbCall("deleteAttempt", () => deleteAttempt(userId, id));
    if (!deleted) return notFound(log);
    log.note("attempt deleted", {});
    return log.finish(Response.json({ deleted: true }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not delete this attempt. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
