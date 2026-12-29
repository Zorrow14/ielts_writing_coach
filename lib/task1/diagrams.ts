/**
 * The process and map generators (plan, Phase 3: "Process spec and map spec
 * from Gemini. Code validation with up to two repair attempts.").
 *
 * Gemini writes the stage list, or the two map states; code validates them
 * (process.ts, map.ts) and sends any problems back, at most twice
 * (repair.ts). The change list and the key features are computed by code
 * afterwards, never written by the model.
 */
import * as z from "zod";
import { checkText, generateWithRepairs, type RepairDeps } from "./repair";
import {
  GRID_H,
  GRID_W,
  MAP_AREA_TYPES,
  MAP_FEATURE_TYPES,
  validateMap,
  type MapFeature,
  type MapAreaType,
  type MapSpec,
} from "./map";
import { validateProcess, type ProcessSpec } from "./process";

/** Broad areas for an empty topic. Process topics alternate between linear and cyclical kinds. */
export const PROCESS_AREAS = [
  "making a food or drink product",
  "manufacturing a household product",
  "recycling or reusing a material",
  "a natural cycle in the environment",
  "generating or storing energy",
  "treating water or waste",
  "the life cycle of a plant or animal",
  "a construction or building method",
  "a farming or fishing process",
  "a scientific or medical procedure",
] as const;

export const MAP_AREAS = [
  "a village",
  "a town centre",
  "a university campus",
  "a seaside resort",
  "a city park",
  "a hospital site",
  "a school and its grounds",
  "a small harbour",
  "an industrial area",
  "a small island",
  "a riverside district",
  "a sports ground",
] as const;

export const ORIGINAL = [
  "You create original practice material for IELTS Academic Writing Task 1.",
  "Never copy or adapt a question from a real IELTS paper or a published practice book: invent the topic and every detail.",
];

const DESCRIPTION_RULE =
  "The description is one sentence in the style of an IELTS paper, beginning with 'The', naming what is shown. It gives away no details of the stages or changes.";

// ---------------------------------------------------------------------------
// Process
// ---------------------------------------------------------------------------

export const PROCESS_SYSTEM = [
  ...ORIGINAL,
  "Process rules:",
  "- 5 to 9 stages, in order. Each label is at most four short words (under 30 characters), e.g. 'Leaves are dried'.",
  "- detail is one optional short phrase (under 45 characters), e.g. 'for 12 hours at 40°C'; use an empty string when there is none. Give a detail for about half of the stages.",
  "- layout is 'cycle' when the last stage leads back to the first (natural cycles, life cycles, closed recycling loops), otherwise 'linear'.",
  "- Avoid processes that appear in well-known IELTS books (cement, bricks, chocolate, silk, frogs, salmon, the water cycle, glass recycling, tea, coffee, olive oil).",
  `- ${DESCRIPTION_RULE}`,
  "Reply with JSON only.",
].join("\n");

const rawProcess = z.object({
  title: z.string(),
  layout: z.string(),
  stages: z.array(z.object({ label: z.string(), detail: z.string() })),
});

const processOutput = z.object({ topic: z.string(), description: z.string(), process: rawProcess });

const processJsonSchema = {
  type: "object",
  properties: {
    topic: { type: "string", description: "Two to five words naming the topic." },
    description: {
      type: "string",
      description: "One sentence beginning 'The diagram shows how' or similar. No stage details.",
    },
    process: {
      type: "object",
      properties: {
        title: { type: "string", description: "The diagram's own title, as printed above it." },
        layout: { type: "string", enum: ["linear", "cycle"] },
        stages: {
          type: "array",
          minItems: 5,
          maxItems: 9,
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "At most four short words." },
              detail: { type: "string", description: "A short phrase, or an empty string." },
            },
            required: ["label", "detail"],
          },
        },
      },
      required: ["title", "layout", "stages"],
    },
  },
  required: ["topic", "description", "process"],
} as const;

