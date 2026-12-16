/**
 * Marking arithmetic and code checks (plan: "Marking engine", pass 0).
 *
 * Everything here is outside the model on purpose: models average and round
 * unreliably, and a wrong band is the most visible error the app can make.
 * Pure, relative imports only, so the tests run it directly.
 */

export const CRITERIA = [
  "task_achievement",
  "coherence_cohesion",
  "lexical_resource",
  "grammatical_range_accuracy",
] as const;
export type Criterion = (typeof CRITERIA)[number];

export const CRITERION_LABEL: Readonly<Record<Criterion, string>> = {
  task_achievement: "Task Achievement",
  coherence_cohesion: "Coherence and Cohesion",
  lexical_resource: "Lexical Resource",
  grammatical_range_accuracy: "Grammatical Range and Accuracy",
};

/**
 * Task 2 calls its first criterion Task Response. The stored key stays
 * `task_achievement` for both tasks, so criteria have one shape everywhere.
 */
export const TASK2_CRITERION_LABEL: Readonly<Record<Criterion, string>> = {
  ...CRITERION_LABEL,
  task_achievement: "Task Response",
};

export function criterionLabels(task: "task1" | "task2"): Readonly<Record<Criterion, string>> {
  return task === "task2" ? TASK2_CRITERION_LABEL : CRITERION_LABEL;
}

/** The examiners' abbreviations, for table columns: TA (Task 1) or TR (Task 2), CC, LR, GRA. */
export function criterionShort(task: "task1" | "task2"): Readonly<Record<Criterion, string>> {
  return {
    task_achievement: task === "task2" ? "TR" : "TA",
    coherence_cohesion: "CC",
    lexical_resource: "LR",
    grammatical_range_accuracy: "GRA",
  };
}

/** A change between two bands as signed text: "+0.5", "−1.0", "±0". */
export function formatDelta(delta: number): string {
  if (Math.abs(delta) < 1e-9) return "±0";
  return delta > 0 ? `+${delta.toFixed(1)}` : `−${Math.abs(delta).toFixed(1)}`;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Paragraphs are separated by a blank line, or by a single line break. */
export function countParagraphs(text: string): number {
  return text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean).length;
}

/**
 * The IELTS rounding rule: to the nearest half band, with .25 rounding up to
 * .5 and .75 up to the next whole band. Means of four whole bands only ever
 * land on quarters, so the epsilon only absorbs float noise.
 */
export function roundHalfBand(value: number): number {
  return Math.floor(value * 2 + 0.5 + 1e-9) / 2;
}

/** The task band: the mean of the four criterion bands, rounded. */
export function taskBand(bands: Readonly<Record<Criterion, number>>): number {
  const sum = CRITERIA.reduce((total, c) => total + bands[c], 0);
  return roundHalfBand(sum / CRITERIA.length);
}

/**
 * Writing band = (Task 1 + 2 x Task 2) / 3, rounded the same way (plan:
 * "Marking engine"). Task 2 counts twice as much as Task 1.
 */
export function writingBand(task1: number, task2: number): number {
  return roundHalfBand((task1 + 2 * task2) / 3);
}

/**
 * Target bands the app coaches towards (plan: 7, 7.5, 8 and 9), as stored in
 * users.target_band and attempts.target_band. lib/db/schema.ts keeps its own
 * copy for the check constraints (a unit test keeps the two equal); this one
 * is safe to import in the browser.
 */
export const TARGET_BANDS = ["7.0", "7.5", "8.0", "9.0"] as const;
export type TargetBand = (typeof TARGET_BANDS)[number];

/** The band shown as text, always with one decimal: "6.5", "7.0". */
export function formatBand(band: number): string {
  return band.toFixed(1);
}

export type CodeChecks = {
  words: number;
  paragraphs: number;
  minWords: number;
  underLength: boolean;
  timeLimitSec: number | null;
  timeUsedSec: number | null;
  overTime: boolean;
};

export function codeChecks(options: {
  text: string;
  minWords: number;
  timeLimitSec: number | null;
  timeUsedSec: number | null;
}): CodeChecks {
  const words = countWords(options.text);
  return {
    words,
    paragraphs: countParagraphs(options.text),
    minWords: options.minWords,
    underLength: words < options.minWords,
    timeLimitSec: options.timeLimitSec,
    timeUsedSec: options.timeUsedSec,
    overTime:
      options.timeLimitSec !== null &&
      options.timeUsedSec !== null &&
      options.timeUsedSec > options.timeLimitSec,
  };
}

/** The Task Achievement ceiling when pass 1 finds no clear overview. */
export const NO_OVERVIEW_TA_CAP = 5;

export type CapApplied = { code: string; message: string };

/**
 * Descriptor caps, applied in code after scoring. Returns the capped bands
 * and what was applied, so the result page can say why a band is lower than
 * the model gave.
 */
export function applyCaps(
  bands: Readonly<Record<Criterion, number>>,
  facts: { overviewPresent: boolean },
): { bands: Record<Criterion, number>; caps: CapApplied[] } {
  const out = { ...bands };
  const caps: CapApplied[] = [];
  if (!facts.overviewPresent && out.task_achievement > NO_OVERVIEW_TA_CAP) {
    caps.push({
      code: "ta_no_overview",
      message: `Task Achievement capped at ${NO_OVERVIEW_TA_CAP}: no clear overview was found, and the band 5 descriptor describes a response with no clear overview.`,
    });
    out.task_achievement = NO_OVERVIEW_TA_CAP;
  }
  return { bands: out, caps };
}

/**
 * The Task Response ceiling for Task 2. The band 5 descriptor reads "the main
 * parts of the prompt are incompletely addressed" and "a position is
 * expressed", so a response that leaves a part of the question unanswered, or
 * gives no position when the question asks for one, cannot go above 5.
 */
export const TASK2_TR_CAP = 5;

export function applyTask2Caps(
  bands: Readonly<Record<Criterion, number>>,
  facts: { partsMissed: string[]; positionRequired: boolean; positionPresent: boolean },
): { bands: Record<Criterion, number>; caps: CapApplied[] } {
  const out = { ...bands };
  const caps: CapApplied[] = [];
  if (facts.partsMissed.length > 0 && out.task_achievement > TASK2_TR_CAP) {
    const which = facts.partsMissed.length === 1 ? "one part of the question was" : `${facts.partsMissed.length} parts of the question were`;
    caps.push({
      code: "tr_part_missing",
      message: `Task Response capped at ${TASK2_TR_CAP}: ${which} not answered, and the band 5 descriptor describes the main parts of the prompt as incompletely addressed.`,
    });
    out.task_achievement = TASK2_TR_CAP;
  }
  if (facts.positionRequired && !facts.positionPresent && out.task_achievement > TASK2_TR_CAP) {
    caps.push({
      code: "tr_no_position",
      message: `Task Response capped at ${TASK2_TR_CAP}: the question asks for your view and no clear position was found.`,
    });
    out.task_achievement = TASK2_TR_CAP;
  }
  return { bands: out, caps };
}
