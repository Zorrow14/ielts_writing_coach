/**
 * One uploaded map, usually with proposed sites to compare ("two locations,
 * A1 and A2, are proposed for a school"). Owner's decision, 29 Dec 2026.
 *
 * Like an uploaded pair of maps (map-list.ts) it is kept as words, because
 * positions read from a photo are unreliable: the features with their places,
 * and comparison statements. There is no earlier or later state and no change
 * list. The learner checks both lists beside their own picture, and what they
 * confirm is the ground truth.
 *
 * The comparisons give the answer away, so MapSingleView shows them only
 * after the answer is handed in.
 *
 * Pure: no server code, no React. Relative imports only (tests run compiled).
 */
import { mapListFeatureLine, mentioned } from "./map-list";
import type { KeyFeature } from "./spec";

export type MapSingleFeature = {
  /** Exactly as printed, misspellings included, e.g. "Housing state". */
  label: string;
  /** Where it is, in words, e.g. "north-east, beside the railway"; "" when not given. */
  place: string;
  /** A proposed location, not something already there. */
  site: boolean;
};

export type MapSingleSpec = {
  kind: "map_single";
  title: string;
  features: MapSingleFeature[];
  comparisons: string[];
};

export const MAP_SINGLE_FEATURES: readonly [number, number] = [2, 30];
export const MAP_SINGLE_COMPARISONS: readonly [number, number] = [1, 15];
export const MAP_SINGLE_LABEL_MAX = 80;
export const MAP_SINGLE_PLACE_MAX = 160;
export const MAP_SINGLE_COMPARISON_MAX = 250;

function key(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Every problem with the confirmed lists, as sentences the learner can act on. Empty when valid. */
export function validateMapSingle(spec: MapSingleSpec): string[] {
  const errors: string[] = [];
  const title = spec.title.trim();
  if (title.length < 5 || title.length > 140) errors.push("The title must be 5 to 140 characters.");

  const [fMin, fMax] = MAP_SINGLE_FEATURES;
  if (spec.features.length < fMin || spec.features.length > fMax) {
    errors.push(`The map has ${spec.features.length} features; it needs ${fMin} to ${fMax}.`);
  }
  const seen = new Set<string>();
  const siteNames = new Set<string>();
  spec.features.forEach((feature, i) => {
    const label = feature.label.trim();
    if (!label) {
      errors.push(`Feature ${i + 1} has no name.`);
      return;
    }
    if (label.length > MAP_SINGLE_LABEL_MAX) errors.push(`Feature ${i + 1} has a name over ${MAP_SINGLE_LABEL_MAX} characters.`);
    if (feature.place.trim().length > MAP_SINGLE_PLACE_MAX) {
      errors.push(`The place of feature ${i + 1} is over ${MAP_SINGLE_PLACE_MAX} characters.`);
    }
    // A key can name several areas alike (two housing estates), so only the same name in the same place repeats.
    const both = `${key(label)}|${key(feature.place)}`;
    if (seen.has(both)) errors.push(`"${label}" is listed twice in the same place; remove one or give its own place.`);
    seen.add(both);
    if (feature.site) {
      if (siteNames.has(key(label))) errors.push(`Two proposed sites are both called "${label}"; each needs its own name.`);
      siteNames.add(key(label));
    }
  });

  const [cMin, cMax] = MAP_SINGLE_COMPARISONS;
  if (spec.comparisons.length < cMin || spec.comparisons.length > cMax) {
    errors.push(`There are ${spec.comparisons.length} comparisons listed; there must be ${cMin} to ${cMax}.`);
  }
  const statements = new Set<string>();
  spec.comparisons.forEach((comparison, i) => {
    const text = comparison.trim();
    if (!text) {
      errors.push(`Comparison ${i + 1} is empty.`);
      return;
    }
    if (text.length > MAP_SINGLE_COMPARISON_MAX) {
      errors.push(`Comparison ${i + 1} is over ${MAP_SINGLE_COMPARISON_MAX} characters.`);
    }
    if (statements.has(key(text))) errors.push(`Comparison ${i + 1} is listed twice.`);
    statements.add(key(text));
  });
  return errors;
}

export function mapSites(spec: MapSingleSpec): MapSingleFeature[] {
  return spec.features.filter((f) => f.site);
}

/** Proposed sites that no comparison names: something is probably missing. */
export function unmentionedSites(spec: MapSingleSpec): string[] {
  return mapSites(spec)
    .map((f) => f.label.trim())
    .filter((label) => label && !mentioned(label, spec.comparisons));
}

function siteNames(spec: MapSingleSpec): string {
  return mapSites(spec)
    .map((f) => f.label.trim())
    .join(", ");
}

/** The overall picture, then one per confirmed comparison. */
export function mapSingleKeyFeatures(spec: MapSingleSpec, chart: number): Omit<KeyFeature, "id">[] {
  const sites = mapSites(spec);
  return [
    {
      chart,
      type: "map_overall",
      text:
        sites.length > 0
          ? `Overall: one map with ${sites.length} proposed ${sites.length === 1 ? "site" : "sites"} (${siteNames(spec)}), and how ${sites.length === 1 ? "it relates" : "they compare"} in general.`
          : "Overall: one map, and the general layout of its main features.",
    },
    ...spec.comparisons.map((c) => ({ chart, type: "map_comparison" as const, text: c.trim() })),
  ];
}

/**
 * The features, sites and comparisons: the ground truth for a single map.
 * The comparisons come from the learner's confirmed list for an upload, and
 * from code for a generated map (map-sites.ts).
 */
export function mapSingleText(spec: MapSingleSpec, index: number, source: "learner" | "code" = "learner"): string {
  const sites = mapSites(spec);
  return [
    `Visual ${index + 1} (one map of a place): ${spec.title.trim()}.`,
    "On the map:",
    ...spec.features.filter((f) => !f.site).map((f) => `- ${mapListFeatureLine(f)}`),
    ...(sites.length > 0 ? ["Proposed sites (nothing is built there yet):", ...sites.map((f) => `- ${mapListFeatureLine(f)}`)] : []),
    "The places above are short notes. Every comparison below is true, even where a place note does not mention it.",
    source === "learner"
      ? "Comparisons (checked against the picture by the learner; this list is the ground truth):"
      : "Comparisons (computed from the map; this list is the ground truth):",
    ...spec.comparisons.map((c) => `- ${c.trim()}`),
  ].join("\n");
}

export const MAP_SINGLE_GUIDANCE =
  "This is one map of a place at one time, often with proposed sites to compare. There is no earlier or later map, so nothing on it has changed. " +
  "Claims are about where the features and sites are, what they are near, how they are connected, and how the sites compare. " +
  "A claim is correct when it follows from the places or the comparisons given; a comparison stated the wrong way round is wrong_trend. " +
  "An opinion about which site is better is not a claim about the map: do not list it. " +
  "A detail paragraph describes one site, or compares the sites on one point such as access or surroundings, mostly in the present tense.";
