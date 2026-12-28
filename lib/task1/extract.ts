/**
 * Reads an uploaded Task 1 image into a draft spec (plan Phase 6: "Gemini
 * extracts a data spec; you confirm or correct it in a table").
 *
 * One Gemini call with the image inline, low temperature, the usual Zod gate
 * and single retry (lib/gemini). There is no repair loop: the learner is the
 * repair. The draft goes back to the browser for checking and is not stored;
 * neither is the image, which exists only in this request's memory.
 *
 * Also holds the Zod schema for the confirmed draft the browser sends back,
 * because the route that saves it must not trust the browser's spec shape.
 *
 * `generate` is injectable so tests run without the network.
 */
import * as z from "zod";
import { generateJson, LOW_TEMPERATURE, type InlineImage } from "../gemini";
import type { Generate } from "./repair";
import { normaliseUnit } from "./generator";
import type { ProcessSpec } from "./process";
import { CHART_KINDS, type ChartSpec } from "./spec";
import type { UploadDraft } from "./upload";

/** The image is something that cannot be uploaded: a map, a photo of a cat, a blank page. */
export class UnsupportedImageError extends Error {
  constructor(readonly reason: "map" | "other") {
    super(reason === "map" ? "maps cannot be uploaded" : "not a chart, table or process diagram");
    this.name = "UnsupportedImageError";
  }
}

// ---------------------------------------------------------------------------
// What Gemini returns. Zod is the gate; the JSON Schema only steers the model.
// ---------------------------------------------------------------------------

const rawChart = z.object({
  kind: z.enum(CHART_KINDS),
  title: z.string(),
  unit: z.string(),
  categoryLabel: z.string(),
  seriesLabel: z.string(),
  categories: z.array(z.string()),
  series: z.array(z.object({ name: z.string(), values: z.array(z.number()) })),
});

const rawProcess = z.object({
  title: z.string(),
  layout: z.enum(["linear", "cycle"]),
  stages: z.array(z.object({ label: z.string(), detail: z.string() })),
});

export const extractionSchema = z.object({
  visual: z.enum(["chart", "process", "map", "other"]),
  description: z.string(),
  charts: z.array(rawChart).max(4),
  process: rawProcess.nullable().optional(),
});
type Extraction = z.infer<typeof extractionSchema>;

const extractionJsonSchema = {
  type: "object",
  properties: {
    visual: {
      type: "string",
      enum: ["chart", "process", "map", "other"],
      description:
        "chart: line graph, bar chart, pie chart or table (or two of them). process: a process or life-cycle diagram. map: one or more maps or plans of a place. other: anything else.",
    },
    description: {
      type: "string",
      description:
        "The task's first sentence if it is printed in the image (e.g. 'The chart below shows ...'), copied exactly. If none is printed, write one in that style, beginning 'The', with no figures or trends.",
    },
    charts: {
      type: "array",
      description: "For visual=chart: each chart or table in the image, in reading order. Empty otherwise.",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...CHART_KINDS] },
          title: { type: "string", description: "The chart's own title as printed; write a short one if none is printed." },
          unit: { type: "string", description: 'The unit of every value as printed, e.g. "million tonnes", or "%" for percentages.' },
          categoryLabel: { type: "string", description: "What the categories are, e.g. Year." },
          seriesLabel: { type: "string", description: "What the series are, e.g. Country." },
          categories: {
            type: "array",
            items: { type: "string" },
            description:
              "line: the x-axis points. bar: the groups along the axis. pie: the slices. table: the columns.",
          },
          series: {
            type: "array",
            description: "line: the lines. bar: the bars in each group. pie: the pies. table: the rows.",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                values: { type: "array", items: { type: "number" }, description: "One value per category, in order." },
              },
              required: ["name", "values"],
            },
          },
        },
        required: ["kind", "title", "unit", "categoryLabel", "seriesLabel", "categories", "series"],
      },
    },
    process: {
      type: "object",
      description: "For visual=process only.",
      properties: {
        title: { type: "string" },
        layout: { type: "string", enum: ["linear", "cycle"], description: "cycle when the last stage leads back to the first." },
        stages: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: {
                type: "string",
                description:
                  "The stage's full label, copied word for word as printed (up to 15 words). Never shorten or paraphrase it.",
              },
              detail: {
                type: "string",
                description: "Any note printed with the stage, copied word for word, or an empty string.",
              },
            },
            required: ["label", "detail"],
          },
        },
      },
      required: ["title", "layout", "stages"],
    },
  },
  required: ["visual", "description", "charts"],
};

