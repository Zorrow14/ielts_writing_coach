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
 * evaluations.coaching moves pending -> running -> ready. A failed pass 3 goes
 * back to pending, so it can be asked for again; the scores never change.
 */
export type StoredCoaching =
  | { status: "pending" }
  | { status: "running"; startedAt: string }
  | ({ status: "ready"; targetBand: string; model: string } & CoachingOutput);

export type { CapApplied };
