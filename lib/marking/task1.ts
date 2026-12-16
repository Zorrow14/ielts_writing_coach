/**
 * Task 1 marking (plan: "Marking engine").
 *
 *   markTask1   pass 0 (code checks), pass 1 (evidence against the stored
 *               visual: chart figures, a stage list, or a map change list), pass 2 (scoring, target-blind), then code's caps and
 *               the task band. One HTTP request: /api/attempts/[id]/mark.
 *   coachTask1  pass 3 (coaching, target-aware). A second request,
 *               /api/attempts/[id]/coach, so neither runs into Vercel's 60 s.
 *
 * The scoring pass is never told the target band: that is what keeps a band
 * from moving when only the target changes (tested in Phase 5).
 *
 * `generate` is injectable so tests can run the passes without the network.
 */
import * as z from "zod";
import { GeminiOutputError, generateJson, type JsonResult } from "../gemini";
import {
  applyCaps,
  codeChecks,
  countWords,
  CRITERIA,
  CRITERION_LABEL,
  taskBand,
  type CapApplied,
  type CodeChecks,
  type Criterion,
} from "./bands";
import { RUBRIC_VERSION, rubricText } from "./rubric";
import {
  coachingJsonSchema,
  coachingOutput,
  evidenceJsonSchema,
  evidenceOutput,
  scoringJsonSchema,
  scoringOutput,
  type CoachingOutput,
  type EvidenceOutput,
  type ScoringOutput,
  type StoredClaimCheck,
  type StoredCriteria,
} from "./shapes";
import { TASK1_MIN_WORDS, type KeyFeature } from "../task1/spec";
import { groundTruthText, visualGuidance, type VisualSpec } from "../task1/visual";

type Generate = (options: Parameters<typeof generateJson>[0]) => Promise<JsonResult<unknown>>;

/** Low and seeded: the same essay should score the same. */
const SCORING_CONFIG = { temperature: 0.1, seed: 7 };
const COACHING_CONFIG = { temperature: 0.4 };

// ---------------------------------------------------------------------------
// The data, as the marker sees it
// ---------------------------------------------------------------------------

function featuresText(features: KeyFeature[]): string {
  return features.map((f) => `${f.id}: ${f.text}`).join("\n");
}

// ---------------------------------------------------------------------------
// Pass 1: evidence
// ---------------------------------------------------------------------------

export const EVIDENCE_SYSTEM = [
  "You check an IELTS Academic Writing Task 1 response against the exact visual it describes: charts or tables, a process diagram, or two maps.",
  "The data given to you is the ground truth. Judge only against it, never against general knowledge.",
  "List every factual claim the essay makes about the visual (at most 40): for charts, figures, rankings, comparisons and trends; for a process, the stages, their order and what happens; for maps, the features, their places and the changes.",
  "Verdicts:",
  "- correct: matches the data. For a map, a place word is correct when it agrees with the compass position given (north-west is also north and west). Approximations are correct when reasonable (about, nearly, just over, roughly a third) and within about 5% of the true figure.",
  "- wrong_figure: a wrong detail: a number, share or ranking; a stage that does not happen or is misdescribed; a feature that is misnamed, in the wrong place, or wrongly said to be added or removed.",
  "- wrong_trend: a wrong direction or order: rose when it fell, peaked at the wrong time; stages in the wrong order; a map change described the wrong way round (enlarged when it was reduced, before when it was after).",
  "- unsupported: a claim the data cannot show (causes, predictions, figures, stages or features not in the data).",
  "Quote each claim exactly as written. The explanation names the real figure or trend.",
  "An overview is present when the essay has a sentence or two summarising the main trends, differences, stages or changes without listing details. Quote it exactly, or give an empty string.",
  "For every key feature listed, say whether the essay covers it, quoting where.",
  "Reply with JSON only.",
].join("\n");

export function evidencePrompt(question: string, specs: VisualSpec[], features: KeyFeature[], essay: string): string {
  return [
    "QUESTION:",
    question,
    "",
    "VISUAL TYPE:",
    visualGuidance(specs),
    "",
    "DATA (ground truth):",
    groundTruthText(specs),
    "",
    "KEY FEATURES (report each id):",
    featuresText(features),
    "",
    "ESSAY:",
    essay,
  ].join("\n");
}

/** Every answer-key feature, with the model's coverage; one it skipped counts as missed. */
export function mergeCoverage(
  features: KeyFeature[],
  reported: EvidenceOutput["keyFeatures"],
): StoredClaimCheck["keyFeatures"] {
  const byId = new Map(reported.map((r) => [r.id.trim(), r]));
  return features.map((f) => {
    const r = byId.get(f.id);
    return { ...f, covered: r?.covered ?? false, quote: r?.covered ? r.quote : "" };
  });
}

