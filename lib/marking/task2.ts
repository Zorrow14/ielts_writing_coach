/**
 * Task 2 marking (plan: "Marking engine"; Phase 4). The same engine as Task 1
 * (lib/marking/task1.ts), with the question's parts checklist as the ground
 * truth instead of a visual:
 *
 *   markTask2   pass 0 (code checks: 250 words), pass 1 (evidence: position,
 *               main ideas, and every part of the question as fully, partly
 *               or not answered), pass 2 (scoring, target-blind, with the
 *               Task 2 rubric), then code's caps and the task band.
 *   coachTask2  pass 3 (coaching, target-aware), with a model answer of at
 *               least 250 words.
 *
 * `generate` is injectable so tests run the passes without the network.
 */
import * as z from "zod";
import { GeminiOutputError, generateJson, type JsonResult } from "../gemini";
import {
  applyTask2Caps,
  codeChecks,
  countWords,
  CRITERIA,
  TASK2_CRITERION_LABEL,
  taskBand,
  type CapApplied,
  type CodeChecks,
  type Criterion,
} from "./bands";
import { rubricText, TASK2_RUBRIC, TASK2_RUBRIC_VERSION } from "./rubric";
import {
  coachingJsonSchema,
  coachingOutput,
  scoringJsonSchema,
  scoringOutput,
  task2EvidenceJsonSchema,
  task2EvidenceOutput,
  type CoachingOutput,
  type ScoringOutput,
  type StoredCriteria,
  type StoredTask2Check,
  type Task2EvidenceOutput,
} from "./shapes";
import { keepPlaceable } from "./task1";
import { TASK2_MIN_WORDS, type Task2Part } from "../task2/spec";

type Generate = (options: Parameters<typeof generateJson>[0]) => Promise<JsonResult<unknown>>;

/** As Task 1: low and seeded, so the same essay scores the same. */
const SCORING_CONFIG = { temperature: 0.1, seed: 7 };
const COACHING_CONFIG = { temperature: 0.4 };

function partsText(parts: Task2Part[]): string {
  return parts.map((p) => `${p.id}: ${p.text}`).join("\n");
}

// ---------------------------------------------------------------------------
// Pass 1: evidence
// ---------------------------------------------------------------------------

export const TASK2_EVIDENCE_SYSTEM = [
  "You analyse an IELTS Academic Writing Task 2 essay against its question. You do not score it.",
  "position: present is true only when the essay states a clear view on the question (agree, disagree, partly agree, which side it favours, whether advantages outweigh). Quote the clearest sentence that states it exactly, and summarise it in a few words. A question that does not ask for a view may still get one; report what the essay does.",
  "mainIdeas: the essay's main supporting ideas (at most 8), each quoted where it is made. developed is true only when the idea is explained and supported with a reason, example or consequence, not just stated.",
  "parts: for every part of the question listed, judge how the essay answers it:",
  "- full: answered directly and developed.",
  "- partial: mentioned or answered only briefly, vaguely, or only in the conclusion.",
  "- none: not answered at all, or the essay answers a different question.",
  "Quote where each part is answered exactly (or an empty string for none), with a one-line comment.",
  "Judge only what the essay says. Reply with JSON only.",
].join("\n");

export function task2EvidencePrompt(question: string, parts: Task2Part[], essay: string): string {
  return ["QUESTION:", question, "", "PARTS OF THE QUESTION (report each id):", partsText(parts), "", "ESSAY:", essay].join("\n");
}

/** Every part of the answer key, with the model's coverage; one it skipped counts as not answered. */
export function mergeParts(parts: Task2Part[], reported: Task2EvidenceOutput["parts"]): StoredTask2Check["parts"] {
  const byId = new Map(reported.map((r) => [r.id.trim(), r]));
  return parts.map((p) => {
    const r = byId.get(p.id);
    if (!r) return { ...p, coverage: "none", quote: "", comment: "Not reported by the marker; treated as not answered." };
    return { ...p, coverage: r.coverage, quote: r.coverage === "none" ? "" : r.quote, comment: r.comment };
  });
}

// ---------------------------------------------------------------------------
// Pass 2: scoring
// ---------------------------------------------------------------------------

export const TASK2_SCORING_SYSTEM = [
  "You are an experienced IELTS Writing examiner scoring Academic Task 2.",
  "Score each of the four criteria with a whole band from 0 to 9, using only the band descriptors given. The key task_achievement holds Task Response.",
  "Be strict. Automated markers tend to over-score; when torn between two bands, give the lower.",
  "For each criterion, quote two or three short phrases exactly from the essay as evidence, and say in one sentence what keeps it from the next band up (for band 9, say it is the top band).",
  "The evidence report lists the position, the main ideas and how fully each part of the question is answered: use it for Task Response.",
  `A response under ${TASK2_MIN_WORDS} words is under length; the descriptors treat that as a Task Response problem.`,
  "Reply with JSON only.",
].join("\n");

