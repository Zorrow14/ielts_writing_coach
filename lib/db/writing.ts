/**
 * Prompts, attempts, evaluations, mistakes and vocabulary: the writing data.
 *
 * Every exported function takes the caller's userId first and every statement
 * filters by it (tests/structure/security.test.ts). The one widening is
 * reading a prompt: library prompts (user_id null) are readable by everyone.
 *
 * Two claims stop double spending without a lock table:
 *   - attempts.marking_started_at: one marking request at a time per attempt;
 *   - evaluations.coaching.status: pending -> running -> ready, one coaching
 *     run at a time per evaluation.
 * Both treat a claim older than CLAIM_TIMEOUT_SEC as abandoned (a request
 * killed by the platform never clears its own claim).
 */
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb } from "./index";
import { attempts, evaluations, mistakes, prompts, users, vocabNotebook } from "./schema";
import type { KeyFeature } from "../task1/spec";
import type { Task1Subtype, VisualSpec } from "../task1/visual";
import type { Task2AnswerKey, Task2Type } from "../task2/spec";
import type {
  CapApplied,
  CoachingOutput,
  StoredCoaching,
  StoredCriteria,
  StoredEvidence,
} from "../marking/shapes";

/** Longer than Vercel's 60 s function limit, so a live request is never overtaken. */
export const CLAIM_TIMEOUT_SEC = 90;

export type AttemptMode = "practice" | "exam";
export type AttemptStatus = "drafting" | "submitted" | "marked" | "failed";

export type Task1AnswerKey = { keyFeatures: KeyFeature[] };
export type TaskType = "task1" | "task2";
/** prompts.answer_key as read: Task 1 keys hold key features, Task 2 keys hold the parts checklist. */
export type PromptAnswerKey = Partial<Task1AnswerKey> & Partial<Task2AnswerKey>;

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

/** The user's recent topics for one task, newest first, so the generator can avoid them. */
export async function recentTopics(userId: string, taskType: TaskType = "task1", limit = 15): Promise<string[]> {
  const rows = await getDb()
    .select({ topic: prompts.topic })
    .from(prompts)
    .where(and(eq(prompts.userId, userId), eq(prompts.taskType, taskType)))
    .orderBy(desc(prompts.createdAt))
    .limit(limit);
  return rows.map((r) => r.topic).filter((t): t is string => Boolean(t));
}

export async function insertTask1Prompt(
  userId: string,
  input: {
    subtype: Task1Subtype;
    topic: string;
    questionText: string;
    specs: VisualSpec[];
    answerKey: Task1AnswerKey;
  },
): Promise<string> {
  const [row] = await getDb()
    .insert(prompts)
    .values({
      userId,
      taskType: "task1",
      subtype: input.subtype,
      topic: input.topic,
      questionText: input.questionText,
      visualSpec: input.specs,
      answerKey: input.answerKey,
    })
    .returning({ id: prompts.id });
  return row.id;
}

export async function insertTask2Prompt(
  userId: string,
  input: { subtype: Task2Type; topic: string; questionText: string; answerKey: Task2AnswerKey },
): Promise<string> {
  const [row] = await getDb()
    .insert(prompts)
    .values({
      userId,
      taskType: "task2",
      subtype: input.subtype,
      topic: input.topic,
      questionText: input.questionText,
      visualSpec: [],
      answerKey: input.answerKey,
    })
    .returning({ id: prompts.id });
  return row.id;
}

export type PromptView = {
  id: string;
  taskType: TaskType;
  subtype: string;
  topic: string | null;
  questionText: string;
  /** Empty for Task 2. */
  specs: VisualSpec[];
  answerKey: PromptAnswerKey;
};

/** One prompt the user may see: their own, or a library prompt. */
export async function getPrompt(userId: string, promptId: string): Promise<PromptView | null> {
  const [row] = await getDb()
    .select({
      id: prompts.id,
      taskType: prompts.taskType,
      subtype: prompts.subtype,
      topic: prompts.topic,
      questionText: prompts.questionText,
      visualSpec: prompts.visualSpec,
      answerKey: prompts.answerKey,
    })
    .from(prompts)
    .where(and(eq(prompts.id, promptId), or(eq(prompts.userId, userId), isNull(prompts.userId))))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    taskType: row.taskType,
    subtype: row.subtype,
    topic: row.topic,
    questionText: row.questionText,
    specs: row.visualSpec as VisualSpec[],
    answerKey: row.answerKey as PromptAnswerKey,
  };
}