const SYSTEM = [
  "You read IELTS Academic Writing Task 1 visuals from a photo or screenshot and return their data as JSON.",
  "Copy labels, titles and figures exactly as printed. When a value has to be read off an axis, give your best reading to the precision the gridlines allow.",
  "Never invent data that is not in the image, and never add categories or series that are not shown.",
  "Ignore anything that is not part of the visual or its task sentence: handwriting, page furniture, other questions.",
].join(" ");

const PROMPT = [
  "Read the Task 1 visual in this image.",
  "Return visual=chart for line graphs, bar charts, pie charts and tables; give every chart or table in the image (most tasks have one, a few have two).",
  "Return visual=process for a process or life-cycle diagram, with its stages in order. Keep the full wording of every stage label exactly as printed, even when it is a long phrase or sentence; do not shorten, summarise or reword it.",
  "Return visual=map for maps or plans, and visual=other for anything else; then leave charts empty.",
].join("\n");

// ---------------------------------------------------------------------------
// Draft building: tidy the model's reply into specs the confirm form can edit
// ---------------------------------------------------------------------------

/** Every series gets exactly one value per category, so the form's grid is rectangular. */
function rectangular(values: number[], length: number): number[] {
  return Array.from({ length }, (_, i) => (Number.isFinite(values[i]) ? values[i] : 0));
}

function toChart(raw: z.infer<typeof rawChart>): ChartSpec {
  const categories = raw.categories.map((c) => c.trim());
  return {
    kind: raw.kind,
    title: raw.title.trim(),
    unit: raw.kind === "pie" ? "%" : normaliseUnit(raw.unit),
    categoryLabel: raw.categoryLabel.trim(),
    seriesLabel: raw.seriesLabel.trim(),
    categories,
    series: raw.series.map((s) => ({ name: s.name.trim(), values: rectangular(s.values, categories.length) })),
  };
}

function toProcess(raw: z.infer<typeof rawProcess>): ProcessSpec {
  return {
    kind: "process",
    title: raw.title.trim(),
    layout: raw.layout,
    stages: raw.stages.map((s) => ({ label: s.label.trim(), detail: s.detail.trim() })),
  };
}

/** The model's reply as a draft, or UnsupportedImageError. Exported for tests. */
export function draftFrom(data: Extraction): UploadDraft {
  const description = data.description.trim();
  if (data.visual === "map") throw new UnsupportedImageError("map");
  if (data.visual === "process") {
    if (!data.process || data.process.stages.length === 0) throw new UnsupportedImageError("other");
    return { description, specs: [toProcess(data.process)] };
  }
  if (data.visual === "chart" && data.charts.length > 0) {
    // A Task 1 question has at most two visuals; a third is page clutter.
    return { description, specs: data.charts.slice(0, 2).map(toChart) };
  }
  throw new UnsupportedImageError("other");
}

export async function extractVisual(
  image: InlineImage,
  deps: { generate?: Generate } = {},
): Promise<{ draft: UploadDraft; model: string }> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);
  const result = await generate({
    systemInstruction: SYSTEM,
    prompt: PROMPT,
    jsonSchema: extractionJsonSchema,
    validator: extractionSchema,
    generationConfig: { temperature: LOW_TEMPERATURE },
    image,
  });
  return { draft: draftFrom(result.data as Extraction), model: result.model };
}

// ---------------------------------------------------------------------------
// The confirmed draft, as the browser sends it back to be saved
// ---------------------------------------------------------------------------

const label = z.string().max(200);

const chartSpecSchema = z.object({
  kind: z.enum(CHART_KINDS),
  title: label,
  unit: label,
  categoryLabel: label,
  seriesLabel: label,
  categories: z.array(label).max(20),
  series: z.array(z.object({ name: label, values: z.array(z.number()).max(20) })).max(12),
});

const processSpecSchema = z.object({
  kind: z.literal("process"),
  title: label,
  layout: z.enum(["linear", "cycle"]),
  stages: z.array(z.object({ label, detail: label })).max(20),
});

/**
 * Only the shape: the limits that matter are validateUpload's, which the
 * route runs next and which give the learner readable messages.
 */
export const confirmedDraftSchema = z.object({
  description: z.string().max(1000),
  specs: z.array(z.union([chartSpecSchema, processSpecSchema])).min(1).max(2),
});
