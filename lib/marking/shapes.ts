/**
 * The shapes of what marking returns and stores: the Zod gates for the three
 * Gemini passes, and the JSON kept in evaluations.claim_check, .criteria and
 * .coaching.
 *
 * Zod only, no server code, so the result page can read these types. The
 * mistake categories repeat lib/db/schema.ts's enum (importing the schema here
 * would drag Drizzle into the browser); tests/unit/marking.test.ts keeps the
 * two lists equal.
 */
import * as z from "zod";
import { CRITERIA, type CapApplied, type CodeChecks, type Criterion } from "./bands";
import type { KeyFeature } from "../task1/spec";
import type { Task2Part } from "../task2/spec";

export const MISTAKE_CATEGORIES = [
  "article",
  "preposition",
  "countability",
  "agreement",
  "tense",
  "word_form",
  "word_choice",
  "collocation",
  "spelling",
  "punctuation",
  "sentence_structure",
  "cohesion",
  "register",
  "repetition",
  "other",
] as const;
export type MistakeCategory = (typeof MISTAKE_CATEGORIES)[number];

export const CLAIM_VERDICTS = ["correct", "wrong_figure", "wrong_trend", "unsupported"] as const;
export type ClaimVerdict = (typeof CLAIM_VERDICTS)[number];

// ---------------------------------------------------------------------------
// Pass 1: evidence
// ---------------------------------------------------------------------------

export const evidenceOutput = z.object({
  claims: z
    .array(
      z.object({
        quote: z.string().min(1),
        verdict: z.enum(CLAIM_VERDICTS),
        explanation: z.string(),
      }),
    )
    .max(40),
  overview: z.object({ present: z.boolean(), quote: z.string() }),
  keyFeatures: z.array(z.object({ id: z.string(), covered: z.boolean(), quote: z.string() })),
});
export type EvidenceOutput = z.infer<typeof evidenceOutput>;

export const evidenceJsonSchema = {
  type: "object",
  properties: {
    claims: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quote: { type: "string", description: "The claim, quoted exactly from the essay." },
          verdict: { type: "string", enum: [...CLAIM_VERDICTS] },
          explanation: { type: "string", description: "One line, citing the real figure or trend from the data." },
        },
        required: ["quote", "verdict", "explanation"],
      },
    },
    overview: {
      type: "object",
      properties: {
        present: { type: "boolean" },
        quote: { type: "string", description: "The overview sentence(s) quoted exactly, or an empty string." },
      },
      required: ["present", "quote"],
    },
    keyFeatures: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          covered: { type: "boolean" },
          quote: { type: "string", description: "Where the essay covers it, quoted exactly, or an empty string." },
        },
        required: ["id", "covered", "quote"],
      },
    },
  },
  required: ["claims", "overview", "keyFeatures"],
} as const;

/**
 * Task 2's pass 1: the position, the main ideas, and how fully each part of
 * the question is answered. There is no data to check claims against; the
 * parts checklist (prompts.answer_key) is the ground truth instead.
 */
export const PART_COVERAGE = ["full", "partial", "none"] as const;
export type PartCoverage = (typeof PART_COVERAGE)[number];

export const task2EvidenceOutput = z.object({
  position: z.object({ present: z.boolean(), quote: z.string(), summary: z.string() }),
  mainIdeas: z
    .array(z.object({ idea: z.string().min(1), quote: z.string(), developed: z.boolean() }))
    .max(10),
  parts: z.array(z.object({ id: z.string(), coverage: z.enum(PART_COVERAGE), quote: z.string(), comment: z.string() })),
});
export type Task2EvidenceOutput = z.infer<typeof task2EvidenceOutput>;

export const task2EvidenceJsonSchema = {
  type: "object",
  properties: {
    position: {
      type: "object",
      properties: {
        present: { type: "boolean", description: "True when the essay states a clear position on the question." },
        quote: { type: "string", description: "The sentence stating the position, quoted exactly, or an empty string." },
        summary: { type: "string", description: "The position in a few words, or an empty string." },
      },
      required: ["present", "quote", "summary"],
    },
    mainIdeas: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          idea: { type: "string", description: "The idea in a few words." },
          quote: { type: "string", description: "Where it is made, quoted exactly." },
          developed: { type: "boolean", description: "True when it is explained and supported, not just stated." },
        },
        required: ["idea", "quote", "developed"],
      },
    },
    parts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          coverage: { type: "string", enum: [...PART_COVERAGE] },
          quote: { type: "string", description: "Where the essay answers it, quoted exactly, or an empty string." },
          comment: { type: "string", description: "One line on how well it is answered." },
        },
        required: ["id", "coverage", "quote", "comment"],
      },
    },
  },
  required: ["position", "mainIdeas", "parts"],
} as const;

// ---------------------------------------------------------------------------
// Pass 2: scoring (target-blind)
// ---------------------------------------------------------------------------

const criterionOutput = z.object({
  band: z.number().int().min(0).max(9),
  evidence: z.array(z.string().min(1)).min(1).max(3),
  why_not_next_band: z.string().min(1),
});

