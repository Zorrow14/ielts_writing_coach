/**
 * POST /api/attempts/[id]/coach: pass 3 (coaching, target-aware) for the
 * attempt's newest evaluation. Feeds the mistakes list and the vocabulary
 * notebook.
 *
 * It spends no daily allowance: it belongs to a marking that already did, and
 * the claim on evaluations.coaching lets it run once per evaluation (a failed
 * run goes back to pending and can be asked for again).
 */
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
import { coachTask1 } from "@/lib/marking/task1";
import { coachTask2 } from "@/lib/marking/task2";
import { geminiFailure, isUuid, notFound } from "@/lib/route-helpers";

export const maxDuration = 60;

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const log = new RequestLog("/api/attempts/[id]/coach", "POST");
  let claimed: { userId: string; evaluationId: string } | null = null;

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const { id } = await context.params;
    if (!isUuid(id)) return notFound(log);

    const [attempt, evaluation] = await Promise.all([
      dbCall("getAttempt", () => getAttempt(userId, id)),
      dbCall("latestEvaluation", () => latestEvaluation(userId, id)),
    ]);
    if (!attempt || attempt.finalText === null) return notFound(log);
    if (!evaluation) {
      return errorResponse(log, 409, "This answer has not been marked yet.", { errorKind: "not_marked" });
    }
    if (evaluation.coaching.status === "ready") return log.finish(Response.json({ status: "ready" }));

    const won = await dbCall("claimCoaching", () => claimCoaching(userId, evaluation.id));
    if (!won) {
      return errorResponse(log, 409, "Feedback is already being written. It will appear here shortly.", {
        errorKind: "coaching_in_progress",
        extra: { inProgress: true },
      });
    }
    claimed = { userId, evaluationId: evaluation.id };

    const prompt = await dbCall("getPrompt", () => getPrompt(userId, attempt.promptId));
    if (!prompt) {
      await dbCall("releaseCoaching", () => releaseCoaching(userId, evaluation.id));
      claimed = null;
      return notFound(log, "The prompt for this answer");
    }

    const { coaching, model } =
      prompt.taskType === "task2"
        ? await coachTask2({
            targetBand: attempt.targetBand,
            question: prompt.questionText,
            parts: prompt.answerKey.parts ?? [],
            essay: attempt.finalText,
            criteria: evaluation.criteria,
          })
        : await coachTask1({
            targetBand: attempt.targetBand,
            question: prompt.questionText,
            specs: prompt.specs,
            essay: attempt.finalText,
            criteria: evaluation.criteria,
          });

    await dbCall("saveCoaching", () =>
      saveCoaching(userId, {
        evaluationId: evaluation.id,
        attemptId: id,
        targetBand: attempt.targetBand,
        model,
        coaching,
      }),
    );
    claimed = null;
    log.note("coached", { corrections: coaching.corrections.length, vocabulary: coaching.vocabulary.length });

    return log.finish(Response.json({ status: "ready" }));
  } catch (error) {
    if (claimed) {
      const { userId, evaluationId } = claimed;
      try {
        await releaseCoaching(userId, evaluationId);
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