export function task2ScoringPrompt(options: {
  question: string;
  essay: string;
  checks: CodeChecks;
  evidence: Omit<StoredTask2Check, "codeChecks" | "kind">;
}): string {
  const { position, positionRequired, mainIdeas, parts } = options.evidence;
  return [
    "BAND DESCRIPTORS:",
    rubricText(TASK2_CRITERION_LABEL, TASK2_RUBRIC),
    "",
    "QUESTION:",
    options.question,
    "",
    "CODE CHECKS:",
    `Words: ${options.checks.words} (minimum ${options.checks.minWords})${options.checks.underLength ? " - UNDER LENGTH" : ""}.`,
    `Paragraphs: ${options.checks.paragraphs}.`,
    "",
    "EVIDENCE REPORT:",
    `Position${positionRequired ? " (the question asks for one)" : ""}: ${position.present ? `"${position.quote}" (${position.summary})` : "none found"}.`,
    `Main ideas: ${mainIdeas.length}; developed: ${mainIdeas.filter((m) => m.developed).length}.`,
    ...mainIdeas.map((m) => `- ${m.developed ? "developed" : "not developed"}: ${m.idea}`),
    "Parts of the question:",
    ...parts.map((p) => `- ${p.coverage}: ${p.text}${p.comment ? ` (${p.comment})` : ""}`),
    "",
    "ESSAY:",
    options.essay,
  ].join("\n");
}

export type Task2MarkResult = {
  rubricVersion: string;
  model: string;
  claimCheck: StoredTask2Check;
  criteria: StoredCriteria;
  capsApplied: CapApplied[];
  taskBand: number;
};

export async function markTask2(
  input: {
    question: string;
    parts: Task2Part[];
    positionRequired: boolean;
    essay: string;
    timeLimitSec: number | null;
    timeUsedSec: number | null;
  },
  deps: { generate?: Generate } = {},
): Promise<Task2MarkResult> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);

  // Pass 0: code checks. Under-length is passed on; code applies no penalty.
  const checks = codeChecks({
    text: input.essay,
    minWords: TASK2_MIN_WORDS,
    timeLimitSec: input.timeLimitSec,
    timeUsedSec: input.timeUsedSec,
  });

  // Pass 1: evidence.
  const evidence = await generate({
    systemInstruction: TASK2_EVIDENCE_SYSTEM,
    prompt: task2EvidencePrompt(input.question, input.parts, input.essay),
    jsonSchema: task2EvidenceJsonSchema,
    validator: task2EvidenceOutput,
    generationConfig: SCORING_CONFIG,
  });
  const ev = evidence.data as Task2EvidenceOutput;
  const claimCheck: StoredTask2Check = {
    kind: "task2",
    codeChecks: checks,
    position: ev.position.present ? ev.position : { present: false, quote: "", summary: "" },
    positionRequired: input.positionRequired,
    mainIdeas: ev.mainIdeas,
    parts: mergeParts(input.parts, ev.parts),
  };

  // Pass 2: scoring, target-blind.
  const scoring = await generate({
    systemInstruction: TASK2_SCORING_SYSTEM,
    prompt: task2ScoringPrompt({ question: input.question, essay: input.essay, checks, evidence: claimCheck }),
    jsonSchema: scoringJsonSchema,
    validator: scoringOutput,
    generationConfig: SCORING_CONFIG,
  });
  const scores = scoring.data as ScoringOutput;

  const modelBands = Object.fromEntries(CRITERIA.map((c) => [c, scores[c].band])) as Record<Criterion, number>;
  const { bands, caps } = applyTask2Caps(modelBands, {
    partsMissed: claimCheck.parts.filter((p) => p.coverage === "none").map((p) => p.id),
    positionRequired: claimCheck.positionRequired,
    positionPresent: claimCheck.position.present,
  });
  const criteria = Object.fromEntries(
    CRITERIA.map((c) => [
      c,
      { band: bands[c], modelBand: modelBands[c], evidence: scores[c].evidence, whyNotNextBand: scores[c].why_not_next_band },
    ]),
  ) as StoredCriteria;

  return {
    rubricVersion: TASK2_RUBRIC_VERSION,
    model: scoring.model,
    claimCheck,
    criteria,
    capsApplied: caps,
    taskBand: taskBand(bands),
  };
}

// ---------------------------------------------------------------------------
// Pass 3: coaching, target-aware
// ---------------------------------------------------------------------------