// ---------------------------------------------------------------------------
// Pass 2: scoring
// ---------------------------------------------------------------------------

export const SCORING_SYSTEM = [
  "You are an experienced IELTS Writing examiner scoring Academic Task 1.",
  "Score each of the four criteria with a whole band from 0 to 9, using only the band descriptors given.",
  "Be strict. Automated markers tend to over-score; when torn between two bands, give the lower.",
  "For each criterion, quote two or three short phrases exactly from the essay as evidence, and say in one sentence what keeps it from the next band up (for band 9, say it is the top band).",
  "The evidence report lists claims already checked against the data and whether there is an overview: use it for Task Achievement.",
  "A response under 150 words is under length; the descriptors treat that as a Task Achievement problem.",
  "Reply with JSON only.",
].join("\n");

export function scoringPrompt(options: {
  question: string;
  essay: string;
  checks: CodeChecks;
  claimCheck: Omit<StoredClaimCheck, "codeChecks">;
}): string {
  const { claims, overview, keyFeatures } = options.claimCheck;
  const wrong = claims.filter((c) => c.verdict !== "correct");
  const lines = [
    "BAND DESCRIPTORS:",
    rubricText(CRITERION_LABEL),
    "",
    "QUESTION:",
    options.question,
    "",
    "CODE CHECKS:",
    `Words: ${options.checks.words} (minimum ${options.checks.minWords})${options.checks.underLength ? " - UNDER LENGTH" : ""}.`,
    `Paragraphs: ${options.checks.paragraphs}.`,
    "",
    "EVIDENCE REPORT:",
    `Overview: ${overview.present ? `present ("${overview.quote}")` : "none found"}.`,
    `Claims checked: ${claims.length}; correct: ${claims.length - wrong.length}; inaccurate or unsupported: ${wrong.length}.`,
    ...wrong.map((c) => `- ${c.verdict}: "${c.quote}" (${c.explanation})`),
    `Key features covered: ${keyFeatures.filter((f) => f.covered).length} of ${keyFeatures.length}.`,
    ...keyFeatures.filter((f) => !f.covered).map((f) => `- missed: ${f.text}`),
    "",
    "ESSAY:",
    options.essay,
  ];
  return lines.join("\n");
}

export type MarkResult = {
  rubricVersion: string;
  model: string;
  claimCheck: StoredClaimCheck;
  criteria: StoredCriteria;
  capsApplied: CapApplied[];
  taskBand: number;
};