// ---------------------------------------------------------------------------
// Attempts
// ---------------------------------------------------------------------------

/**
 * Starts an attempt on a prompt the user may see, at the user's default target
 * band, with the time limit of the prompt's task (Task 1 or Task 2). One
 * statement: a prompt the user cannot see inserts nothing (null).
 */
export async function createAttempt(
  userId: string,
  input: { promptId: string; mode: AttemptMode; timeLimits: Readonly<Record<TaskType, number>> },
): Promise<string | null> {
  const result = await getDb().execute(sql`
    insert into attempts (user_id, prompt_id, mode, target_band, time_limit_sec)
    select u.id, p.id, ${input.mode}::attempt_mode, u.target_band,
      case p.task_type when 'task1' then ${input.timeLimits.task1}::integer else ${input.timeLimits.task2}::integer end
    from users u
    join prompts p on p.id = ${input.promptId} and (p.user_id = u.id or p.user_id is null)
    where u.id = ${userId}
    returning id
  `);
  const row = result.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
}

export type AttemptView = {
  id: string;
  promptId: string;
  mode: AttemptMode;
  targetBand: string;
  timeLimitSec: number | null;
  timeUsedSec: number | null;
  draftText: string;
  finalText: string | null;
  wordCount: number | null;
  status: AttemptStatus;
  createdAt: Date;
  submittedAt: Date | null;
  markingStartedAt: Date | null;
};

const attemptColumns = {
  id: attempts.id,
  promptId: attempts.promptId,
  mode: attempts.mode,
  targetBand: attempts.targetBand,
  timeLimitSec: attempts.timeLimitSec,
  timeUsedSec: attempts.timeUsedSec,
  draftText: attempts.draftText,
  finalText: attempts.finalText,
  wordCount: attempts.wordCount,
  status: attempts.status,
  createdAt: attempts.createdAt,
  submittedAt: attempts.submittedAt,
  markingStartedAt: attempts.markingStartedAt,
};

export async function getAttempt(userId: string, attemptId: string): Promise<AttemptView | null> {
  const [row] = await getDb()
    .select(attemptColumns)
    .from(attempts)
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** Autosave. Only while drafting; false when the attempt is gone or already submitted. */
export async function saveDraft(
  userId: string,
  attemptId: string,
  input: { draftText: string; timeUsedSec: number },
): Promise<boolean> {
  const rows = await getDb()
    .update(attempts)
    .set({ draftText: input.draftText, timeUsedSec: input.timeUsedSec, updatedAt: sql`now()` })
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId), eq(attempts.status, "drafting")))
    .returning({ id: attempts.id });
  return rows.length > 0;
}

/**
 * drafting -> submitted. A repeated submit (a double click, or the exam timer
 * racing the button) finds the attempt already submitted and reports that
 * rather than failing.
 */
export async function submitAttempt(
  userId: string,
  attemptId: string,
  input: { finalText: string; wordCount: number; timeUsedSec: number },
): Promise<"submitted" | "already" | "missing"> {
  const db = getDb();
  const rows = await db
    .update(attempts)
    .set({
      finalText: input.finalText,
      draftText: input.finalText,
      wordCount: input.wordCount,
      timeUsedSec: input.timeUsedSec,
      status: "submitted",
      submittedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId), eq(attempts.status, "drafting")))
    .returning({ id: attempts.id });
  if (rows.length > 0) return "submitted";
  const existing = await getAttempt(userId, attemptId);
  return existing ? "already" : "missing";
}

// ---------------------------------------------------------------------------
// Marking claim
// ---------------------------------------------------------------------------

/**
 * Takes the attempt for marking. Succeeds only for a submitted (or failed)
 * attempt that no live request holds. Null means: not yours, not ready, or
 * already being marked.
 */