export function processPrompt(options: { topic: string | null; area: string; avoidTopics: string[] }): string {
  return [
    "Create one process diagram for an IELTS Academic Task 1 question.",
    options.topic ? `Topic requested by the learner: ${options.topic}` : `Choose a specific process within: ${options.area}.`,
    ...(options.avoidTopics.length > 0 ? [`Do not reuse these recent topics: ${options.avoidTopics.join("; ")}.`] : []),
  ].join("\n");
}

function toProcess(raw: z.infer<typeof rawProcess>): ProcessSpec {
  return {
    kind: "process",
    title: raw.title.trim(),
    layout: raw.layout.trim().toLowerCase() === "cycle" ? "cycle" : "linear",
    stages: raw.stages.map((s) => ({ label: s.label.trim(), detail: s.detail.trim() })),
  };
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

export const MAP_SYSTEM = [
  ...ORIGINAL,
  `You draw two maps of the same place at two times, on a grid of ${GRID_W} columns by ${GRID_H} rows.`,
  `Coordinates: x runs from 0 (west) to ${GRID_W} (east); y runs from 0 (north, the top) to ${GRID_H} (south, the bottom).`,
  `Feature types: ${MAP_FEATURE_TYPES.join(", ")}. Use no others.`,
  `- Areas (${MAP_AREA_TYPES.join(", ")}): x and y are the top-left cell, w and h the size in whole cells; x + w <= ${GRID_W} and y + h <= ${GRID_H}. Set points to [].`,
  `- Lines (road, river): points are 2 to 6 grid corners in whole numbers, x 0 to ${GRID_W}, y 0 to ${GRID_H}; prefer straight horizontal or vertical runs. Set x, y, w and h to 0.`,
  "- Buildings never overlap each other and never stand in a lake. Roads and rivers never pass through a building; roads never cross a lake. Leave at least one empty cell between buildings, so labels fit.",
  "- A bridge is a small area placed across a river, usually where a road crosses it.",
  "- 6 to 11 features in each map. Every feature has a short label of 1 to 3 words (e.g. 'Car Park', 'Old Mill', 'Coast Road'), unique within its map.",
  "- Between the two maps make 3 to 6 changes: a feature added, removed, replaced by another on the same spot, moved, made bigger or smaller, or a road extended or rerouted.",
  "- Features are matched between the maps by label. Every feature that does not change keeps exactly the same label, type and numbers in both maps. Keep at least three features unchanged.",
  "- The two maps are labelled with years (e.g. '1995' and '2025'), or a year and 'Planned' for a proposal.",
  `- ${DESCRIPTION_RULE}`,
  "Reply with JSON only.",
].join("\n");

const rawFeature = z.object({
  type: z.string(),
  label: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  points: z.array(z.object({ x: z.number(), y: z.number() })),
});

const rawMap = z.object({
  title: z.string(),
  beforeLabel: z.string(),
  afterLabel: z.string(),
  before: z.array(rawFeature),
  after: z.array(rawFeature),
});

const mapOutput = z.object({ topic: z.string(), description: z.string(), map: rawMap });

const featureJsonSchema = {
  type: "object",
  properties: {
    type: { type: "string", enum: [...MAP_FEATURE_TYPES] },
    label: { type: "string" },
    x: { type: "integer" },
    y: { type: "integer" },
    w: { type: "integer" },
    h: { type: "integer" },
    points: {
      type: "array",
      items: { type: "object", properties: { x: { type: "integer" }, y: { type: "integer" } }, required: ["x", "y"] },
    },
  },
  required: ["type", "label", "x", "y", "w", "h", "points"],
} as const;

const mapJsonSchema = {
  type: "object",
  properties: {
    topic: { type: "string", description: "Two to five words naming the place." },
    description: {
      type: "string",
      description: "One sentence beginning 'The maps show' and naming the place and the two times. No details of the changes.",
    },
    map: {
      type: "object",
      properties: {
        title: { type: "string", description: "The maps' own title, e.g. 'Westbrook village, 1995 and 2025'." },
        beforeLabel: { type: "string", description: "The earlier map's label, e.g. 1995." },
        afterLabel: { type: "string", description: "The later map's label, e.g. 2025 or Planned." },
        before: { type: "array", minItems: 6, maxItems: 11, items: featureJsonSchema },
        after: { type: "array", minItems: 6, maxItems: 11, items: featureJsonSchema },
      },
      required: ["title", "beforeLabel", "afterLabel", "before", "after"],
    },
  },
  required: ["topic", "description", "map"],
} as const;

export function mapPrompt(options: { topic: string | null; area: string; avoidTopics: string[] }): string {
  return [
    "Create a pair of maps for an IELTS Academic Task 1 question.",
    options.topic ? `Place requested by the learner: ${options.topic}` : `Choose a specific, invented place: ${options.area}.`,
    ...(options.avoidTopics.length > 0 ? [`Do not reuse these recent topics: ${options.avoidTopics.join("; ")}.`] : []),
  ].join("\n");
}

function toFeature(raw: z.infer<typeof rawFeature>): MapFeature {
  const type = raw.type.trim().toLowerCase();
  const label = raw.label.trim();
  if (type === "road" || type === "river") {
    return { type, label, points: raw.points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) };
  }
  // An unknown type is kept as written, so validation can name it in the repair.
  return { type: type as MapAreaType, label, x: Math.round(raw.x), y: Math.round(raw.y), w: Math.round(raw.w), h: Math.round(raw.h) };
}

