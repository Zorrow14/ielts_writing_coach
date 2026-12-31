/**
 * POST /api/prompts/task2/read: reads a Task 2 question the learner pasted
 * into a draft for them to check: the type, the parts an essay must answer,
 * and whether their own view is required (lib/task2/read.ts).
 *
 * Nothing is written to the database and the text is not logged: only what
 * the learner confirms is saved, by POST /api/prompts/task2/custom.
 *
 * Spends one "extract" allowance (reading something the learner brought, as
 * for an uploaded image: the daily, burst and global request caps), claimed
 * after the text's length is checked and before Gemini.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { RequestLog, errorResponse } from "@/lib/log";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure, readBody } from "@/lib/route-helpers";
import { questionTextProblems } from "@/lib/task2/custom";
import { NotEssayQuestionError, readQuestion } from "@/lib/task2/read";

export const maxDuration = 60;

const requestSchema = z.object({ questionText: z.string() });

export async function POST(request: Request) {
  const log = new RequestLog("/api/prompts/task2/read", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, requestSchema, "Paste your question first.");
    if (!body.ok) return body.response;
    const { questionText } = body.data;
    const problems = questionTextProblems(questionText);
    if (problems.length > 0) {
      return errorResponse(log, 400, problems[0], { errorKind: "validation", detail: "question length" });
    }

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "extract", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const { subtype, parts, positionRequired } = await readQuestion(questionText);
    log.note("question_read", { subtype, parts: parts.length });

    return log.finish(Response.json({ subtype, parts, positionRequired, usage: clientUsage(allowance) }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    if (error instanceof NotEssayQuestionError) {
      return errorResponse(
        log,
        422,
        "That does not look like a Task 2 essay question. Paste the whole question, including what it asks you to do. If it is one, choose “Fill it in myself”.",
        { errorKind: "not_essay_question" },
      );
    }
    const gemini = geminiFailure(log, error, "read your question");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not read your question. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
