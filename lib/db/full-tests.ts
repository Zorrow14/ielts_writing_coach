/**
 * Full tests (Phase 4): one Task 1 and one Task 2 attempt under one 60-minute
 * clock, grouped by a full_tests row.
 *
 * Every exported function takes the caller's userId first and every statement
 * filters by it (tests/structure/security.test.ts).
 *
 * The clock is wall time from started_at, computed by the database (now()),
 * so a wrong clock on the learner's computer cannot add time. The two
 * attempts are exam mode with no time limit of their own; the test holds it.
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { getDb } from "./index";
import { fullTests } from "./schema";
import { getAttempt, submitAttempt } from "./writing";
import { countWords } from "../marking/bands";
import { FULL_TEST_TIME_LIMIT_SEC } from "../full-test";

export type FullTestView = {
  id: string;
  task1AttemptId: string;
  task2AttemptId: string;
  timeLimitSec: number;
  startedAt: Date;
  submittedAt: Date | null;
  /** Seconds left on the clock now, by the database's clock; 0 once time is up. */
  remainingSec: number;
};

/**
 * Creates both attempts and the test in one statement (one transaction): the
 * Task 1 prompt must be a task1 prompt and the Task 2 prompt a task2 prompt,
 * both visible to the user, or nothing is inserted and the answer is null.
 */
export async function createFullTest(
  userId: string,
  input: { task1PromptId: string; task2PromptId: string },
): Promise<string | null> {
  const result = await getDb().execute(sql`
    with u as (
      select id, target_band from users where id = ${userId}
    ),
    p1 as (
      select id from prompts
      where id = ${input.task1PromptId} and task_type = 'task1' and (user_id = ${userId} or user_id is null)
    ),
    p2 as (
      select id from prompts
      where id = ${input.task2PromptId} and task_type = 'task2' and (user_id = ${userId} or user_id is null)
    ),
    a1 as (
      insert into attempts (user_id, prompt_id, mode, target_band, time_limit_sec)
      select u.id, p1.id, 'exam'::attempt_mode, u.target_band, null
      from u cross join p1 cross join p2
      returning id
    ),
    a2 as (
      insert into attempts (user_id, prompt_id, mode, target_band, time_limit_sec)
      select u.id, p2.id, 'exam'::attempt_mode, u.target_band, null
      from u cross join p1 cross join p2
      returning id
    )
    insert into full_tests (user_id, task1_attempt_id, task2_attempt_id, time_limit_sec)
    select ${userId}, a1.id, a2.id, ${FULL_TEST_TIME_LIMIT_SEC}
    from a1 cross join a2
    returning id
  `);
  const row = result.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
}

const columns = {
  id: fullTests.id,
  task1AttemptId: fullTests.task1AttemptId,
  task2AttemptId: fullTests.task2AttemptId,
  timeLimitSec: fullTests.timeLimitSec,
  startedAt: fullTests.startedAt,
  submittedAt: fullTests.submittedAt,
  remainingSec: sql<number>`greatest(0, ${fullTests.timeLimitSec} - floor(extract(epoch from (now() - ${fullTests.startedAt}))))::integer`,
};

export async function getFullTest(userId: string, testId: string): Promise<FullTestView | null> {
  const [row] = await getDb()
    .select(columns)
    .from(fullTests)
    .where(and(eq(fullTests.id, testId), eq(fullTests.userId, userId)))
    .limit(1);
  return row ? { ...row, remainingSec: Number(row.remainingSec) } : null;
}

/** The full test an attempt belongs to, if any. */
export async function fullTestForAttempt(userId: string, attemptId: string): Promise<FullTestView | null> {
  const [row] = await getDb()
    .select(columns)
    .from(fullTests)
    .where(
      and(
        eq(fullTests.userId, userId),
        or(eq(fullTests.task1AttemptId, attemptId), eq(fullTests.task2AttemptId, attemptId)),
      ),
    )
    .limit(1);
  return row ? { ...row, remainingSec: Number(row.remainingSec) } : null;
}

export type FullTestSubmitted = {
  /** What happened to each task: submitted now, already submitted earlier, or left unwritten. */
  task1: "submitted" | "already" | "empty";
  task2: "submitted" | "already" | "empty";
};

/**
 * Hands in both tasks from their saved drafts (the client saves first), and
 * stamps the test. A task with nothing written stays a draft and cannot be
 * marked; the results page says so. Safe to repeat.
 */
export async function submitFullTest(userId: string, testId: string): Promise<FullTestSubmitted | null> {
  const test = await getFullTest(userId, testId);
  if (!test) return null;

  async function handIn(attemptId: string): Promise<"submitted" | "already" | "empty"> {
    const attempt = await getAttempt(userId, attemptId);
    if (!attempt) return "empty";
    if (attempt.status !== "drafting") return "already";
    const text = attempt.draftText.trim();
    if (text === "") return "empty";
    const outcome = await submitAttempt(userId, attemptId, {
      finalText: text,
      wordCount: countWords(text),
      timeUsedSec: attempt.timeUsedSec ?? 0,
    });
    return outcome === "submitted" ? "submitted" : "already";
  }

  const task1 = await handIn(test.task1AttemptId);
  const task2 = await handIn(test.task2AttemptId);
  await getDb()
    .update(fullTests)
    .set({ submittedAt: sql`now()` })
    .where(and(eq(fullTests.id, testId), eq(fullTests.userId, userId), isNull(fullTests.submittedAt)));
  return { task1, task2 };
}