/** A model answer under the task's own minimum would teach the wrong thing (see coachTask1). */
export const TASK2_MODEL_ANSWER_MIN_WORDS = TASK2_MIN_WORDS;

const longModelAnswer = z.object({
  modelAnswer: z.string().refine((text) => countWords(text) >= TASK2_MODEL_ANSWER_MIN_WORDS, {
    message: `modelAnswer must be at least ${TASK2_MODEL_ANSWER_MIN_WORDS} words`,
  }),
});
const longModelAnswerJsonSchema = {
  type: "object",
  properties: { modelAnswer: { type: "string" } },
  required: ["modelAnswer"],
} as const;

export const TASK2_LENGTHEN_SYSTEM = [
  "You write IELTS Academic Writing Task 2 model answers.",
  `Rewrite the draft model answer below as a complete essay of about 320 words. It is too short now; it must end up well over ${TASK2_MODEL_ANSWER_MIN_WORDS} words.`,
  "Keep its level, position and style. Four or five paragraphs separated by blank lines: an introduction that answers the question, two or three body paragraphs that each develop one main idea with a reason and an example, and a conclusion.",
  "Answer every part of the question. Plain text only. Reply with JSON only.",
].join("\n");

export const TASK2_COACHING_SYSTEM = [
  "You are an IELTS Writing coach. The essay has already been scored; do not re-score it.",
  "Coach towards the learner's target band.",
  "- topFixes: the three changes that would raise the score most, each one short imperative sentence. Name any part of the question left unanswered.",
  "- corrections: up to 12 real errors. 'original' is copied exactly from the essay (a few words, not whole sentences).",
  "- paragraphRewrite: copy the weakest paragraph exactly, then rewrite it at the target band.",
  "- vocabulary: up to 8 topic phrases or collocations useful for this question, with meaning and an example.",
  `- modelAnswer: about 300 words (well over ${TASK2_MODEL_ANSWER_MIN_WORDS}) at the target band, in four or five paragraphs separated by blank lines: an introduction that answers the question and states a clear position where one is asked for, two or three body paragraphs that each develop one main idea with a reason and an example, and a conclusion. Answer every part of the question listed.`,
  "Plain text only, no markdown. Reply with JSON only.",
].join("\n");

export function task2CoachingPrompt(options: {
  targetBand: string;
  question: string;
  parts: Task2Part[];
  essay: string;
  criteria: StoredCriteria;
}): string {
  return [
    `TARGET BAND: ${options.targetBand}`,
    "",
    "SCORES (AI estimate):",
    ...CRITERIA.map(
      (c) => `${TASK2_CRITERION_LABEL[c]}: ${options.criteria[c].band}. Not higher because: ${options.criteria[c].whyNotNextBand}`,
    ),
    "",
    "QUESTION:",
    options.question,
    "",
    "PARTS OF THE QUESTION (the model answer must answer each):",
    partsText(options.parts),
    "",
    "ESSAY:",
    options.essay,
  ].join("\n");
}

export async function coachTask2(
  input: {
    targetBand: string;
    question: string;
    parts: Task2Part[];
    essay: string;
    criteria: StoredCriteria;
  },
  deps: { generate?: Generate } = {},
): Promise<{ coaching: CoachingOutput; model: string }> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);
  const result = await generate({
    systemInstruction: TASK2_COACHING_SYSTEM,
    prompt: task2CoachingPrompt(input),
    jsonSchema: coachingJsonSchema,
    validator: coachingOutput,
    generationConfig: COACHING_CONFIG,
  });
  let coaching = result.data as CoachingOutput;

  if (countWords(coaching.modelAnswer) < TASK2_MODEL_ANSWER_MIN_WORDS) {
    try {
      const longer = await generate({
        systemInstruction: TASK2_LENGTHEN_SYSTEM,
        prompt: [
          `TARGET BAND: ${input.targetBand}`,
          "",
          "QUESTION:",
          input.question,
          "",
          "PARTS OF THE QUESTION:",
          partsText(input.parts),
          "",
          "DRAFT MODEL ANSWER:",
          coaching.modelAnswer,
        ].join("\n"),
        jsonSchema: longModelAnswerJsonSchema,
        validator: longModelAnswer,
        generationConfig: COACHING_CONFIG,
      });
      coaching = { ...coaching, modelAnswer: (longer.data as { modelAnswer: string }).modelAnswer };
    } catch (error) {
      // Still short after two tries: keep the coaching, with the shorter answer.
      if (!(error instanceof GeminiOutputError)) throw error;
    }
  }

  return {
    coaching: { ...coaching, corrections: keepPlaceable(input.essay, coaching.corrections) },
    model: result.model,
  };
}
