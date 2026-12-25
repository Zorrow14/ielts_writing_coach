/**
 * History (Phase 8): the list of the user's attempts, and deleting one.
 *
 * Every statement filters by the caller's userId
 * (tests/structure/writing-routes.test.ts). Evaluations, mistakes and full
 * tests hang off attempts with ON DELETE CASCADE, so deleting an attempt
 * removes its evaluations, its mistakes and any full test it was part of;
 * vocabulary saved from it stays in the notebook (source_attempt_id is set to
 * null). The prompt stays: it may have other attempts.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./index";
import { HISTORY_PAGE_SIZE, type HistoryFilter } from "../history";
import type { AttemptMode, AttemptStatus, TaskType } from "./writing";

export type HistoryRow = {
  id: string;
  taskType: TaskType;
  subtype: string;
  topic: string | null;
  status: AttemptStatus;
  mode: AttemptMode;
  createdAt: Date;
  submittedAt: Date | null;
  wordCount: number | null;
  /** The newest evaluation's task band; null before the first marking. */
  taskBand: number | null;
  evaluationCount: number;
  /** Set when the attempt is one task of a full test. */
  fullTestId: string | null;
};

function filterClause(userId: string, filter: HistoryFilter): SQL {
  switch (filter) {
    case "task1":
      return sql`and p.task_type = 'task1'`;
    case "task2":
      return sql`and p.task_type = 'task2'`;
    case "test":
      return sql`and exists (
        select 1 from full_tests f
        where f.user_id = ${userId} and (f.task1_attempt_id = a.id or f.task2_attempt_id = a.id)
      )`;
    default:
      return sql``;
  }
}

/** One page of the caller's attempts, newest first, and how many match the filter in all. */
export async function listHistory(
  userId: string,
  input: { filter: HistoryFilter; page: number; pageSize?: number },
): Promise<{ rows: HistoryRow[]; total: number }> {
  const size = input.pageSize ?? HISTORY_PAGE_SIZE;
  const offset = (input.page - 1) * size;
  const where = filterClause(userId, input.filter);
  const db = getDb();
  const [list, count] = await Promise.all([
    db.execute(sql`
      select a.id, p.task_type, p.subtype, p.topic, a.status, a.mode, a.created_at, a.submitted_at, a.word_count,
        e.task_band, e.n as evaluation_count, ft.id as full_test_id
      from attempts a
      join prompts p on p.id = a.prompt_id
      left join lateral (
        select
          (select ev.task_band from evaluations ev
           where ev.attempt_id = a.id and ev.user_id = ${userId}
           order by ev.created_at desc, ev.id desc limit 1) as task_band,
          (select count(*) from evaluations ev where ev.attempt_id = a.id and ev.user_id = ${userId})::int as n
      ) e on true
      left join full_tests ft
        on ft.user_id = ${userId} and (ft.task1_attempt_id = a.id or ft.task2_attempt_id = a.id)
      where a.user_id = ${userId} ${where}
      order by a.created_at desc, a.id desc
      limit ${size} offset ${offset}
    `),
    db.execute(sql`
      select count(*)::int as total
      from attempts a
      join prompts p on p.id = a.prompt_id
      where a.user_id = ${userId} ${where}
    `),
  ]);
  const rows = (list.rows as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    taskType: r.task_type as TaskType,
    subtype: r.subtype as string,
    topic: (r.topic as string | null) ?? null,
    status: r.status as AttemptStatus,
    mode: r.mode as AttemptMode,
    createdAt: new Date(r.created_at as string),
    submittedAt: r.submitted_at ? new Date(r.submitted_at as string) : null,
    wordCount: r.word_count === null ? null : Number(r.word_count),
    taskBand: r.task_band === null ? null : Number(r.task_band),
    evaluationCount: Number(r.evaluation_count),
    fullTestId: (r.full_test_id as string | null) ?? null,
  }));
  const total = Number((count.rows[0] as { total?: number } | undefined)?.total ?? 0);
  return { rows, total };
}

/**
 * Deletes one of the caller's attempts. The cascade takes its evaluations,
 * its mistakes and its full test with it. False when the attempt is not the
 * caller's (or is already gone).
 */
export async function deleteAttempt(userId: string, attemptId: string): Promise<boolean> {
  const result = await getDb().execute(sql`
    delete from attempts where id = ${attemptId} and user_id = ${userId} returning id
  `);
  return result.rows.length > 0;
}
