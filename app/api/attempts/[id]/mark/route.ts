/**
 * POST /api/attempts/[id]/mark: passes 0 to 2 of the marking engine (code
 * checks, evidence against the stored visual for Task 1 or the question's
 * parts checklist for Task 2, target-blind scoring), then
 * code's caps and the task band. Coaching (pass 3) is /coach, a second
 * request, so neither runs into the 60 s function limit.
 *
 * Order matters and is pinned by tests/structure/stage4-limits-admin.test.ts:
 * session, then the attempt claim (so a double click cannot spend twice),
 * then the daily allowance, then Gemini. Every exit after the claim releases
 * it; a Gemini failure leaves the attempt "failed", which can be marked again.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { claimMarking, getAttempt, getPrompt, releaseMarking, saveEvaluation } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { markTask1 } from "@/lib/marking/task1";
import { markTask2 } from "@/lib/marking/task2";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure, isUuid, notFound } from "@/lib/route-helpers";

export const maxDuration = 60;

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]/mark", "POST");
  let claimed: { userId: string; attemptId: string } | null = null;

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const attempt = await dbCall("claimMarking", () => claimMarking(userId, id));
    if (!attempt) {
      const existing = await dbCall("getAttempt", () => getAttempt(userId, id));
      if (!existing) return notFound(log);
      if (existing.status === "marked") return log.finish(Response.json({ status: "marked" }));
      if (existing.status === "drafting") {
        return errorResponse(log, 409, "Submit the answer before it can be marked.", { errorKind: "not_submitted" });
      }
      return errorResponse(log, 409, "This answer is already being marked. The result will appear here shortly.", {
        errorKind: "marking_in_progress",
        extra: { inProgress: true },
      });
    }
    claimed = { userId, attemptId: id };

    const prompt = await dbCall("getPrompt", () => getPrompt(userId, attempt.promptId));
    if (!prompt || attempt.finalText === null) {
      await dbCall("releaseMarking", () => releaseMarking(userId, id, true));
      claimed = null;
      return notFound(log, "The prompt for this answer");
    }

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "mark", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      await dbCall("releaseMarking", () => releaseMarking(userId, id, false));
      claimed = null;
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const result =
      prompt.taskType === "task2"
        ? await markTask2({
            question: prompt.questionText,
            parts: prompt.answerKey.parts ?? [],
            positionRequired: prompt.answerKey.positionRequired ?? false,
            essay: attempt.finalText,
            timeLimitSec: attempt.timeLimitSec,
            timeUsedSec: attempt.timeUsedSec,
          })
        : await markTask1({
            question: prompt.questionText,
            specs: prompt.specs,
            keyFeatures: prompt.answerKey.keyFeatures ?? [],
            essay: attempt.finalText,
            timeLimitSec: attempt.timeLimitSec,
            timeUsedSec: attempt.timeUsedSec,
          });

    const evaluationId = await dbCall("saveEvaluation", () =>
      saveEvaluation(userId, id, {
        rubricVersion: result.rubricVersion,
        textModel: result.model,
        claimCheck: result.claimCheck,
        criteria: result.criteria,
        taskBand: result.taskBand,
        capsApplied: result.capsApplied,
      }),
    );
    claimed = null;
    log.note("marked", { task: prompt.taskType, taskBand: result.taskBand, caps: result.capsApplied.length });

    return log.finish(
      Response.json({ status: "marked", evaluationId, taskBand: result.taskBand, usage: clientUsage(allowance) }),
    );
  } catch (error) {
    if (claimed) {
      const { userId, attemptId } = claimed;
      try {
        await releaseMarking(userId, attemptId, true);
      } catch {
        // The claim expires on its own after CLAIM_TIMEOUT_SEC.
      }
    }
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    const gemini = geminiFailure(log, error, "mark your answer");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not mark your answer. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
