/**
 * POST /api/attempts/[id]/remark: marks a marked answer again (Phase 8).
 * Passes 0 to 2 run on the saved final_text against the stored prompt and
 * spec, exactly as /mark does, and the result is a NEW evaluation row: the
 * earlier ones are never changed. The page then calls /coach for pass 3 on
 * the new row, which this request has paid for, as a first marking does.
 *
 * Order (tests/structure/stage4-limits-admin.test.ts and writing-routes):
 * session, then the re-analysis claim (so a double click cannot spend twice),
 * then the daily allowance, then Gemini. Every exit after the claim releases
 * it and leaves the attempt marked, because its earlier evaluations stand.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { claimReanalysis, getAttempt, getPrompt, releaseMarking, saveEvaluation } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { markTask1 } from "@/lib/marking/task1";
import { markTask2 } from "@/lib/marking/task2";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure, isUuid, notFound } from "@/lib/route-helpers";

export const maxDuration = 60;

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]/remark", "POST");
  let claimed: { userId: string; attemptId: string } | null = null;

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const attempt = await dbCall("claimReanalysis", () => claimReanalysis(userId, id));
    if (!attempt) {
      const existing = await dbCall("getAttempt", () => getAttempt(userId, id));
      if (!existing) return notFound(log);
      if (existing.status !== "marked") {
        return errorResponse(log, 409, "Only a marked answer can be marked again.", { errorKind: "not_marked" });
      }
      return errorResponse(log, 409, "This answer is already being analysed. Wait for it to finish.", {
        errorKind: "reanalysis_in_progress",
        extra: { inProgress: true },
      });
    }
    claimed = { userId, attemptId: id };

    const prompt = await dbCall("getPrompt", () => getPrompt(userId, attempt.promptId));
    if (!prompt || attempt.finalText === null) {
      await dbCall("releaseMarking", () => releaseMarking(userId, id, false));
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

    // Inserts a new row and clears the claim; the attempt stays marked.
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
    if (!evaluationId) return notFound(log);
    log.note("remarked", { task: prompt.taskType, taskBand: result.taskBand, caps: result.capsApplied.length });

    return log.finish(
      Response.json({ status: "marked", evaluationId, taskBand: result.taskBand, usage: clientUsage(allowance) }),
    );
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
    const gemini = geminiFailure(log, error, "mark your answer again");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not mark your answer again. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
