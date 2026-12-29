/**
 * Every Task 1 visual, whatever its kind: the one type stored in
 * prompts.visual_spec, drawn by components/Task1Visual.tsx and given to the
 * marker as ground truth (plan, "Task 1 visuals: spec-driven").
 *
 *   chart    line, bar, pie, table (spec.ts); a mixed prompt holds two
 *   process  a stage list (process.ts)
 *   map      an earlier and a later state on a grid (map.ts)
 *   map_list an uploaded pair of maps, kept as words (map-list.ts)
 *   map_single one uploaded map with sites to compare, kept as words (map-single.ts)
 *   map_sites a generated map with sites to compare, on the grid (map-sites.ts)
 *
 * Pure. Relative imports only (tests run compiled).
 */
import {
  CHART_KINDS,
  CHART_SUBTYPES,
  formatValue,
  KIND_NAME,
  keyFeatures as chartKeyFeatures,
  validateVisuals,
  type ChartKind,
  type ChartSpec,
  type ChartSubtype,
  type KeyFeature,
} from "./spec";
import { mapKeyFeatures, mapText, validateMap, type MapSpec } from "./map";
import { mapListKeyFeatures, mapListText, type MapListSpec } from "./map-list";
import { MAP_SINGLE_GUIDANCE, mapSingleKeyFeatures, mapSingleText, type MapSingleSpec } from "./map-single";
import { toMapSingle, validateSites, type MapSitesSpec } from "./map-sites";
import { processKeyFeatures, processText, validateProcess, type ProcessSpec } from "./process";

export type VisualSpec = ChartSpec | ProcessSpec | MapSpec | MapListSpec | MapSingleSpec | MapSitesSpec;

export const TASK1_VISUAL_SUBTYPES = [...CHART_SUBTYPES, "process", "map"] as const;
export type Task1Subtype = (typeof TASK1_VISUAL_SUBTYPES)[number];

/**
 * What the generator can be asked for. A map of proposed sites is its own
 * request, but it is saved with the subtype "map": the spec's kind tells the
 * two apart, so the database's subtype list did not have to change.
 */
export const TASK1_REQUEST_TYPES = [...TASK1_VISUAL_SUBTYPES, "map-sites"] as const;
export type Task1RequestType = (typeof TASK1_REQUEST_TYPES)[number];

export function storedSubtype(type: Task1RequestType): Task1Subtype {
  return type === "map-sites" ? "map" : type;
}

/** "Any": every subtype equally often, and a map is either kind equally often. */
export function randomRequestType(random: () => number = Math.random): Task1RequestType {
  const subtype = TASK1_VISUAL_SUBTYPES[Math.floor(random() * TASK1_VISUAL_SUBTYPES.length)];
  return subtype === "map" && random() < 0.5 ? "map-sites" : subtype;
}

export function isChart(spec: VisualSpec): spec is ChartSpec {
  return (CHART_KINDS as readonly string[]).includes(spec.kind);
}

export function isProcess(spec: VisualSpec): spec is ProcessSpec {
  return spec.kind === "process";
}

export function isMap(spec: VisualSpec): spec is MapSpec {
  return spec.kind === "map";
}

/** An uploaded pair of maps: feature and change lists, no drawing. */
export function isMapList(spec: VisualSpec): spec is MapListSpec {
  return spec.kind === "map_list";
}

/** One uploaded map: a feature list and comparisons, no drawing. */
export function isMapSingle(spec: VisualSpec): spec is MapSingleSpec {
  return spec.kind === "map_single";
}

/** A generated map with proposed sites to compare. */
export function isMapSites(spec: VisualSpec): spec is MapSitesSpec {
  return spec.kind === "map_sites";
}

export function isChartSubtype(subtype: Task1RequestType): subtype is ChartSubtype {
  return (CHART_SUBTYPES as readonly string[]).includes(subtype);
}

/** "line graph", "process diagram", "maps". */
export function visualKindName(spec: VisualSpec): string {
  if (isProcess(spec)) return "process diagram";
  if (isMap(spec) || isMapList(spec)) return "maps";
  if (isMapSingle(spec) || isMapSites(spec)) return "map";
  return KIND_NAME[spec.kind as ChartKind];
}

