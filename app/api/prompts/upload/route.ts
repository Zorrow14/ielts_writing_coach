/**
 * POST /api/prompts/upload: saves the Task 1 visual the learner uploaded and
 * then checked or corrected (plan Phase 6). The body is the confirmed draft
 * as JSON: the task sentence and the specs. No image reaches this route.
 *
 * From here an uploaded prompt is like a generated one: the same validators
 * (with the looser upload limits), key features computed by code, and the
 * fixed instruction template. The answer key carries `origin: "upload"`. The
 * prompt belongs to the learner, never to the shared library.
 *
 * No Gemini call and no allowance: the reading was paid for by
 * /api/prompts/extract.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { insertTask1Prompt } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { readBody } from "@/lib/route-helpers";
import { confirmedDraftSchema } from "@/lib/task1/extract";
import { task1Question } from "@/lib/task1/spec";
import { uploadSubtype, uploadTopic, validateUpload, UPLOAD_ORIGIN, type UploadDraft } from "@/lib/task1/upload";
import { task1KeyFeatures, type VisualSpec } from "@/lib/task1/visual";

export async function POST(request: Request) {
  const log = new RequestLog("/api/prompts/upload", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, confirmedDraftSchema, "The visual could not be read. Check the table and try again.");
    if (!body.ok) return body.response;

    const draft: UploadDraft = { description: body.data.description, specs: body.data.specs as VisualSpec[] };
    const problems = validateUpload(draft);
    if (problems.length > 0) {
      return errorResponse(log, 400, "Fix the problems in the table first.", {
        errorKind: "validation",
        detail: `${problems.length} upload problems`,
        extra: { problems },
      });
    }

    const subtype = uploadSubtype(draft.specs);
    const questionText = task1Question(draft.description);
    const promptId = await dbCall("insertTask1Prompt", () =>
      insertTask1Prompt(userId, {
        subtype,
        topic: uploadTopic(draft.specs),
        questionText,
        specs: draft.specs,
        answerKey: { keyFeatures: task1KeyFeatures(draft.specs), origin: UPLOAD_ORIGIN },
      }),
    );
    log.note("upload_saved", { subtype });

    return log.finish(Response.json({ promptId, subtype, questionText, specs: draft.specs }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not save your visual. Try again.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
