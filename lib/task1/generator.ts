/**
 * The Task 1 chart generator (plan: "Task 1 visual generation").
 *
 *   type + topic -> Gemini writes the chart(s) and a one-line description
 *                -> code validates (lib/task1/spec.ts)
 *                -> invalid: the errors go back to Gemini, at most twice
 *                -> still invalid: VisualRejectedError, and the learner asks again
 *
 * The task instruction and the key features are written by code, not here:
 * Gemini only supplies numbers, labels and the description sentence.
 *
 * `generate` is injectable so the repair loop is tested without the network.
 */
import * as z from "zod";
import { generateJson, LOW_TEMPERATURE, type JsonResult } from "../gemini";
import {
  KIND_NAME,
  LIMITS,
  validateVisuals,
  type ChartKind,
  type ChartSpec,
  type ChartSubtype,
} from "./spec";

/** Raised when the charts are still invalid after the repairs. */
export class VisualRejectedError extends Error {
  constructor(readonly problems: string[]) {
    super(`The generated chart failed validation after repairs: ${problems.slice(0, 3).join(" ")}`);
    this.name = "VisualRejectedError";
  }
}

export const MAX_REPAIRS = 2;
/** No repair starts after this, so the whole request stays inside Vercel's 60 s. */
export const REPAIR_DEADLINE_MS = 35_000;

/** Pairs a mixed prompt can use: two different kinds that sit well together. */
export const MIXED_PAIRS: ReadonlyArray<readonly [ChartKind, ChartKind]> = [
  ["bar", "pie"],
  ["line", "table"],
  ["line", "bar"],
  ["table", "pie"],
  ["bar", "table"],
  ["line", "pie"],
];

/** Broad areas, so an empty topic still gives variety. The model invents the rest. */
export const TOPIC_AREAS = [
  "energy",
  "transport",
  "education",
  "tourism",
  "food and diet",
  "health",
  "the environment",
  "technology use",
  "employment",
  "housing",
  "leisure activities",
  "water use",
  "waste and recycling",
  "agriculture",
  "shopping",
  "population",
  "media and communication",
  "sport",
] as const;

// ---------------------------------------------------------------------------
// Schemas: Zod is the gate; the JSON Schema only steers the model
// ---------------------------------------------------------------------------

const rawChart = z.object({
  title: z.string(),
  unit: z.string(),
  categoryLabel: z.string(),
  seriesLabel: z.string(),
  categories: z.array(z.string()),
  series: z.array(z.object({ name: z.string(), values: z.array(z.number()) })),
});
type RawChart = z.infer<typeof rawChart>;

const singleOutput = z.object({
  topic: z.string(),
  description: z.string(),
  chart: rawChart,
});

const mixedOutput = z.object({
  topic: z.string(),
  description: z.string(),
  chart1: rawChart,
  chart2: rawChart,
});

function chartJsonSchema(kind: ChartKind): object {
  const { categories, series } = LIMITS[kind];
  return {
    type: "object",
    properties: {
      title: { type: "string", description: "The chart's own title, as printed above it." },
      unit: {
        type: "string",
        description: kind === "pie" ? 'Always "%".' : 'The unit of every value, e.g. "million tonnes", or "%" for percentages.',
      },
      categoryLabel: { type: "string", description: "What the categories are, e.g. Year." },
      seriesLabel: { type: "string", description: "What the series are, e.g. Country." },
      categories: {
        type: "array",
        items: { type: "string" },
        minItems: categories[0],
        maxItems: categories[1],
      },
      series: {
        type: "array",
        minItems: series[0],
        maxItems: series[1],
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            values: { type: "array", items: { type: "number" } },
          },
          required: ["name", "values"],
        },
      },
    },
    required: ["title", "unit", "categoryLabel", "seriesLabel", "categories", "series"],
  };
}

function outputJsonSchema(kinds: ChartKind[]): object {
  const base = {
    topic: { type: "string", description: "Two to five words naming the topic." },
    description: {
      type: "string",
      description: "One sentence in IELTS style, beginning 'The', saying what the visual shows, where and when. No figures, no trends.",
    },
  };
  if (kinds.length === 1) {
    return {
      type: "object",
      properties: { ...base, chart: chartJsonSchema(kinds[0]) },
      required: ["topic", "description", "chart"],
    };
  }
  return {
    type: "object",
    properties: { ...base, chart1: chartJsonSchema(kinds[0]), chart2: chartJsonSchema(kinds[1]) },
    required: ["topic", "description", "chart1", "chart2"],
  };
}

// ---------------------------------------------------------------------------
// Prompt text
// ---------------------------------------------------------------------------

export const GENERATOR_SYSTEM = [
  "You create original practice material for IELTS Academic Writing Task 1.",
  "Never copy or adapt a question from a real IELTS paper or a published practice book: invent the topic and every figure.",
  "Data rules:",
  "- Plausible figures for the topic, with realistic units and time spans.",
  "- Uneven values: one clear overall trend or pattern, plus one or two exceptions worth comparing.",
  "- Round sensibly: whole numbers or one decimal place. Every value is positive.",
  "- Labels are short (at most four words) and never repeat.",
  "- The description is one sentence in the style of an IELTS paper, beginning with 'The', naming what is shown, where and when. It gives away no figures and no trends.",
  "Reply with JSON only.",
].join("\n");

const KIND_GUIDE: Readonly<Record<ChartKind, string>> = {
  line: "categories are 4 to 10 time points in order (years or months); series are the 3 to 6 lines being compared.",
  bar: "categories are the 3 to 6 groups along the x-axis; series are 1 to 4 bars per group (for example two years, or men and women).",
  pie: 'categories are the 3 to 6 slices; series are 1 or 2 pies (for example two years), and each pie\'s values sum to exactly 100. unit is "%".',
  table: "categories are the 2 to 6 columns (for example years); series are the 3 to 6 rows (for example countries).",
};

