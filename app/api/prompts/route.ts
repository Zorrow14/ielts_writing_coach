/**
 * POST /api/prompts: generates a new Task 1 visual prompt (plan: "Task 1
 * visuals"). Gemini writes the chart spec; code validates it (repair loop in
 * lib/task1/generator.ts), computes the key features, and writes the task
 * instruction from a fixed template. Spends one "visual" allowance.
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { insertTask1Prompt, recentTopics } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { clientUsage, consumeDailyAllowance } from "@/lib/rate-limit";
import { geminiFailure, readBody } from "@/lib/route-helpers";
import { VisualRejectedError, generateCharts } from "@/lib/task1/generator";
import { CHART_SUBTYPES, keyFeatures, task1Question } from "@/lib/task1/spec";

export const maxDuration = 60;

const requestSchema = z.object({
  subtype: z.enum([...CHART_SUBTYPES, "random"]),
  topic: z.string().trim().max(60).optional(),
});

export async function POST(request: Request) {
  const log = new RequestLog("/api/prompts", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, requestSchema, "Choose a chart type, and keep the topic under 60 characters.");
    if (!body.ok) return body.response;

    const allowance = await dbCall("consumeDailyAllowance", () =>
      consumeDailyAllowance(userId, "visual", { role: current.user.role }),
    );
    if (!allowance.allowed) {
      return errorResponse(log, 429, allowance.message, { errorKind: `quota_${allowance.limit}` });
    }

    const avoidTopics = await dbCall("recentTopics", () => recentTopics(userId));
    const subtype =
      body.data.subtype === "random"
        ? CHART_SUBTYPES[Math.floor(Math.random() * CHART_SUBTYPES.length)]
        : body.data.subtype;

    const generated = await generateCharts({
      subtype,
      topic: body.data.topic || null,
      avoidTopics,
    });
    const answerKey = { keyFeatures: keyFeatures(generated.specs) };
    const questionText = task1Question(generated.description);

    const promptId = await dbCall("insertTask1Prompt", () =>
      insertTask1Prompt(userId, {
        subtype,
        topic: generated.topic,
        questionText,
        specs: generated.specs,
        answerKey,
      }),
    );
    log.note("prompt_generated", { subtype, repairs: generated.repairs });

    return log.finish(
      Response.json({
        promptId,
        subtype,
        topic: generated.topic,
        questionText,
        specs: generated.specs,
        usage: clientUsage(allowance),
      }),
    );
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    if (error instanceof VisualRejectedError) {
      return errorResponse(log, 502, "The chart generator could not produce a valid chart this time. Try again.", {
        errorKind: "visual_rejected",
        detail: `${error.problems.length} problems after repairs`,
      });
    }
    const gemini = geminiFailure(log, error, "make a new chart");
    if (gemini) return gemini;
    return errorResponse(log, 502, "Could not make a new chart. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
