/**
 * History and re-analysis (Phase 8): the pure parts, with no database and no
 * model, so they are unit-tested directly.
 *
 *   - /history's query string: the filter and the page number;
 *   - which two evaluations the attempt page compares;
 *   - the diff of two coachings' corrections.
 */
import { TASK2_TYPE_NAME, isTask2Type } from "./task2/spec";

export const HISTORY_FILTERS = ["all", "task1", "task2", "test"] as const;
export type HistoryFilter = (typeof HISTORY_FILTERS)[number];

export const HISTORY_FILTER_LABEL: Record<HistoryFilter, string> = {
  all: "All",
  task1: "Task 1",
  task2: "Task 2",
  test: "Full tests",
};

export const HISTORY_PAGE_SIZE = 20;

/** Far beyond any real history; stops a huge OFFSET from a hand-typed URL. */
const MAX_PAGE = 10_000;

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `?task=task1&page=2`. Anything unknown falls back to all attempts, page 1. */
export function parseHistoryQuery(params: SearchParams): { filter: HistoryFilter; page: number } {
  const task = first(params.task);
  const filter = (HISTORY_FILTERS as readonly string[]).includes(task ?? "") ? (task as HistoryFilter) : "all";
  const raw = first(params.page) ?? "";
  const n = /^\d{1,6}$/.test(raw) ? Number(raw) : 1;
  const page = Math.min(Math.max(n, 1), MAX_PAGE);
  return { filter, page };
}

export function pageCount(total: number, size = HISTORY_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

export function historyHref(filter: HistoryFilter, page: number): string {
  const query = new URLSearchParams();
  if (filter !== "all") query.set("task", filter);
  if (page > 1) query.set("page", String(page));
  const s = query.toString();
  return s ? `/history?${s}` : "/history";
}

/**
 * The two evaluations to show side by side, oldest of the pair first: `?a=`
 * and `?b=` when both name two different evaluations of this attempt,
 * otherwise the two newest. Null with fewer than two evaluations.
 * `ids` is in date order, oldest first.
 */
export function pickComparison(
  ids: readonly string[],
  a: string | undefined,
  b: string | undefined,
): [string, string] | null {
  if (ids.length < 2) return null;
  if (a && b && a !== b && ids.includes(a) && ids.includes(b)) {
    return ids.indexOf(a) < ids.indexOf(b) ? [a, b] : [b, a];
  }
  return [ids[ids.length - 2], ids[ids.length - 1]];
}

export type CorrectionLike = { original: string; correction: string; category: string };

export type CorrectionDiff<C extends CorrectionLike> = {
  /** The same text corrected the same way in both. */
  same: C[];
  /** The same text corrected differently. */
  changed: Array<{ a: C; b: C }>;
  /** Corrected only in the first evaluation. */
  onlyA: C[];
  /** Corrected only in the second evaluation. */
  onlyB: C[];
};

/** Case, spacing, curly quotes and surrounding punctuation never make two corrections differ. */
export function correctionKey(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s"'.,;:!?()-]+|[\s"'.,;:!?()-]+$/g, "");
}

/**
 * Matches each correction in `a` to an unused one in `b` with the same
 * original text, in order, so a phrase corrected twice pairs up twice.
 */
export function diffCorrections<C extends CorrectionLike>(a: readonly C[], b: readonly C[]): CorrectionDiff<C> {
  const used = new Set<number>();
  const diff: CorrectionDiff<C> = { same: [], changed: [], onlyA: [], onlyB: [] };
  for (const x of a) {
    const key = correctionKey(x.original);
    const match = b.findIndex((y, i) => !used.has(i) && correctionKey(y.original) === key);
    if (match < 0) {
      diff.onlyA.push(x);
      continue;
    }
    used.add(match);
    const y = b[match];
    if (correctionKey(x.correction) === correctionKey(y.correction)) diff.same.push(x);
    else diff.changed.push({ a: x, b: y });
  }
  b.forEach((y, i) => {
    if (!used.has(i)) diff.onlyB.push(y);
  });
  return diff;
}

const TASK1_KIND_NAME: Readonly<Record<string, string>> = {
  line: "Line graph",
  bar: "Bar chart",
  pie: "Pie chart",
  table: "Table",
  mixed: "Mixed charts",
  process: "Process diagram",
  map: "Maps",
};

/** "Bar chart", "Opinion essay": a prompt's kind, for the history list. */
export function kindName(taskType: "task1" | "task2", subtype: string): string {
  return taskType === "task2"
    ? isTask2Type(subtype)
      ? TASK2_TYPE_NAME[subtype]
      : subtype
    : (TASK1_KIND_NAME[subtype] ?? subtype);
}

/**
 * Markings left today, shown before a re-mark or re-coach: null for an admin
 * (no daily limit), otherwise the per-user mark cap minus what is used, never
 * below zero.
 */
export function marksLeftFrom(
  role: string,
  usage: { marks: { used: number; cap: number } } | null,
): { left: number; cap: number } | null {
  if (role === "admin" || usage === null) return null;
  return { left: Math.max(0, usage.marks.cap - usage.marks.used), cap: usage.marks.cap };
}
