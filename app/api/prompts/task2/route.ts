/**
 * POST /api/prompts/task2: generates a new Task 2 essay question (Phase 4).
 * Gemini writes the statement; code checks it (the repair loop shared with
 * Task 1), writes the instruction lines from fixed templates, and derives the
 * parts checklist the marker uses as ground truth (lib/task2/spec.ts).
 * Spends one "visual" allowance: that kind is one prompt generation, Task 1
 * or Task 2 ("new prompts" on the dashboard).
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { insertTask2Prompt, recentTopics } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure, readBody } from "@/lib/route-helpers";
import { VisualRejectedError } from "@/lib/task1/repair";
import { generateTask2 } from "@/lib/task2/generator";
import { TASK2_TYPES } from "@/lib/task2/spec";

export const maxDuration = 60;

const requestSchema = z.object({
  subtype: z.enum([...TASK2_TYPES, "random"]),
  topic: z.string().trim().max(60).optional(),
});

export async function POST(request: Request) {
  const log = new RequestLog("/api/prompts/task2", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, requestSchema, "Choose an essay type, and keep the topic under 60 characters.");
    if (!body.ok) return body.response;

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "visual", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const avoidTopics = await dbCall("recentTopics", () => recentTopics(userId, "task2"));
    const subtype =
      body.data.subtype === "random"
        ? TASK2_TYPES[Math.floor(Math.random() * TASK2_TYPES.length)]
        : body.data.subtype;

    const generated = await generateTask2({ type: subtype, topic: body.data.topic || null, avoidTopics });

    const promptId = await dbCall("insertTask2Prompt", () =>
      insertTask2Prompt(userId, {
        subtype,
        topic: generated.topic,
        questionText: generated.questionText,
        answerKey: generated.answerKey,
      }),
    );
    log.note("prompt_generated", { subtype, repairs: generated.repairs });

    return log.finish(
      Response.json({
        promptId,
        subtype,
        topic: generated.topic,
        questionText: generated.questionText,
        parts: generated.answerKey.parts,
        usage: clientUsage(allowance),
      }),
    );
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    if (error instanceof VisualRejectedError) {
      return errorResponse(log, 502, "The generator could not produce a valid question this time. Try again.", {
        errorKind: "question_rejected",
        detail: `${error.problems.length} problems after repairs`,
      });
    }
    const gemini = geminiFailure(log, error, "make a new question");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not make a new question. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