export async function claimMarking(userId: string, attemptId: string): Promise<AttemptView | null> {
  const [row] = await getDb()
    .update(attempts)
    .set({ markingStartedAt: sql`now()` })
    .where(
      and(
        eq(attempts.id, attemptId),
        eq(attempts.userId, userId),
        inArray(attempts.status, ["submitted", "failed"]),
        or(
          isNull(attempts.markingStartedAt),
          sql`${attempts.markingStartedAt} < now() - make_interval(secs => ${CLAIM_TIMEOUT_SEC})`,
        ),
      ),
    )
    .returning(attemptColumns);
  return row ?? null;
}

/** Ends a claim without a result. `failed` marks the attempt failed (it can be retried). */
export async function releaseMarking(userId: string, attemptId: string, failed: boolean): Promise<void> {
  await getDb()
    .update(attempts)
    .set(failed ? { markingStartedAt: null, status: "failed" } : { markingStartedAt: null })
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId)));
}

/**
 * Stores a marking and moves the attempt to marked, in one transaction.
 * The evaluation row is inserted only if the attempt is still this user's.
 */
export async function saveEvaluation(
  userId: string,
  attemptId: string,
  input: {
    rubricVersion: string;
    textModel: string;
    claimCheck: StoredEvidence;
    criteria: StoredCriteria;
    taskBand: number;
    capsApplied: CapApplied[];
  },
): Promise<string | null> {
  const db = getDb();
  const coaching: StoredCoaching = { status: "pending" };
  const [inserted] = await db.batch([
    db.execute(sql`
      insert into evaluations
        (user_id, attempt_id, rubric_version, text_model, claim_check, criteria, task_band, caps_applied, coaching)
      select a.user_id, a.id, ${input.rubricVersion}, ${input.textModel},
        ${JSON.stringify(input.claimCheck)}::jsonb, ${JSON.stringify(input.criteria)}::jsonb,
        ${input.taskBand.toFixed(1)}::numeric, ${JSON.stringify(input.capsApplied)}::jsonb,
        ${JSON.stringify(coaching)}::jsonb
      from attempts a
      where a.id = ${attemptId} and a.user_id = ${userId}
      returning id
    `),
    db
      .update(attempts)
      .set({ status: "marked", markingStartedAt: null, updatedAt: sql`now()` })
      .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId))),
  ]);
  const row = inserted.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
}

// ---------------------------------------------------------------------------
// Evaluations and coaching
// ---------------------------------------------------------------------------

export type EvaluationView = {
  id: string;
  rubricVersion: string;
  textModel: string;
  /** A Task 1 claim check, or a Task 2 position and coverage check (isTask2Check). */
  claimCheck: StoredEvidence;
  criteria: StoredCriteria;
  taskBand: number;
  capsApplied: CapApplied[];
  coaching: StoredCoaching;
  createdAt: Date;
};

/** The current result for an attempt: its newest evaluation (re-marks append). */
export async function latestEvaluation(userId: string, attemptId: string): Promise<EvaluationView | null> {
  const [row] = await getDb()
    .select({
      id: evaluations.id,
      rubricVersion: evaluations.rubricVersion,
      textModel: evaluations.textModel,
      claimCheck: evaluations.claimCheck,
      criteria: evaluations.criteria,
      taskBand: evaluations.taskBand,
      capsApplied: evaluations.capsApplied,
      coaching: evaluations.coaching,
      createdAt: evaluations.createdAt,
    })
    .from(evaluations)
    .where(and(eq(evaluations.attemptId, attemptId), eq(evaluations.userId, userId)))
    .orderBy(desc(evaluations.createdAt))
    .limit(1);
  if (!row) return null;
  return {
    ...row,
    claimCheck: row.claimCheck as StoredEvidence,
    criteria: row.criteria as StoredCriteria,
    taskBand: Number(row.taskBand),
    coaching: row.coaching as StoredCoaching,
  };
}