export function buildPrompt(options: {
  kinds: ChartKind[];
  topic: string | null;
  area: string;
  avoidTopics: string[];
}): string {
  const lines: string[] = [];
  if (options.kinds.length === 1) {
    const kind = options.kinds[0];
    lines.push(`Create one ${KIND_NAME[kind]} for an IELTS Academic Task 1 question.`);
    lines.push(`In "chart": ${KIND_GUIDE[kind]}`);
  } else {
    const [a, b] = options.kinds;
    lines.push(
      `Create two visuals on the same topic for one IELTS Academic Task 1 question: chart1 is a ${KIND_NAME[a]}, chart2 is a ${KIND_NAME[b]}. Their figures must be consistent with each other, and the description introduces both.`,
    );
    lines.push(`In "chart1": ${KIND_GUIDE[a]}`);
    lines.push(`In "chart2": ${KIND_GUIDE[b]}`);
  }
  lines.push(
    options.topic
      ? `Topic requested by the learner: ${options.topic}`
      : `Choose a specific topic within: ${options.area}.`,
  );
  if (options.avoidTopics.length > 0) {
    lines.push(`Do not reuse these recent topics: ${options.avoidTopics.join("; ")}.`);
  }
  return lines.join("\n");
}

export function repairPrompt(original: string, previous: unknown, problems: string[]): string {
  return [
    original,
    "",
    "Your previous reply was:",
    JSON.stringify(previous),
    "",
    "It failed these checks:",
    ...problems.map((p) => `- ${p}`),
    "",
    "Fix every problem and return the whole corrected JSON.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

/** "percent", "Percentage", "per cent" all mean "%"; "15.5 percentage" reads badly. */
export function normaliseUnit(unit: string): string {
  const u = unit.trim();
  return /^(%|percent|per cent|percentage|percentages)$/i.test(u) ? "%" : u;
}

function toSpec(kind: ChartKind, raw: RawChart): ChartSpec {
  return {
    kind,
    title: raw.title.trim(),
    // A pie is in percent by definition; the model's spelling of it is not checked.
    unit: kind === "pie" ? "%" : normaliseUnit(raw.unit),
    categoryLabel: raw.categoryLabel.trim(),
    seriesLabel: raw.seriesLabel.trim(),
    categories: raw.categories.map((c) => c.trim()),
    series: raw.series.map((s) => ({ name: s.name.trim(), values: s.values })),
  };
}

function checkText(topic: string, description: string): string[] {
  const problems: string[] = [];
  if (topic.trim().length < 3 || topic.length > 60) problems.push("topic must be 3 to 60 characters.");
  const d = description.trim();
  if (d.length < 20 || d.length > 300) problems.push("description must be one sentence of 20 to 300 characters.");
  else if (!/^The\b/.test(d)) problems.push("description must begin with 'The'.");
  return problems;
}

export type GeneratedCharts = {
  topic: string;
  description: string;
  specs: ChartSpec[];
  model: string;
  repairs: number;
};

type Generate = (options: Parameters<typeof generateJson>[0]) => Promise<JsonResult<unknown>>;

export function pickKinds(subtype: ChartSubtype, random: () => number = Math.random): ChartKind[] {
  if (subtype !== "mixed") return [subtype];
  return [...MIXED_PAIRS[Math.floor(random() * MIXED_PAIRS.length)]];
}

export async function generateCharts(
  options: {
    subtype: ChartSubtype;
    topic: string | null;
    avoidTopics: string[];
  },
  deps: { generate?: Generate; random?: () => number; now?: () => number } = {},
): Promise<GeneratedCharts> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);
  const random = deps.random ?? Math.random;
  const now = deps.now ?? Date.now;
  const started = now();

  const kinds = pickKinds(options.subtype, random);
  const area = TOPIC_AREAS[Math.floor(random() * TOPIC_AREAS.length)];
  const prompt = buildPrompt({ kinds, topic: options.topic, area, avoidTopics: options.avoidTopics });
  const validator = kinds.length === 1 ? singleOutput : mixedOutput;
  const jsonSchema = outputJsonSchema(kinds);

  let request = prompt;
  let problems: string[] = [];
  for (let repairs = 0; repairs <= MAX_REPAIRS; repairs += 1) {
    if (repairs > 0 && now() - started > REPAIR_DEADLINE_MS) break;
    const result = await generate({
      systemInstruction: GENERATOR_SYSTEM,
      prompt: request,
      jsonSchema,
      validator,
      // A fresh seed per prompt: without one, similar requests come back as
      // near-identical charts.
      generationConfig: repairs === 0 ? { temperature: 0.9, seed: Math.floor(random() * 2_147_483_647) } : { temperature: LOW_TEMPERATURE },
    });
    const data = result.data as z.infer<typeof singleOutput> | z.infer<typeof mixedOutput>;
    const raws = "chart" in data ? [data.chart] : [data.chart1, data.chart2];
    const specs = raws.map((raw, i) => toSpec(kinds[i], raw));
    problems = [...checkText(data.topic, data.description), ...validateVisuals(specs, options.subtype)];
    if (problems.length === 0) {
      return {
        topic: data.topic.trim(),
        description: data.description.trim(),
        specs,
        model: result.model,
        repairs,
      };
    }
    request = repairPrompt(prompt, data, problems);
  }
  throw new VisualRejectedError(problems);
}
