/**
 * POST /api/prompts/task2/custom: saves the learner's own Task 2 question
 * with the type, parts and "my own view is required" they confirmed, whether
 * those were read by /api/prompts/task2/read or typed by hand.
 *
 * The question text is stored exactly as sent: not trimmed, and never given
 * the generated questions' template lines. The answer key carries
 * `origin: "custom"`. The prompt belongs to the learner, never to the shared
 * library.
 *
 * No Gemini call and no allowance.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { insertTask2Prompt } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { readBody } from "@/lib/route-helpers";
import { customAnswerKey, customTopic, validateCustom } from "@/lib/task2/custom";
import { TASK2_TYPES } from "@/lib/task2/spec";

/** Shape only; the lengths and counts are validateCustom's, so the form and the route agree. */
const requestSchema = z.object({
  questionText: z.string(),
  subtype: z.enum(TASK2_TYPES),
  parts: z.array(z.string()),
  positionRequired: z.boolean(),
});

export async function POST(request: Request) {
  const log = new RequestLog("/api/prompts/task2/custom", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, requestSchema, "Choose an essay type and list what the question asks.");
    if (!body.ok) return body.response;
    const draft = body.data;
    const problems = validateCustom(draft);
    if (problems.length > 0) {
      return errorResponse(log, 400, problems[0], {
        errorKind: "validation",
        detail: `${problems.length} question problems`,
        extra: { problems },
      });
    }

    const answerKey = customAnswerKey(draft);
    const promptId = await dbCall("insertTask2Prompt", () =>
      insertTask2Prompt(userId, {
        subtype: draft.subtype,
        topic: customTopic(draft.questionText, draft.subtype),
        questionText: draft.questionText,
        answerKey,
      }),
    );
    log.note("custom_question_saved", { subtype: draft.subtype, parts: answerKey.parts.length });

    return log.finish(Response.json({ promptId }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not save your question. Try again.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
