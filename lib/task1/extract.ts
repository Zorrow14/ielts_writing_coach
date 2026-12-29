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
import type { MapListSpec } from "./map-list";
import type { MapSingleSpec } from "./map-single";
import type { ProcessSpec } from "./process";
import { CHART_KINDS, type ChartSpec } from "./spec";
import type { UploadDraft } from "./upload";

/** The image cannot be used: three or more maps, a photo of a cat, a blank page. */
export class UnsupportedImageError extends Error {
  constructor(readonly reason: "map" | "other") {
    super(reason === "map" ? "not one or two maps" : "not a chart, table, process diagram or map");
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

/** What a change is. "unchanged" gives the model somewhere to put a feature it compared and found the same. */
const CHANGE_TYPES = [
  "added",
  "removed",
  "replaced",
  "moved",
  "enlarged",
  "reduced",
  "extended",
  "shortened",
  "other",
  "unchanged",
] as const;

const rawMaps = z.object({
  title: z.string(),
  maps: z.array(z.object({ label: z.string(), features: z.array(z.object({ label: z.string(), place: z.string() })) })),
  changes: z.array(z.object({ type: z.enum(CHANGE_TYPES), text: z.string() })),
});

const rawSingleMap = z.object({
  title: z.string(),
  features: z.array(z.object({ label: z.string(), place: z.string(), site: z.boolean() })),
  comparisons: z.array(z.string()),
});

export const extractionSchema = z.object({
  visual: z.enum(["chart", "process", "map", "other"]),
  description: z.string(),
  charts: z.array(rawChart).max(4),
  process: rawProcess.nullable().optional(),
  maps: rawMaps.nullable().optional(),
  singleMap: rawSingleMap.nullable().optional(),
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
    maps: {
      type: "object",
      description: "For visual=map only.",
      properties: {
        title: { type: "string", description: "The maps' title as printed; write a short one naming the place if none is printed." },
        maps: {
          type: "array",
          description: "Each map in the image, the earlier one first.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "The year or name printed with this map, e.g. 1990, Present or Planned." },
              features: {
                type: "array",
                description: "Every labelled feature of this map, including roads, water and anything explained in a key.",
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string", description: "The feature's name exactly as printed." },
                    place: {
                      type: "string",
                      description:
                        "Where it is within its own map, in a few words: a compass position, then what it is beside, e.g. 'north-east, beside Main Road'.",
                    },
                  },
                  required: ["label", "place"],
                },
              },
            },
            required: ["label", "features"],
          },
        },
        changes: {
          type: "array",
          description:
            "One entry for every feature that is on only one map, and one for every feature that is on both, saying how it compares.",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: [...CHANGE_TYPES] },
              text: { type: "string", description: "One short sentence, e.g. 'The Fish Market was replaced by Restaurants.'" },
            },
            required: ["type", "text"],
          },
        },
      },
      required: ["title", "maps", "changes"],
    },
    singleMap: {
      type: "object",
      description: "Only for visual=map when the image holds exactly one map. Leave out when it holds two or more.",
      properties: {
        title: { type: "string", description: "The map's title as printed; write a short one naming the place if none is printed." },
        features: {
          type: "array",
          description: "Every labelled feature, every area named in the key, and every proposed site.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "The name exactly as printed, even if it is misspelt." },
              place: {
                type: "string",
                description: "Where it is, in a few words: a compass position, then what it is beside, e.g. 'north-east, beside the railway'.",
              },
              site: { type: "boolean", description: "true for a proposed or possible location, false for anything already there." },
            },
            required: ["label", "place", "site"],
          },
        },
        comparisons: {
          type: "array",
          description: "5 to 10 sentences, each comparing the proposed sites on one point.",
          items: { type: "string" },
        },
      },
      required: ["title", "features", "comparisons"],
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
  "Return visual=map for maps or plans of a place. List every labelled feature of each map. North is at the top unless a compass shows otherwise. Then compare the maps feature by feature: for each name printed on both maps, compare its width, height, length and position inside its own map, and say whether it was enlarged, reduced, extended, shortened, moved or is unchanged. When one feature stands where another used to be, give one 'replaced' entry, not an added and a removed one.",
  "When the image holds exactly one map, still return visual=map, but fill singleMap and leave maps out: there is no change to report. List every labelled feature, every area named in the key (one entry for each separate area) and every proposed site, copying each name exactly as printed, even if it is misspelt. Then write the comparisons, one sentence for each point the map shows, naming every proposed site in it: where each lies in relation to the city or town centre; which is nearer to the centre, measured from the edge of the centre, or that they are about the same distance when it is close; whether a railway, a road or neither connects it to the centre; which side of the river it is on; the nearest park; the nearest housing; the nearest business area. Give each point once, and skip a point the map does not show. If there are no proposed sites, compare the main features instead. Look at each site separately, state only what can be seen, and do not say which site is better.",
  "Return visual=other for anything else. Leave charts empty unless visual=chart.",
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

function toMapList(raw: z.infer<typeof rawMaps>): MapListSpec {
  const state = (map: (typeof raw.maps)[number]) => ({
    label: map.label.trim(),
    features: map.features.map((f) => ({ label: f.label.trim(), place: f.place.trim() })),
  });
  return {
    kind: "map_list",
    title: raw.title.trim(),
    before: state(raw.maps[0]),
    after: state(raw.maps[1]),
    changes: raw.changes.filter((c) => c.type !== "unchanged").map((c) => c.text.trim()),
  };
}

/**
 * The task sentence without the paper's own instruction ("Write a report
 * comparing both locations."): the app adds the standard one after it.
 */
function withoutInstruction(description: string): string {
  const kept = description
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !/^(write|summari[sz]e|describe|compare|you should)\b/i.test(sentence))
    .join(" ");
  return kept || description;
}

function toMapSingle(raw: z.infer<typeof rawSingleMap>): MapSingleSpec {
  return {
    kind: "map_single",
    title: raw.title.trim(),
    features: raw.features.map((f) => ({ label: f.label.trim(), place: f.place.trim(), site: f.site })),
    comparisons: raw.comparisons.map((c) => c.trim()),
  };
}

/** The model's reply as a draft, or UnsupportedImageError. Exported for tests. */
export function draftFrom(data: Extraction): UploadDraft {
  const description = data.description.trim();
  if (data.visual === "map") {
    // Two maps are a before and an after; one map is features and comparisons. Three or more fit neither.
    const count = data.maps?.maps.length ?? 0;
    if (data.maps && count === 2) return { description, specs: [toMapList(data.maps)] };
    if (data.singleMap && count < 2) return { description: withoutInstruction(description), specs: [toMapSingle(data.singleMap)] };
    throw new UnsupportedImageError("map");
  }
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

const mapListState = z.object({ label, features: z.array(z.object({ label, place: label })).max(40) });

const mapListSpecSchema = z.object({
  kind: z.literal("map_list"),
  title: label,
  before: mapListState,
  after: mapListState,
  changes: z.array(z.string().max(300)).max(40),
});

const mapSingleSpecSchema = z.object({
  kind: z.literal("map_single"),
  title: label,
  features: z.array(z.object({ label, place: label, site: z.boolean() })).max(40),
  comparisons: z.array(z.string().max(300)).max(40),
});

/**
 * Only the shape: the limits that matter are validateUpload's, which the
 * route runs next and which give the learner readable messages.
 */
export const confirmedDraftSchema = z.object({
  description: z.string().max(1000),
  specs: z.array(z.union([chartSpecSchema, processSpecSchema, mapListSpecSchema, mapSingleSpecSchema])).min(1).max(2),
});