export const scoringOutput = z.object({
  task_achievement: criterionOutput,
  coherence_cohesion: criterionOutput,
  lexical_resource: criterionOutput,
  grammatical_range_accuracy: criterionOutput,
});
export type ScoringOutput = z.infer<typeof scoringOutput>;

const criterionJsonSchema = {
  type: "object",
  properties: {
    band: { type: "integer", description: "A whole band from 0 to 9." },
    evidence: {
      type: "array",
      items: { type: "string" },
      minItems: 2,
      maxItems: 3,
      description: "Two or three short phrases quoted exactly from the essay.",
    },
    why_not_next_band: { type: "string", description: "One sentence: what keeps this from the next band up." },
  },
  required: ["band", "evidence", "why_not_next_band"],
} as const;

export const scoringJsonSchema = {
  type: "object",
  properties: Object.fromEntries(CRITERIA.map((c) => [c, criterionJsonSchema])),
  required: [...CRITERIA],
} as const;

// ---------------------------------------------------------------------------
// Pass 3: coaching (target-aware)
// ---------------------------------------------------------------------------

export const coachingOutput = z.object({
  topFixes: z.array(z.string().min(1)).min(1).max(3),
  corrections: z
    .array(
      z.object({
        original: z.string().min(1),
        correction: z.string().min(1),
        category: z.enum(MISTAKE_CATEGORIES),
        reason: z.string(),
      }),
    )
    .max(15),
  paragraphRewrite: z.object({ original: z.string(), rewritten: z.string() }),
  vocabulary: z
    .array(z.object({ phrase: z.string().min(1), meaning: z.string(), example: z.string() }))
    .max(10),
  modelAnswer: z.string().min(1),
});
export type CoachingOutput = z.infer<typeof coachingOutput>;

export const coachingJsonSchema = {
  type: "object",
  properties: {
    topFixes: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 3 },
    corrections: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        properties: {
          original: { type: "string", description: "The faulty words, copied exactly from the essay." },
          correction: { type: "string" },
          category: { type: "string", enum: [...MISTAKE_CATEGORIES] },
          reason: { type: "string", description: "One line." },
        },
        required: ["original", "correction", "category", "reason"],
      },
    },
    paragraphRewrite: {
      type: "object",
      properties: {
        original: { type: "string", description: "The weakest paragraph, copied exactly." },
        rewritten: { type: "string" },
      },
      required: ["original", "rewritten"],
    },
    vocabulary: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          phrase: { type: "string" },
          meaning: { type: "string" },
          example: { type: "string" },
        },
        required: ["phrase", "meaning", "example"],
      },
    },
    modelAnswer: { type: "string" },
  },
  required: ["topFixes", "corrections", "paragraphRewrite", "vocabulary", "modelAnswer"],
} as const;

// ---------------------------------------------------------------------------
// What is stored
// ---------------------------------------------------------------------------

export type StoredClaimCheck = {
  codeChecks: CodeChecks;
  claims: EvidenceOutput["claims"];
  overview: EvidenceOutput["overview"];
  /** Every key feature from the answer key, with the marker's coverage. */
  keyFeatures: Array<KeyFeature & { covered: boolean; quote: string }>;
};

/**
 * What evaluations.claim_check holds for Task 2. `kind` tells it apart from a
 * Task 1 check (Task 1 rows, stored before Task 2 existed, carry no kind).
 */
export type StoredTask2Check = {
  kind: "task2";
  codeChecks: CodeChecks;
  position: Task2EvidenceOutput["position"];
  positionRequired: boolean;
  mainIdeas: Task2EvidenceOutput["mainIdeas"];
  /** Every part from the answer key, with the marker's coverage. */
  parts: Array<Task2Part & { coverage: PartCoverage; quote: string; comment: string }>;
};

export type StoredEvidence = StoredClaimCheck | StoredTask2Check;

export function isTask2Check(check: StoredEvidence): check is StoredTask2Check {
  return (check as { kind?: unknown }).kind === "task2";
}

export type StoredCriterion = {
  /** After code's caps. */
  band: number;
  /** What the model gave, before caps. */
  modelBand: number;
  evidence: string[];
  whyNotNextBand: string;
};

export type StoredCriteria = Record<Criterion, StoredCriterion>;

/**
 * `recoachOf` marks a re-coach (Phase 8): a row whose scores were copied from
 * that evaluation, coached again at another target band.
 */
export type ReadyCoaching = { status: "ready"; targetBand: string; model: string; recoachOf?: string } & CoachingOutput;

/**
 * evaluations.coaching moves pending -> running -> ready. A failed pass 3 goes
 * back to pending, so it can be asked for again; the scores never change.
 *
 * Coaching again at a new target band inserts a new row (Phase 8), so ready
 * coaching never changes. `previous` is only on rows that Phase 5 coached
 * again in place.
 */
export type StoredCoaching =
  | { status: "pending" }
  | { status: "running"; startedAt: string; previous?: ReadyCoaching }
  | ReadyCoaching;

export type { CapApplied };
