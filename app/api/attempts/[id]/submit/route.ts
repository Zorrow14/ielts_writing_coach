/**
 * POST /api/attempts/[id]/submit: final text in, drafting -> submitted.
 * Marking is a separate request (/mark), so a slow AI never loses the essay.
 * A repeated submit is not an error: the first one won.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { submitAttempt } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { countWords } from "@/lib/marking/bands";
import { MAX_TEXT_CHARS, isUuid, notFound, readBody } from "@/lib/route-helpers";

const requestSchema = z.object({
  finalText: z.string().max(MAX_TEXT_CHARS),
  timeUsedSec: z.number().int().min(0).max(24 * 3600),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]/submit", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const body = await readBody(request, log, requestSchema, "The answer could not be submitted: it is too long.");
    if (!body.ok) return body.response;
    const finalText = body.data.finalText.trim();
    if (finalText === "") {
      return errorResponse(log, 400, "Write something before you submit.", { errorKind: "validation", detail: "empty" });
    }

    const outcome = await dbCall("submitAttempt", () =>
      submitAttempt(userId, id, {
        finalText,
        wordCount: countWords(finalText),
        timeUsedSec: body.data.timeUsedSec,
      }),
    );
    if (outcome === "missing") return notFound(log);
    return log.finish(Response.json({ status: outcome }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not submit your answer. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
