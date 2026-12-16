/**
 * Progress and the mistake log (Phase 5). Reads only: nothing here calls
 * Gemini or writes a row.
 *
 * Every statement filters by user_id on every user-owned table it touches,
 * the lateral evaluation lookups included, not only the outermost where
 * (tests/structure/security.test.ts). Prompts are joined as the user's own or
 * the library's (user_id null), as everywhere else.
 *
 * Grouping and counting happen in Postgres, so a page never ships one row per
 * mistake to be counted in JavaScript (pattern from the speaking app's
 * lib/db/progress.ts). Bands come from each attempt's newest evaluation, so a
 * re-mark replaces the old point rather than adding one.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";
import { bandsOf, type CriterionBands, type TaskType } from "./writing";
import type { MistakeCategory } from "../marking/shapes";
import { fullTestWritingBand } from "../full-test";

/** The most points a chart shows: the newest ones. */
export const SERIES_LIMIT = 60;

export type BandPoint = {
  attemptId: string;
  /** When it was handed in (or started, for an old row without submitted_at). */
  at: Date;
  subtype: string;
  topic: string | null;
  mode: "practice" | "exam";
  wordCount: number | null;
  inTest: boolean;
  taskBand: number;
  bands: CriterionBands;
};

/** Marked answers to one task, oldest first (the newest SERIES_LIMIT of them), with their newest bands. */
export async function bandSeries(userId: string, task: TaskType): Promise<BandPoint[]> {
  const result = await getDb().execute(sql`
    select * from (
      select a.id, coalesce(a.submitted_at, a.created_at) as at, p.subtype, p.topic, a.mode, a.word_count,
        e.task_band, e.criteria,
        exists (
          select 1 from full_tests f
          where f.user_id = ${userId} and (f.task1_attempt_id = a.id or f.task2_attempt_id = a.id)
        ) as in_test
      from attempts a
      join prompts p on p.id = a.prompt_id and p.task_type = ${task}::task_type
        and (p.user_id = ${userId} or p.user_id is null)
      join lateral (
        select ev.task_band, ev.criteria from evaluations ev
        where ev.attempt_id = a.id and ev.user_id = ${userId}
        order by ev.created_at desc limit 1
      ) e on true
      where a.user_id = ${userId} and a.status = 'marked'
      order by at desc
      limit ${SERIES_LIMIT}
    ) newest
    order by at asc
  `);
  return (result.rows as Array<Record<string, unknown>>).map((r) => ({
    attemptId: r.id as string,
    at: new Date(r.at as string),
    subtype: r.subtype as string,
    topic: (r.topic as string | null) ?? null,
    mode: r.mode as "practice" | "exam",
    wordCount: r.word_count === null ? null : Number(r.word_count),
    inTest: r.in_test === true,
    taskBand: Number(r.task_band),
    bands: bandsOf(r.criteria),
  }));
}

export type WritingPoint = {
  testId: string;
  at: Date;
  task1: number;
  task2: number;
  writing: number;
};

/**
 * Full tests with both tasks marked, oldest first, with the Writing band
 * computed in code ((T1 + 2 x T2) / 3, lib/full-test.ts), never stored.
 */
export async function writingSeries(userId: string): Promise<WritingPoint[]> {
  const result = await getDb().execute(sql`
    select f.id, f.started_at, t1.task_band as task1, t2.task_band as task2
    from full_tests f
    left join lateral (
      select ev.task_band from evaluations ev
      where ev.attempt_id = f.task1_attempt_id and ev.user_id = ${userId}
      order by ev.created_at desc limit 1
    ) t1 on true
    left join lateral (
      select ev.task_band from evaluations ev
      where ev.attempt_id = f.task2_attempt_id and ev.user_id = ${userId}
      order by ev.created_at desc limit 1
    ) t2 on true
    where f.user_id = ${userId}
    order by f.started_at desc
    limit ${SERIES_LIMIT}
  `);
  const points: WritingPoint[] = [];
  for (const r of result.rows as Array<Record<string, unknown>>) {
    const task1 = r.task1 === null ? null : Number(r.task1);
    const task2 = r.task2 === null ? null : Number(r.task2);
    const writing = fullTestWritingBand(task1, task2);
    if (writing === null || task1 === null || task2 === null) continue;
    points.push({ testId: r.id as string, at: new Date(r.started_at as string), task1, task2, writing });
  }
  return points.reverse();
}

// ---------------------------------------------------------------------------
// The mistake log
// ---------------------------------------------------------------------------

export type CategoryCount = {
  category: MistakeCategory;
  /** Every correction in this category. */
  mistakes: number;
  /** How many different answers had at least one. */
  answers: number;
};

/** Corrections per category, most frequent first. */
export async function mistakeCategoryCounts(userId: string): Promise<CategoryCount[]> {
  const result = await getDb().execute(sql`
    select m.category, count(*)::int as mistakes, count(distinct m.attempt_id)::int as answers
    from mistakes m
    where m.user_id = ${userId}
    group by m.category
    order by mistakes desc, m.category
  `);
  return result.rows as CategoryCount[];
}

export type RepeatedMistake = {
  category: MistakeCategory;
  /** The newest wording of the original and the correction (the grouping ignores case and outer spaces). */
  original: string;
  correction: string;
  explanation: string | null;
  times: number;
  answers: number;
  lastSeen: Date;
  /** The newest answer it appeared in. */
  attemptId: string;
};

/** How many groups the mistake log shows at once. */
export const MISTAKE_LIMIT = 60;

/**
 * Mistakes grouped by category and by the same original and correction, so
 * an error made in four answers reads as one entry made four times. Most
 * repeated first; optionally one category only.
 */
export async function repeatedMistakes(
  userId: string,
  options: { category?: MistakeCategory } = {},
): Promise<RepeatedMistake[]> {
  const category = options.category ?? null;
  const result = await getDb().execute(sql`
    select m.category,
      (array_agg(m.original order by m.created_at desc))[1] as original,
      (array_agg(m.correction order by m.created_at desc))[1] as correction,
      (array_agg(m.explanation order by m.created_at desc) filter (where m.explanation is not null))[1] as explanation,
      count(*)::int as times,
      count(distinct m.attempt_id)::int as answers,
      max(m.created_at) as last_seen,
      (array_agg(m.attempt_id order by m.created_at desc))[1] as attempt_id
    from mistakes m
    where m.user_id = ${userId}
      and (${category}::mistake_category is null or m.category = ${category}::mistake_category)
    group by m.category, lower(btrim(m.original)), lower(btrim(m.correction))
    order by times desc, answers desc, last_seen desc
    limit ${MISTAKE_LIMIT}
  `);
  return (result.rows as Array<Record<string, unknown>>).map((r) => ({
    category: r.category as MistakeCategory,
    original: r.original as string,
    correction: r.correction as string,
    explanation: (r.explanation as string | null) ?? null,
    times: Number(r.times),
    answers: Number(r.answers),
    lastSeen: new Date(r.last_seen as string),
    attemptId: r.attempt_id as string,
  }));
}
