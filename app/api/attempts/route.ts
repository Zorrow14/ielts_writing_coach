/**
 * POST /api/attempts: starts writing on a prompt, in practice or exam mode,
 * or ({ rewriteOf }) rewrites a submitted answer: a practice attempt on the
 * same prompt with that answer as its draft (Phase 5, rewrite and compare).
 * The attempt copies the user's default target band; Task 1 gets 20 minutes
 * and Task 2 40, by the prompt's task. (A full test's attempts are made by
 * /api/tests instead, under one 60-minute clock.)
 */
import * as z from "zod";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { createAttempt, createRewrite } from "@/lib/db/writing";
import { RequestLog, errorResponse } from "@/lib/log";
import { notFound, readBody } from "@/lib/route-helpers";
import { TASK1_TIME_LIMIT_SEC } from "@/lib/task1/spec";
import { TASK2_TIME_LIMIT_SEC } from "@/lib/task2/spec";

const requestSchema = z.union([
  z.object({ promptId: z.uuid(), mode: z.enum(["practice", "exam"]) }),
  z.object({ rewriteOf: z.uuid() }),
]);

const TIME_LIMITS = { task1: TASK1_TIME_LIMIT_SEC, task2: TASK2_TIME_LIMIT_SEC } as const;

export async function POST(request: Request) {
  const log = new RequestLog("/api/attempts", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const body = await readBody(request, log, requestSchema, "Choose practice or exam mode for a prompt.");
    if (!body.ok) return body.response;
    const data = body.data;

    if ("rewriteOf" in data) {
      const rewriteId = await dbCall("createRewrite", () =>
        createRewrite(userId, { sourceAttemptId: data.rewriteOf, timeLimits: TIME_LIMITS }),
      );
      if (!rewriteId) return notFound(log, "That answer");
      return log.finish(Response.json({ attemptId: rewriteId }, { status: 201 }));
    }

    const attemptId = await dbCall("createAttempt", () =>
      createAttempt(userId, { promptId: data.promptId, mode: data.mode, timeLimits: TIME_LIMITS }),
    );
    if (!attemptId) return notFound(log, "That prompt");

    return log.finish(Response.json({ attemptId }, { status: 201 }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not start the attempt. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