export async function markTask1(
  input: {
    question: string;
    specs: VisualSpec[];
    keyFeatures: KeyFeature[];
    essay: string;
    timeLimitSec: number | null;
    timeUsedSec: number | null;
  },
  deps: { generate?: Generate } = {},
): Promise<MarkResult> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);

  // Pass 0: code checks. Under-length is passed on; code applies no penalty.
  const checks = codeChecks({
    text: input.essay,
    minWords: TASK1_MIN_WORDS,
    timeLimitSec: input.timeLimitSec,
    timeUsedSec: input.timeUsedSec,
  });

  // Pass 1: evidence.
  const evidence = await generate({
    systemInstruction: EVIDENCE_SYSTEM,
    prompt: evidencePrompt(input.question, input.specs, input.keyFeatures, input.essay),
    jsonSchema: evidenceJsonSchema,
    validator: evidenceOutput,
    generationConfig: SCORING_CONFIG,
  });
  const ev = evidence.data as EvidenceOutput;
  const claimCheck: StoredClaimCheck = {
    codeChecks: checks,
    claims: ev.claims,
    overview: { present: ev.overview.present, quote: ev.overview.present ? ev.overview.quote : "" },
    keyFeatures: mergeCoverage(input.keyFeatures, ev.keyFeatures),
  };

  // Pass 2: scoring, target-blind.
  const scoring = await generate({
    systemInstruction: SCORING_SYSTEM,
    prompt: scoringPrompt({ question: input.question, essay: input.essay, checks, claimCheck }),
    jsonSchema: scoringJsonSchema,
    validator: scoringOutput,
    generationConfig: SCORING_CONFIG,
  });
  const scores = scoring.data as ScoringOutput;

  const modelBands = Object.fromEntries(CRITERIA.map((c) => [c, scores[c].band])) as Record<Criterion, number>;
  const { bands, caps } = applyCaps(modelBands, { overviewPresent: claimCheck.overview.present });
  const criteria = Object.fromEntries(
    CRITERIA.map((c) => [
      c,
      {
        band: bands[c],
        modelBand: modelBands[c],
        evidence: scores[c].evidence,
        whyNotNextBand: scores[c].why_not_next_band,
      },
    ]),
  ) as StoredCriteria;

  return {
    rubricVersion: RUBRIC_VERSION,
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

/**
 * A model answer under the task's own minimum would teach the wrong thing.
 * The coaching call often comes back short (it writes many fields at once),
 * so a short one gets one dedicated lengthening call; see coachTask1. The
 * prompts aim well above the minimum because the model undershoots word
 * targets.
 */
export const MODEL_ANSWER_MIN_WORDS = 150;

const longModelAnswer = z.object({
  modelAnswer: z.string().refine((text) => countWords(text) >= MODEL_ANSWER_MIN_WORDS, {
    message: `modelAnswer must be at least ${MODEL_ANSWER_MIN_WORDS} words`,
  }),
});
const longModelAnswerJsonSchema = {
  type: "object",
  properties: { modelAnswer: { type: "string" } },
  required: ["modelAnswer"],
} as const;

export const LENGTHEN_SYSTEM = [
  "You write IELTS Academic Writing Task 1 model answers.",
  `Rewrite the draft model answer below as a complete answer of about 230 words. It is too short now; it must end up well over ${MODEL_ANSWER_MIN_WORDS} words.`,
  "Keep its level and style. Four paragraphs separated by blank lines: introduction (2 sentences), overview (2 sentences), and two detail paragraphs of 4 to 5 sentences each, reporting specific details as the visual type says.",
  "Add detail only from the data given, and get every figure, stage and change right. Plain text only. Reply with JSON only.",
].join("\n");

export const COACHING_SYSTEM = [
  "You are an IELTS Writing coach. The essay has already been scored; do not re-score it.",
  "Coach towards the learner's target band.",
  "- topFixes: the three changes that would raise the score most, each one short imperative sentence.",
  "- corrections: up to 12 real errors. 'original' is copied exactly from the essay (a few words, not whole sentences).",
  "- paragraphRewrite: copy the weakest paragraph exactly, then rewrite it at the target band.",
  "- vocabulary: up to 8 phrases useful for describing this kind of visual, with meaning and an example.",
  `- modelAnswer: about 220 words (well over ${MODEL_ANSWER_MIN_WORDS}) at the target band, in four paragraphs separated by blank lines: introduction (2 sentences), overview (2 sentences), and two detail paragraphs of 4 to 5 sentences each that report specific details as the visual type says. Use only details from the data, and get every figure, stage and change right.`,
  "Plain text only, no markdown. Reply with JSON only.",
].join("\n");

export function coachingPrompt(options: {
  targetBand: string;
  question: string;
  specs: VisualSpec[];
  essay: string;
  criteria: StoredCriteria;
}): string {
  return [
    `TARGET BAND: ${options.targetBand}`,
    "",
    "SCORES (AI estimate):",
    ...CRITERIA.map(
      (c) => `${CRITERION_LABEL[c]}: ${options.criteria[c].band}. Not higher because: ${options.criteria[c].whyNotNextBand}`,
    ),
    "",
    "QUESTION:",
    options.question,
    "",
    "VISUAL TYPE:",
    visualGuidance(options.specs),
    "",
    "DATA (ground truth for the model answer):",
    groundTruthText(options.specs),
    "",
    "ESSAY:",
    options.essay,
  ].join("\n");
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Drops corrections whose `original` is not actually in the essay, so every annotation can be placed. */
export function keepPlaceable(essay: string, corrections: CoachingOutput["corrections"]): CoachingOutput["corrections"] {
  const haystack = squash(essay);
  const seen = new Set<string>();
  return corrections.filter((c) => {
    const needle = squash(c.original);
    if (!needle || !haystack.includes(needle) || seen.has(needle)) return false;
    seen.add(needle);
    return squash(c.correction) !== needle;
  });
}

export async function coachTask1(
  input: {
    targetBand: string;
    question: string;
    specs: VisualSpec[];
    essay: string;
    criteria: StoredCriteria;
  },
  deps: { generate?: Generate } = {},
): Promise<{ coaching: CoachingOutput; model: string }> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);
  const result = await generate({
    systemInstruction: COACHING_SYSTEM,
    prompt: coachingPrompt(input),
    jsonSchema: coachingJsonSchema,
    validator: coachingOutput,
    generationConfig: COACHING_CONFIG,
  });
  let coaching = result.data as CoachingOutput;

  if (countWords(coaching.modelAnswer) < MODEL_ANSWER_MIN_WORDS) {
    try {
      const longer = await generate({
        systemInstruction: LENGTHEN_SYSTEM,
        prompt: [
          `TARGET BAND: ${input.targetBand}`,
          "",
          visualGuidance(input.specs),
          "",
          "DATA:",
          groundTruthText(input.specs),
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
      // Still short after two tries: keep the coaching, with the shorter answer,
      // rather than lose the fixes and corrections as well.
      if (!(error instanceof GeminiOutputError)) throw error;
    }
  }

  return {
    coaching: { ...coaching, corrections: keepPlaceable(input.essay, coaching.corrections) },
    model: result.model,
  };
}
