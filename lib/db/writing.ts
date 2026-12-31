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
import type { BatchItem } from "drizzle-orm/batch";
import { getDb } from "./index";
import { attempts, evaluations, mistakes, prompts, users } from "./schema";
import type { Criterion } from "../marking/bands";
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

/** `origin: "upload"` marks a visual the learner uploaded and confirmed (Phase 6). */
export type Task1AnswerKey = { keyFeatures: KeyFeature[]; origin?: "upload" };
export type TaskType = "task1" | "task2";
/** prompts.answer_key as read: Task 1 keys hold key features, Task 2 keys hold the parts checklist. */
export type PromptAnswerKey = Partial<Omit<Task1AnswerKey, "origin">> &
  Partial<Omit<Task2AnswerKey, "origin">> & { origin?: "upload" | "custom" };

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

/**
 * The user's recent topics for one task, newest first, so the generator can
 * avoid them. A custom question's title is the learner's pasted text, so it is
 * left out: pasted text never reaches the generator's prompt.
 */
export async function recentTopics(userId: string, taskType: TaskType = "task1", limit = 15): Promise<string[]> {
  const rows = await getDb()
    .select({ topic: prompts.topic })
    .from(prompts)
    .where(
      and(
        eq(prompts.userId, userId),
        eq(prompts.taskType, taskType),
        sql`${prompts.answerKey}->>'origin' is distinct from 'custom'`,
      ),
    )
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
 * Takes a marked attempt for re-analysis (Phase 8: a re-mark or a re-coach),
 * with the same lock as marking, so a double click cannot spend twice and a
 * re-mark and a re-coach never run on one answer at once. Release it with
 * releaseMarking(userId, attemptId, false): the attempt stays marked, because
 * its earlier evaluations still stand. saveEvaluation and saveRecoach clear it.
 */
export async function claimReanalysis(userId: string, attemptId: string): Promise<AttemptView | null> {
  const [row] = await getDb()
    .update(attempts)
    .set({ markingStartedAt: sql`now()` })
    .where(
      and(
        eq(attempts.id, attemptId),
        eq(attempts.userId, userId),
        eq(attempts.status, "marked"),
        or(
          isNull(attempts.markingStartedAt),
          sql`${attempts.markingStartedAt} < now() - make_interval(secs => ${CLAIM_TIMEOUT_SEC})`,
        ),
      ),
    )
    .returning(attemptColumns);
  return row ?? null;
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

const evaluationColumns = {
  id: evaluations.id,
  rubricVersion: evaluations.rubricVersion,
  textModel: evaluations.textModel,
  claimCheck: evaluations.claimCheck,
  criteria: evaluations.criteria,
  taskBand: evaluations.taskBand,
  capsApplied: evaluations.capsApplied,
  coaching: evaluations.coaching,
  createdAt: evaluations.createdAt,
};

type EvaluationRow = {
  id: string;
  rubricVersion: string;
  textModel: string;
  claimCheck: unknown;
  criteria: unknown;
  taskBand: string;
  capsApplied: CapApplied[];
  coaching: unknown;
  createdAt: Date;
};

function evaluationView(row: EvaluationRow): EvaluationView {
  return {
    ...row,
    claimCheck: row.claimCheck as StoredEvidence,
    criteria: row.criteria as StoredCriteria,
    taskBand: Number(row.taskBand),
    coaching: row.coaching as StoredCoaching,
  };
}

/** The current result for an attempt: its newest evaluation (re-marks and re-coaches append). */
export async function latestEvaluation(userId: string, attemptId: string): Promise<EvaluationView | null> {
  const [row] = await getDb()
    .select(evaluationColumns)
    .from(evaluations)
    .where(and(eq(evaluations.attemptId, attemptId), eq(evaluations.userId, userId)))
    .orderBy(desc(evaluations.createdAt), desc(evaluations.id))
    .limit(1);
  return row ? evaluationView(row as EvaluationRow) : null;
}

/** Every evaluation of an attempt, oldest first (Phase 8's attempt page). */
export async function evaluationsFor(userId: string, attemptId: string): Promise<EvaluationView[]> {
  const rows = await getDb()
    .select(evaluationColumns)
    .from(evaluations)
    .where(and(eq(evaluations.attemptId, attemptId), eq(evaluations.userId, userId)))
    .orderBy(evaluations.createdAt, evaluations.id);
  return rows.map((row) => evaluationView(row as EvaluationRow));
}

/**
 * Claims the first coaching run of an evaluation: pending (or an abandoned
 * running) -> running. False when someone else holds it or it is done.
 *
 * Ready coaching is never claimed again. Coaching at another target band
 * (Phase 8) inserts a new evaluation row instead (saveRecoach), so every
 * coaching an answer has had stays on record.
 */
export async function claimCoaching(userId: string, evaluationId: string): Promise<boolean> {
  const startedAt = new Date().toISOString();
  const status = sql`${evaluations.coaching}->>'status'`;
  const rows = await getDb()
    .update(evaluations)
    .set({
      coaching: sql`jsonb_strip_nulls(jsonb_build_object(
        'status', 'running',
        'startedAt', ${startedAt}::text,
        'previous', case ${status} when 'running' then ${evaluations.coaching}->'previous' end
      ))`,
    })
    .where(
      and(
        eq(evaluations.id, evaluationId),
        eq(evaluations.userId, userId),
        or(
          sql`${status} = 'pending'`,
          sql`(${status} = 'running' and (${evaluations.coaching}->>'startedAt')::timestamptz < now() - make_interval(secs => ${CLAIM_TIMEOUT_SEC}))`,
        ),
      ),
    )
    .returning({ id: evaluations.id });
  return rows.length > 0;
}

/**
 * running -> pending, so the coaching can be asked for again. (A row coached
 * in place by Phase 5's re-coach may still hold `previous`; it goes back.)
 */
export async function releaseCoaching(userId: string, evaluationId: string): Promise<void> {
  const pending: StoredCoaching = { status: "pending" };
  await getDb()
    .update(evaluations)
    .set({ coaching: sql`coalesce(${evaluations.coaching}->'previous', ${JSON.stringify(pending)}::jsonb)` })
    .where(
      and(
        eq(evaluations.id, evaluationId),
        eq(evaluations.userId, userId),
        sql`${evaluations.coaching}->>'status' = 'running'`,
      ),
    );
}

/** Vocabulary from coaching, without phrases the notebook already holds or repeats in the list. */
function uniqueVocabulary(vocabulary: CoachingOutput["vocabulary"]): CoachingOutput["vocabulary"] {
  const seen = new Set<string>();
  return vocabulary.filter((v) => {
    const key = v.phrase.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type CoachingInput = { attemptId: string; targetBand: string; model: string; coaching: CoachingOutput };

/**
 * What every saved coaching also writes, scoped through the caller's own
 * attempt (a row can only ever hang off it):
 *   - the attempt's target_band becomes the coaching's target, and its
 *     marking lock is cleared (a re-coach held it);
 *   - this attempt's mistakes are replaced, so the mistake log never counts
 *     one essay's errors twice;
 *   - vocabulary is only ever added, and a phrase already in the notebook
 *     (any case) is not added again.
 */
function coachingSideEffects(userId: string, input: CoachingInput): BatchItem<"pg">[] {
  const db = getDb();
  const statements: BatchItem<"pg">[] = [
    db
      .update(attempts)
      .set({ targetBand: input.targetBand, markingStartedAt: null, updatedAt: sql`now()` })
      .where(and(eq(attempts.id, input.attemptId), eq(attempts.userId, userId))),
    db.delete(mistakes).where(and(eq(mistakes.attemptId, input.attemptId), eq(mistakes.userId, userId))),
  ];
  const mistakeRows = input.coaching.corrections.map((c) => ({
    category: c.category,
    original: c.original,
    correction: c.correction,
    explanation: c.reason || null,
  }));
  if (mistakeRows.length > 0) {
    statements.push(
      db.execute(sql`
        insert into mistakes (user_id, attempt_id, category, original, correction, explanation)
        select a.user_id, a.id, m.category::mistake_category, m.original, m.correction, m.explanation
        from attempts a
        cross join jsonb_to_recordset(${JSON.stringify(mistakeRows)}::jsonb)
          as m(category text, original text, correction text, explanation text)
        where a.id = ${input.attemptId} and a.user_id = ${userId}
      `),
    );
  }
  const vocabRows = uniqueVocabulary(input.coaching.vocabulary).map((v) => ({
    phrase: v.phrase.trim(),
    meaning: v.meaning || null,
    example: v.example || null,
  }));
  if (vocabRows.length > 0) {
    statements.push(
      db.execute(sql`
        insert into vocab_notebook (user_id, phrase, meaning, example, source_attempt_id)
        select a.user_id, v.phrase, v.meaning, v.example, a.id
        from attempts a
        cross join jsonb_to_recordset(${JSON.stringify(vocabRows)}::jsonb) as v(phrase text, meaning text, example text)
        where a.id = ${input.attemptId} and a.user_id = ${userId}
          and not exists (
            select 1 from vocab_notebook n
            where n.user_id = ${userId} and lower(n.phrase) = lower(v.phrase)
          )
      `),
    );
  }
  return statements;
}

/**
 * Stores an evaluation's first coaching and feeds the mistakes list and the
 * vocabulary notebook, in one transaction, so a retry never leaves half of it
 * behind. The evaluation's scores are not part of this statement.
 */
export async function saveCoaching(userId: string, input: CoachingInput & { evaluationId: string }): Promise<void> {
  const db = getDb();
  const ready: StoredCoaching = {
    status: "ready",
    targetBand: input.targetBand,
    model: input.model,
    ...input.coaching,
  };
  await db.batch([
    db
      .update(evaluations)
      .set({ coaching: ready })
      .where(and(eq(evaluations.id, input.evaluationId), eq(evaluations.userId, userId))),
    ...coachingSideEffects(userId, input),
  ]);
}

/**
 * A re-coach at another target band (Phase 8): a NEW evaluation row whose
 * scores are copied from the source evaluation, statement for statement in
 * SQL (rubric version, scoring model, evidence, criteria, task band, caps),
 * with the new coaching. The source row is never changed, so the bands cannot
 * move and both coachings stay on record. Returns the new row's id, or null
 * when the source is not one of the caller's evaluations of this attempt.
 * The same transaction feeds mistakes and vocabulary, and frees the attempt's
 * re-analysis lock.
 */
export async function saveRecoach(
  userId: string,
  input: CoachingInput & { sourceEvaluationId: string },
): Promise<string | null> {
  const db = getDb();
  const ready: StoredCoaching = {
    status: "ready",
    targetBand: input.targetBand,
    model: input.model,
    recoachOf: input.sourceEvaluationId,
    ...input.coaching,
  };
  const [inserted] = await db.batch([
    db.execute(sql`
      insert into evaluations
        (user_id, attempt_id, rubric_version, text_model, claim_check, criteria, task_band, caps_applied, coaching)
      select e.user_id, e.attempt_id, e.rubric_version, e.text_model, e.claim_check, e.criteria, e.task_band,
        e.caps_applied, ${JSON.stringify(ready)}::jsonb
      from evaluations e
      where e.id = ${input.sourceEvaluationId} and e.user_id = ${userId} and e.attempt_id = ${input.attemptId}
      returning id
    `),
    ...coachingSideEffects(userId, input),
  ]);
  const row = inserted.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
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

/**
 * Sets the user's default target band. New attempts copy it; existing
 * attempts keep theirs (a marked answer is coached again at a new target from
 * its results page instead).
 */
export async function setDefaultTargetBand(userId: string, targetBand: string): Promise<boolean> {
  const rows = await getDb()
    .update(users)
    .set({ targetBand })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Rewrite and compare (Phase 5)
// ---------------------------------------------------------------------------

/**
 * Starts a rewrite: a new practice attempt on the same prompt, its draft
 * filled with the answer it rewrites, at the user's current default target
 * band. One statement; a source that is not the user's, or not yet
 * submitted, inserts nothing (null).
 *
 * Attempts are linked by prompt only, so "your attempts at this prompt" also
 * includes a fresh start on the same prompt; no extra column is needed.
 */
export async function createRewrite(
  userId: string,
  input: { sourceAttemptId: string; timeLimits: Readonly<Record<TaskType, number>> },
): Promise<string | null> {
  const result = await getDb().execute(sql`
    insert into attempts (user_id, prompt_id, mode, target_band, time_limit_sec, draft_text)
    select u.id, s.prompt_id, 'practice'::attempt_mode, u.target_band,
      case p.task_type when 'task1' then ${input.timeLimits.task1}::integer else ${input.timeLimits.task2}::integer end,
      s.final_text
    from users u
    join attempts s on s.id = ${input.sourceAttemptId} and s.user_id = u.id and s.final_text is not null
    join prompts p on p.id = s.prompt_id and (p.user_id = u.id or p.user_id is null)
    where u.id = ${userId}
    returning id
  `);
  const row = result.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
}

export type CriterionBands = Record<Criterion, number>;

export type PromptAttempt = {
  id: string;
  mode: AttemptMode;
  createdAt: Date;
  submittedAt: Date | null;
  wordCount: number | null;
  finalText: string;
  taskBand: number;
  bands: CriterionBands;
};

/** The four criterion bands (after caps) out of a stored criteria object. */
export function bandsOf(criteria: unknown): CriterionBands {
  const c = criteria as StoredCriteria;
  return {
    task_achievement: c.task_achievement.band,
    coherence_cohesion: c.coherence_cohesion.band,
    lexical_resource: c.lexical_resource.band,
    grammatical_range_accuracy: c.grammatical_range_accuracy.band,
  };
}

/** Every marked attempt the user made at one prompt, oldest first, each with its newest evaluation. */
export async function attemptsOnPrompt(userId: string, promptId: string): Promise<PromptAttempt[]> {
  const result = await getDb().execute(sql`
    select a.id, a.mode, a.created_at, a.submitted_at, a.word_count, a.final_text, e.task_band, e.criteria
    from attempts a
    join lateral (
      select ev.task_band, ev.criteria from evaluations ev
      where ev.attempt_id = a.id and ev.user_id = ${userId}
      order by ev.created_at desc limit 1
    ) e on true
    where a.user_id = ${userId} and a.prompt_id = ${promptId} and a.status = 'marked'
    order by coalesce(a.submitted_at, a.created_at), a.created_at
  `);
  return (result.rows as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    mode: r.mode as AttemptMode,
    createdAt: new Date(r.created_at as string),
    submittedAt: r.submitted_at ? new Date(r.submitted_at as string) : null,
    wordCount: r.word_count === null ? null : Number(r.word_count),
    finalText: (r.final_text as string | null) ?? "",
    taskBand: Number(r.task_band),
    bands: bandsOf(r.criteria),
  }));
}

export type PreviousOnPrompt = {
  id: string;
  taskBand: number;
  targetBand: string | null;
  topFixes: string[];
};

/**
 * The newest marked attempt at the same prompt made before this one, with its
 * top fixes when its coaching is ready: what the write page shows as "last
 * time on this prompt" during a rewrite.
 */
export async function previousOnPrompt(userId: string, attemptId: string): Promise<PreviousOnPrompt | null> {
  const result = await getDb().execute(sql`
    select s.id, e.task_band, e.coaching
    from attempts a
    join attempts s on s.user_id = a.user_id and s.prompt_id = a.prompt_id
      and s.id <> a.id and s.created_at < a.created_at and s.status = 'marked'
    join lateral (
      select ev.task_band, ev.coaching from evaluations ev
      where ev.attempt_id = s.id and ev.user_id = ${userId}
      order by ev.created_at desc limit 1
    ) e on true
    where a.id = ${attemptId} and a.user_id = ${userId}
    order by s.created_at desc
    limit 1
  `);
  const row = result.rows[0] as { id: string; task_band: string; coaching: StoredCoaching } | undefined;
  if (!row) return null;
  const ready = row.coaching.status === "ready" ? row.coaching : null;
  return {
    id: row.id,
    taskBand: Number(row.task_band),
    targetBand: ready?.targetBand ?? null,
    topFixes: ready?.topFixes ?? [],
  };
}
