/**
 * POST /api/attempts/[id]/retarget { targetBand }: coaching again for a marked
 * answer at a new target band (Phase 5). Only pass 3 runs. The evaluation's
 * criteria and task band were set target-blind by /mark and are not touched,
 * so the same essay keeps the same scores at every target.
 *
 * Unlike the first coaching (/coach, paid for by the marking), this is a new
 * Gemini call the user asked for, so it spends one "mark" allowance.
 *
 * Order (tests/structure/stage4-limits-admin.test.ts and writing-routes):
 * session, then the coaching claim (so a double click cannot spend twice),
 * then the allowance, then Gemini. Every exit after the claim releases it,
 * which puts the previous coaching back.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import {
  claimCoaching,
  getAttempt,
  getPrompt,
  latestEvaluation,
  releaseCoaching,
  saveCoaching,
} from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { TARGET_BANDS } from "@/lib/marking/bands";
import { coachTask1 } from "@/lib/marking/task1";
import { coachTask2 } from "@/lib/marking/task2";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure, isUuid, notFound, readBody } from "@/lib/route-helpers";

export const maxDuration = 60;

const requestSchema = z.object({ targetBand: z.enum(TARGET_BANDS) });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]/retarget", "POST");
  let claimed: { userId: string; evaluationId: string } | null = null;

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const body = await readBody(request, log, requestSchema, "Choose a target band of 7, 7.5, 8 or 9.");
    if (!body.ok) return body.response;
    const targetBand = body.data.targetBand;

    const [attempt, evaluation] = await Promise.all([
      dbCall("getAttempt", () => getAttempt(userId, id)),
      dbCall("latestEvaluation", () => latestEvaluation(userId, id)),
    ]);
    if (!attempt || attempt.finalText === null) return notFound(log);
    if (!evaluation) {
      return errorResponse(log, 409, "This answer has not been marked yet.", { errorKind: "not_marked" });
    }
    if (evaluation.coaching.status === "ready" && Number(evaluation.coaching.targetBand) === Number(targetBand)) {
      return log.finish(Response.json({ status: "ready" }));
    }

    const won = await dbCall("claimCoaching", () => claimCoaching(userId, evaluation.id, targetBand));
    if (!won) {
      return errorResponse(log, 409, "Feedback is already being written. It will appear here shortly.", {
        errorKind: "coaching_in_progress",
        extra: { inProgress: true },
      });
    }
    claimed = { userId, evaluationId: evaluation.id };

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "mark", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      await dbCall("releaseCoaching", () => releaseCoaching(userId, evaluation.id));
      claimed = null;
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const prompt = await dbCall("getPrompt", () => getPrompt(userId, attempt.promptId));
    if (!prompt) {
      await dbCall("releaseCoaching", () => releaseCoaching(userId, evaluation.id));
      claimed = null;
      return notFound(log, "The prompt for this answer");
    }

    const { coaching, model } =
      prompt.taskType === "task2"
        ? await coachTask2({
            targetBand,
            question: prompt.questionText,
            parts: prompt.answerKey.parts ?? [],
            essay: attempt.finalText,
            criteria: evaluation.criteria,
          })
        : await coachTask1({
            targetBand,
            question: prompt.questionText,
            specs: prompt.specs,
            essay: attempt.finalText,
            criteria: evaluation.criteria,
          });

    await dbCall("saveCoaching", () =>
      saveCoaching(userId, { evaluationId: evaluation.id, attemptId: id, targetBand, model, coaching }),
    );
    claimed = null;
    log.note("recoached", { from: attempt.targetBand, to: targetBand });

    return log.finish(Response.json({ status: "ready", usage: clientUsage(allowance) }));
  } catch (error) {
    if (claimed) {
      const { userId, evaluationId } = claimed;
      try {
        await releaseCoaching(userId, evaluationId);
      } catch {
        // The claim expires on its own after CLAIM_TIMEOUT_SEC; the previous coaching stays in it.
      }
    }
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    const gemini = geminiFailure(log, error, "write your feedback");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not write your feedback. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
