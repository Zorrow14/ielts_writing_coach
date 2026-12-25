/**
 * POST /api/attempts/[id]/retarget { targetBand }: coaching again for a marked
 * answer at a new target band. Only pass 3 runs. Since Phase 8 the result is
 * a NEW evaluation row (saveRecoach) whose scores are copied in SQL from the
 * newest evaluation, so the criterion bands and the task band cannot change,
 * and the earlier coaching stays on record to compare against.
 *
 * It is a new Gemini call the user asked for, so it spends one "mark"
 * allowance (the first coaching through /coach is paid for by the marking).
 * It is cheaper than a re-mark in model calls: one coaching call, against a
 * re-mark's evidence and scoring passes plus its coaching.
 *
 * Order (tests/structure/stage4-limits-admin.test.ts and writing-routes):
 * session, then the re-analysis claim (so a double click cannot spend twice),
 * then the allowance, then Gemini. Every exit after the claim releases it;
 * nothing is written before the model answers, so a failure leaves no trace.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import {
  claimReanalysis,
  getAttempt,
  getPrompt,
  latestEvaluation,
  releaseMarking,
  saveRecoach,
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
  let claimed: { userId: string; attemptId: string } | null = null;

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
    if (evaluation.coaching.status !== "ready") {
      return errorResponse(log, 409, "The feedback for this marking is still being written. It will appear shortly.", {
        errorKind: "coaching_in_progress",
        extra: { inProgress: true },
      });
    }
    if (Number(evaluation.coaching.targetBand) === Number(targetBand)) {
      return log.finish(Response.json({ status: "ready" }));
    }

    const won = await dbCall("claimReanalysis", () => claimReanalysis(userId, id));
    if (!won) {
      return errorResponse(log, 409, "This answer is already being analysed. Wait for it to finish.", {
        errorKind: "reanalysis_in_progress",
        extra: { inProgress: true },
      });
    }
    claimed = { userId, attemptId: id };

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "mark", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      await dbCall("releaseMarking", () => releaseMarking(userId, id, false));
      claimed = null;
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const prompt = await dbCall("getPrompt", () => getPrompt(userId, attempt.promptId));
    if (!prompt) {
      await dbCall("releaseMarking", () => releaseMarking(userId, id, false));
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

    // One transaction: the copied row, mistakes, vocabulary, the attempt's target, and the claim cleared.
    const evaluationId = await dbCall("saveRecoach", () =>
      saveRecoach(userId, { sourceEvaluationId: evaluation.id, attemptId: id, targetBand, model, coaching }),
    );
    claimed = null;
    if (!evaluationId) return notFound(log);
    log.note("recoached", { from: evaluation.coaching.targetBand, to: targetBand });

    return log.finish(Response.json({ status: "ready", evaluationId, usage: clientUsage(allowance) }));
  } catch (error) {
    if (claimed) {
      const { userId, attemptId } = claimed;
      try {
        await releaseMarking(userId, attemptId, false);
      } catch {
        // The claim expires on its own after CLAIM_TIMEOUT_SEC.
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
