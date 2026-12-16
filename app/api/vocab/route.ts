/**
 * POST /api/vocab: adds a phrase to the notebook by hand. 409 when the
 * notebook already holds it (any case).
 *
 * No Gemini call, so no daily allowance: saving a phrase is never rationed
 * (the speaking app's rule). Listing is the /vocab page, which reads the
 * database directly.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { addVocab } from "@/lib/db/vocab";
import { RequestLog, errorResponse } from "@/lib/log";
import { readBody } from "@/lib/route-helpers";
import { vocabInputSchema } from "@/lib/vocab-input";

export async function POST(request: Request) {
  const log = new RequestLog("/api/vocab", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, vocabInputSchema, "Enter a phrase of up to 120 characters.");
    if (!body.ok) return body.response;

    const id = await dbCall("addVocab", () => addVocab(userId, body.data));
    if (!id) {
      return errorResponse(log, 409, "That phrase is already in your notebook.", { errorKind: "duplicate" });
    }
    return log.finish(Response.json({ id }, { status: 201 }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not save the phrase. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