export function visualName(specs: VisualSpec[]): string {
  return specs.map(visualKindName).join(" and ");
}

/** Every problem with a prompt's visuals, for the repair loop. Empty when valid. */
export function validateTask1(specs: VisualSpec[], subtype: Task1Subtype): string[] {
  if (subtype === "map" && specs.length === 1 && isMapSites(specs[0])) return validateSites(specs[0]);
  if (subtype === "process" || subtype === "map") {
    if (specs.length !== 1 || specs[0].kind !== subtype) {
      return [subtype === "process" ? "A process prompt needs exactly one process diagram." : "A map prompt needs exactly one pair of maps."];
    }
    return subtype === "process" ? validateProcess(specs[0] as ProcessSpec) : validateMap(specs[0] as MapSpec);
  }
  if (!specs.every(isChart)) return [`A ${subtype} prompt holds charts only.`];
  return validateVisuals(specs, subtype);
}

/** The answer key's features, computed by code; ids k1, k2, ... across all visuals. */
export function task1KeyFeatures(specs: VisualSpec[]): KeyFeature[] {
  if (specs.every(isChart)) return chartKeyFeatures(specs);
  const features = specs.flatMap((spec, chart) =>
    isProcess(spec)
      ? processKeyFeatures(spec, chart)
      : isMap(spec)
        ? mapKeyFeatures(spec, chart)
        : isMapList(spec)
          ? mapListKeyFeatures(spec, chart)
          : isMapSingle(spec)
            ? mapSingleKeyFeatures(spec, chart)
            : isMapSites(spec)
              ? mapSingleKeyFeatures(toMapSingle(spec), chart)
              : chartKeyFeatures([spec]).map((feature) => ({ ...feature, chart })),
  );
  return features.map((feature, index) => ({ ...feature, id: `k${index + 1}` }));
}

/** One chart as plain text: every figure, with its unit. */
function chartText(spec: ChartSpec, index: number): string {
  const head = `Chart ${index + 1} (${spec.kind}): ${spec.title}. Unit: ${spec.unit}.`;
  const rows = spec.series.map(
    (s) =>
      `${spec.seriesLabel} "${s.name}": ` +
      s.values.map((v, i) => `${spec.categories[i]} = ${formatValue(v, spec.unit)}`).join("; "),
  );
  return [head, `${spec.categoryLabel}: ${spec.categories.join(", ")}.`, ...rows].join("\n");
}

/**
 * The visuals as the marker reads them: figures for a chart, the stage list
 * for a process, both states and the change list for a map (computed by code
 * for a generated one, confirmed by the learner for an uploaded one).
 * Built from the same stored spec the browser shows.
 */
export function groundTruthText(specs: VisualSpec[]): string {
  return specs
    .map((spec, index) => {
      if (isProcess(spec)) return processText(spec, index);
      if (isMap(spec)) return mapText(spec, index);
      if (isMapList(spec)) return mapListText(spec, index);
      if (isMapSingle(spec)) return mapSingleText(spec, index);
      if (isMapSites(spec)) return mapSingleText(toMapSingle(spec), index, "code");
      return chartText(spec, index);
    })
    .join("\n\n");
}

/** How the marker and the coach should talk about this kind of visual. */
export function visualGuidance(specs: VisualSpec[]): string {
  if (specs.some(isProcess)) {
    return "This is a process diagram. Claims are about the stages, their order and what happens at each. A detail paragraph reports the stages in sequence (first, next, after that, finally), often in the passive.";
  }
  if (specs.some((spec) => isMapSingle(spec) || isMapSites(spec))) return MAP_SINGLE_GUIDANCE;
  if (specs.some((spec) => isMap(spec) || isMapList(spec))) {
    return "These are two maps of one place at different times. Claims are about the features, where they are, and how they changed. A detail paragraph reports the changes by area of the map (in the north, to the east of the road), mostly in the passive.";
  }
  return "These are charts or tables. Claims are about figures, rankings, comparisons and trends. A detail paragraph compares specific figures.";
}