/** pending (or an abandoned running) -> running. Null when someone else holds it or it is done. */
export async function claimCoaching(userId: string, evaluationId: string): Promise<boolean> {
  const running: StoredCoaching = { status: "running", startedAt: new Date().toISOString() };
  const rows = await getDb()
    .update(evaluations)
    .set({ coaching: running })
    .where(
      and(
        eq(evaluations.id, evaluationId),
        eq(evaluations.userId, userId),
        or(
          sql`${evaluations.coaching}->>'status' = 'pending'`,
          sql`(${evaluations.coaching}->>'status' = 'running' and (${evaluations.coaching}->>'startedAt')::timestamptz < now() - make_interval(secs => ${CLAIM_TIMEOUT_SEC}))`,
        ),
      ),
    )
    .returning({ id: evaluations.id });
  return rows.length > 0;
}

export async function releaseCoaching(userId: string, evaluationId: string): Promise<void> {
  const pending: StoredCoaching = { status: "pending" };
  await getDb()
    .update(evaluations)
    .set({ coaching: pending })
    .where(
      and(
        eq(evaluations.id, evaluationId),
        eq(evaluations.userId, userId),
        sql`${evaluations.coaching}->>'status' = 'running'`,
      ),
    );
}

/**
 * Stores coaching and feeds the mistakes list and the vocabulary notebook, in
 * one transaction, so a retry never leaves half of it behind.
 */
export async function saveCoaching(
  userId: string,
  input: {
    evaluationId: string;
    attemptId: string;
    targetBand: string;
    model: string;
    coaching: CoachingOutput;
  },
): Promise<void> {
  const db = getDb();
  const ready: StoredCoaching = {
    status: "ready",
    targetBand: input.targetBand,
    model: input.model,
    ...input.coaching,
  };
  const update = db
    .update(evaluations)
    .set({ coaching: ready })
    .where(and(eq(evaluations.id, input.evaluationId), eq(evaluations.userId, userId)));
  const mistakeRows = input.coaching.corrections.map((c) => ({
    userId,
    attemptId: input.attemptId,
    category: c.category,
    original: c.original,
    correction: c.correction,
    explanation: c.reason || null,
  }));
  const vocabRows = input.coaching.vocabulary.map((v) => ({
    userId,
    phrase: v.phrase,
    meaning: v.meaning || null,
    example: v.example || null,
    sourceAttemptId: input.attemptId,
  }));
  if (mistakeRows.length > 0 && vocabRows.length > 0) {
    await db.batch([update, db.insert(mistakes).values(mistakeRows), db.insert(vocabNotebook).values(vocabRows)]);
  } else if (mistakeRows.length > 0) {
    await db.batch([update, db.insert(mistakes).values(mistakeRows)]);
  } else if (vocabRows.length > 0) {
    await db.batch([update, db.insert(vocabNotebook).values(vocabRows)]);
  } else {
    await update;
  }
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export type RecentAttempt = {
  id: string;
  taskType: TaskType;
  status: AttemptStatus;
  topic: string | null;
  subtype: string;
  createdAt: Date;
  taskBand: number | null;
};

/** The user's latest attempts (both tasks), with the newest band for each. */
export async function recentAttempts(userId: string, limit = 5): Promise<RecentAttempt[]> {
  const latestBand = sql<string | null>`(
    select e.task_band from evaluations e
    where e.attempt_id = ${attempts.id} and e.user_id = ${userId}
    order by e.created_at desc limit 1
  )`;
  const rows = await getDb()
    .select({
      id: attempts.id,
      taskType: prompts.taskType,
      status: attempts.status,
      topic: prompts.topic,
      subtype: prompts.subtype,
      createdAt: attempts.createdAt,
      taskBand: latestBand,
    })
    .from(attempts)
    .innerJoin(prompts, eq(prompts.id, attempts.promptId))
    .where(eq(attempts.userId, userId))
    .orderBy(desc(attempts.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, taskBand: r.taskBand === null ? null : Number(r.taskBand) }));
}

/** The user's default target band, for display. */
export async function defaultTargetBand(userId: string): Promise<string | null> {
  const [row] = await getDb().select({ targetBand: users.targetBand }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.targetBand ?? null;
}
