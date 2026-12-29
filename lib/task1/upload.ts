/**
 * Your own Task 1 image (plan Phase 6): the rules shared by the upload route,
 * the confirm route and the confirm form in the browser.
 *
 *   photo -> Gemini reads it into a draft spec (lib/task1/extract.ts, server)
 *         -> the learner checks and corrects the draft in a table
 *         -> validateUpload, then the prompt is saved like a generated one
 *
 * The photo itself is never stored: only the confirmed spec is, and from then
 * on the visual is drawn from that spec like any other.
 *
 * Charts (one, or two for a mixed task), process diagrams, pairs of maps and
 * single maps can be uploaded. A grid layout read from a photo is unreliable, so an
 * uploaded map is kept as lists in words, never as the grid a generated map
 * uses (owner's decision, 29 Dec 2026): features and changes for a pair
 * (map-list.ts), features and comparisons for one map (map-single.ts).
 *
 * Pure: no server code, no React. Relative imports only (tests run compiled).
 */
import { validateMapList, type MapListSpec } from "./map-list";
import { validateMapSingle, type MapSingleSpec } from "./map-single";
import { validateProcess, type ProcessSpec } from "./process";
import { CHART_KINDS, validateSpec, type ChartSpec } from "./spec";
import { isChart, isMapList, isMapSingle, isProcess, type Task1Subtype, type VisualSpec } from "./visual";

/** Below Vercel's 4.5 MB request body limit, with room for the form fields. */
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

/** The browser shrinks a photo to fit this box before sending it. */
export const UPLOAD_MAX_DIMENSION = 2000;

export const UPLOAD_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type UploadMime = (typeof UPLOAD_MIME_TYPES)[number];

/** Written into the prompt's answer_key, so an uploaded prompt can be told apart without a new column. */
export const UPLOAD_ORIGIN = "upload";

/** What the learner confirms: the task's first sentence and the visuals. */
export type UploadDraft = { description: string; specs: VisualSpec[] };

export const DESCRIPTION_LIMITS: readonly [number, number] = [10, 300];

/**
 * The image type from its first bytes. The browser's `type` is a claim; the
 * bytes are what Gemini will read, so they decide.
 */
export function sniffImage(bytes: Uint8Array): UploadMime | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/**
 * Every problem with a draft, as sentences the learner can act on. Empty when
 * it can be saved. Charts use the looser upload limits (spec.ts UPLOAD_LIMITS).
 */
export function validateUpload(draft: UploadDraft): string[] {
  const errors: string[] = [];
  const description = draft.description.trim();
  const [dMin, dMax] = DESCRIPTION_LIMITS;
  if (description.length < dMin || description.length > dMax) {
    errors.push(`The task sentence must be ${dMin} to ${dMax} characters.`);
  }

  const { specs } = draft;
  if (specs.length === 0) return [...errors, "There is no visual to save."];
  if (specs.some(isProcess)) {
    if (specs.length !== 1) return [...errors, "A process diagram is uploaded on its own."];
    // A real paper's labels are often whole sentences: the upload limits keep them in full.
    return [...errors, ...validateProcess(specs[0] as ProcessSpec, { upload: true })];
  }
  if (specs.some(isMapList)) {
    if (specs.length !== 1) return [...errors, "A pair of maps is uploaded on its own."];
    return [...errors, ...validateMapList(specs[0] as MapListSpec)];
  }
  if (specs.some(isMapSingle)) {
    if (specs.length !== 1) return [...errors, "A map is uploaded on its own."];
    return [...errors, ...validateMapSingle(specs[0] as MapSingleSpec)];
  }
  if (!specs.every(isChart)) return [...errors, "Only charts, tables, process diagrams and map lists can be uploaded."];
  if (specs.length > 2) return [...errors, "A Task 1 question has at most two charts."];
  specs.forEach((spec, index) => {
    const prefix = specs.length > 1 ? `Chart ${index + 1}: ` : "";
    for (const error of validateSpec(spec as ChartSpec, { upload: true })) errors.push(prefix + error);
  });
  return errors;
}

/** The prompt subtype an upload is saved as. Two charts are "mixed", whatever their kinds. */
export function uploadSubtype(specs: VisualSpec[]): Task1Subtype {
  if (specs.length === 1 && isProcess(specs[0])) return "process";
  if (specs.length === 1 && (isMapList(specs[0]) || isMapSingle(specs[0]))) return "map";
  if (specs.length === 2) return "mixed";
  const kind = specs[0]?.kind;
  if ((CHART_KINDS as readonly string[]).includes(kind)) return kind as Task1Subtype;
  throw new Error(`Cannot save an upload of kind ${String(kind)}.`);
}

// ---------------------------------------------------------------------------
// The confirm form: figures are edited as text, so "1." or "-" can be typed
// ---------------------------------------------------------------------------

export type ChartForm = Omit<ChartSpec, "series"> & { series: Array<{ name: string; values: string[] }> };
export type VisualForm = ChartForm | ProcessSpec | MapListSpec | MapSingleSpec;
export type UploadForm = { description: string; visuals: VisualForm[] };

/**
 * A figure as typed: "1,234.5", "45%", " -3 " all read; "" or "n/a" is NaN,
 * which validateSpec reports as not a number.
 */
export function parseFigure(text: string): number {
  const cleaned = text.trim().replace(/[,\s]/g, "").replace(/%$/, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return Number.NaN;
  return Number(cleaned);
}

/** A number as the form shows it: no grouping, at most four decimals. */
export function figureText(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 10_000) / 10_000) : "";
}

export function formFromDraft(draft: UploadDraft): UploadForm {
  return {
    description: draft.description,
    visuals: draft.specs.map((spec): VisualForm =>
      isProcess(spec)
        ? { ...spec, stages: spec.stages.map((s) => ({ ...s })) }
        : isChart(spec)
          ? { ...spec, categories: [...spec.categories], series: spec.series.map((s) => ({ name: s.name, values: s.values.map(figureText) })) }
          : isMapList(spec) || isMapSingle(spec)
            ? structuredClone(spec)
            : (() => {
                throw new Error("A grid map cannot be edited as an upload.");
              })(),
    ),
  };
}

export function draftFromForm(form: UploadForm): UploadDraft {
  return {
    description: form.description,
    specs: form.visuals.map((visual): VisualSpec =>
      visual.kind === "process" || visual.kind === "map_list" || visual.kind === "map_single"
        ? visual
        : { ...visual, series: visual.series.map((s) => ({ name: s.name, values: s.values.map(parseFigure) })) },
    ),
  };
}

/** The topic line shown above an uploaded question: its first visual's title, cut to fit. */
export function uploadTopic(specs: VisualSpec[]): string {
  const title = specs[0]?.title.trim() || "Your own chart";
  return title.length > 60 ? `${title.slice(0, 57).trimEnd()}...` : title;
}