function toMap(raw: z.infer<typeof rawMap>): MapSpec {
  return {
    kind: "map",
    title: raw.title.trim(),
    width: GRID_W,
    height: GRID_H,
    before: { label: raw.beforeLabel.trim(), features: raw.before.map(toFeature) },
    after: { label: raw.afterLabel.trim(), features: raw.after.map(toFeature) },
  };
}

// ---------------------------------------------------------------------------
// The generators
// ---------------------------------------------------------------------------

export type GeneratedDiagram<T> = { topic: string; description: string; specs: [T]; model: string; repairs: number };

type Options = { topic: string | null; avoidTopics: string[] };

export async function generateProcess(options: Options, deps: RepairDeps = {}): Promise<GeneratedDiagram<ProcessSpec>> {
  const random = deps.random ?? Math.random;
  const area = PROCESS_AREAS[Math.floor(random() * PROCESS_AREAS.length)];
  const { value, model, repairs } = await generateWithRepairs(
    {
      system: PROCESS_SYSTEM,
      prompt: processPrompt({ ...options, area }),
      jsonSchema: processJsonSchema,
      validator: processOutput,
      build: (reply) => {
        const data = reply as z.infer<typeof processOutput>;
        const spec = toProcess(data.process);
        return {
          value: { topic: data.topic.trim(), description: data.description.trim(), specs: [spec] as [ProcessSpec] },
          problems: [...checkText(data.topic, data.description), ...validateProcess(spec)],
        };
      },
    },
    { ...deps, random },
  );
  return { ...value, model, repairs };
}

export async function generateMap(options: Options, deps: RepairDeps = {}): Promise<GeneratedDiagram<MapSpec>> {
  const random = deps.random ?? Math.random;
  const area = MAP_AREAS[Math.floor(random() * MAP_AREAS.length)];
  const { value, model, repairs } = await generateWithRepairs(
    {
      system: MAP_SYSTEM,
      prompt: mapPrompt({ ...options, area }),
      jsonSchema: mapJsonSchema,
      validator: mapOutput,
      build: (reply) => {
        const data = reply as z.infer<typeof mapOutput>;
        const spec = toMap(data.map);
        return {
          value: { topic: data.topic.trim(), description: data.description.trim(), specs: [spec] as [MapSpec] },
          problems: [...checkText(data.topic, data.description), ...validateMap(spec)],
        };
      },
    },
    { ...deps, random },
  );
  return { ...value, model, repairs };
}
