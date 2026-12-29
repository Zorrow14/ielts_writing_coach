/**
 * An uploaded pair of maps, kept as words (owner's decision, 29 Dec 2026).
 *
 * A generated map (map.ts) is a grid, and code computes its change list. Grid
 * positions read from a photo are unreliable, so an uploaded map is two lists
 * instead: every labelled feature of each map with its place in words, and
 * the changes between them. The learner checks all three beside their own
 * picture; what they confirm is the ground truth. This is the one exception
 * to "code computes the change list".
 *
 * Because the reading tends to miss features that only grew, shrank or were
 * extended, reviewMapList compares the lists and names what to look at again.
 *
 * The change list gives the answer away, so MapListView shows it only after
 * the answer is handed in.
 *
 * Pure: no server code, no React. Relative imports only (tests run compiled).
 */
import type { KeyFeature } from "./spec";

export type MapListFeature = {
  /** As printed on the map, e.g. "Fish Market". */
  label: string;
  /** Where it is, in words, e.g. "north-east, beside Main Road"; "" when not given. */
  place: string;
};
export type MapListState = { label: string; features: MapListFeature[] };

export type MapListSpec = {
  kind: "map_list";
  title: string;
  before: MapListState;
  after: MapListState;
  changes: string[];
};

export const MAP_LIST_FEATURES: readonly [number, number] = [2, 30];
export const MAP_LIST_CHANGES: readonly [number, number] = [1, 25];
export const MAP_LIST_STATE_LABEL_MAX = 60;
export const MAP_LIST_LABEL_MAX = 80;
export const MAP_LIST_PLACE_MAX = 160;
export const MAP_LIST_CHANGE_MAX = 200;

function key(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function validateState(state: MapListState, which: string): string[] {
  const errors: string[] = [];
  const name = state.label.trim();
  if (!name || name.length > MAP_LIST_STATE_LABEL_MAX) {
    errors.push(`The ${which} map needs a name, such as its year (at most ${MAP_LIST_STATE_LABEL_MAX} characters).`);
  }
  const [min, max] = MAP_LIST_FEATURES;
  if (state.features.length < min || state.features.length > max) {
    errors.push(`The ${which} map has ${state.features.length} features; it needs ${min} to ${max}.`);
  }
  const seen = new Set<string>();
  state.features.forEach((feature, i) => {
    const label = feature.label.trim();
    if (!label) {
      errors.push(`Feature ${i + 1} of the ${which} map has no name.`);
      return;
    }
    if (label.length > MAP_LIST_LABEL_MAX) {
      errors.push(`Feature ${i + 1} of the ${which} map has a name over ${MAP_LIST_LABEL_MAX} characters.`);
    }
    if (feature.place.trim().length > MAP_LIST_PLACE_MAX) {
      errors.push(`The place of feature ${i + 1} of the ${which} map is over ${MAP_LIST_PLACE_MAX} characters.`);
    }
    if (seen.has(key(label))) {
      errors.push(`"${label}" is on the ${which} map twice; give each one its own name, such as "${label} (north)".`);
    }
    seen.add(key(label));
  });
  return errors;
}

/** Every problem with the confirmed lists, as sentences the learner can act on. Empty when valid. */
export function validateMapList(spec: MapListSpec): string[] {
  const errors: string[] = [];
  const title = spec.title.trim();
  if (title.length < 5 || title.length > 140) errors.push("The title must be 5 to 140 characters.");
  errors.push(...validateState(spec.before, "first"), ...validateState(spec.after, "second"));
  if (key(spec.before.label) && key(spec.before.label) === key(spec.after.label)) {
    errors.push("The two maps need different names, for example two years.");
  }
  const [min, max] = MAP_LIST_CHANGES;
  if (spec.changes.length < min || spec.changes.length > max) {
    errors.push(`There are ${spec.changes.length} changes listed; there must be ${min} to ${max}.`);
  }
  const seen = new Set<string>();
  spec.changes.forEach((change, i) => {
    const text = change.trim();
    if (!text) errors.push(`Change ${i + 1} is empty.`);
    else if (text.length > MAP_LIST_CHANGE_MAX) errors.push(`Change ${i + 1} is over ${MAP_LIST_CHANGE_MAX} characters.`);
    if (text && seen.has(key(text))) errors.push(`Change ${i + 1} is listed twice.`);
    seen.add(key(text));
  });
  return errors;
}

/** Is this feature named, as whole words, in any change? */
export function mentioned(label: string, changes: string[]): boolean {
  const escaped = key(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u");
  return changes.some((change) => pattern.test(key(change)));
}

export type MapListReview = {
  /** On both maps, in no listed change: did any of them grow, shrink or move? */
  unchanged: string[];
  /** On one map only, yet in no listed change: a change is probably missing. */
  unexplained: string[];
};

export function reviewMapList(spec: MapListSpec): MapListReview {
  const labels = (state: MapListState) => state.features.map((f) => f.label.trim()).filter(Boolean);
  const before = labels(spec.before);
  const after = labels(spec.after);
  const inBefore = new Set(before.map(key));
  const inAfter = new Set(after.map(key));
  const quiet = (label: string) => !mentioned(label, spec.changes);
  return {
    unchanged: after.filter((l) => inBefore.has(key(l)) && quiet(l)),
    unexplained: [...before.filter((l) => !inAfter.has(key(l))), ...after.filter((l) => !inBefore.has(key(l)))].filter(quiet),
  };
}

export function mapListKeyFeatures(spec: MapListSpec, chart: number): Omit<KeyFeature, "id">[] {
  const { unchanged } = reviewMapList(spec);
  const n = spec.changes.length;
  return [
    {
      chart,
      type: "map_overall",
      text: `Overall: ${n} ${n === 1 ? "change" : "changes"} between ${spec.before.label.trim()} and ${spec.after.label.trim()}; on both maps with no change listed: ${unchanged.join(", ") || "nothing"}.`,
    },
    ...spec.changes.map((change) => ({ chart, type: "map_change" as const, text: change.trim() })),
  ];
}

export function mapListFeatureLine(feature: Pick<MapListFeature, "label" | "place">): string {
  const place = feature.place.trim();
  return place ? `${feature.label.trim()}: ${place}` : feature.label.trim();
}

/** Both feature lists and the confirmed changes: the ground truth for an uploaded map. */
export function mapListText(spec: MapListSpec, index: number): string {
  const { unchanged } = reviewMapList(spec);
  return [
    `Visual ${index + 1} (two maps of the same place): ${spec.title.trim()}.`,
    `Map 1, ${spec.before.label.trim()}:`,
    ...spec.before.features.map((f) => `- ${mapListFeatureLine(f)}`),
    `Map 2, ${spec.after.label.trim()}:`,
    ...spec.after.features.map((f) => `- ${mapListFeatureLine(f)}`),
    // Without this the marker sometimes saw a feature in the same place on both
    // lists and overruled a confirmed "was enlarged".
    "The feature lists above give places only, not sizes. A feature listed in the same place on both maps may still have changed: every change below is true.",
    "Changes between the maps (checked against the picture by the learner; this list is the ground truth):",
    ...spec.changes.map((c) => `- ${c.trim()}`),
    `On both maps with no change listed: ${unchanged.join(", ") || "nothing"}.`,
  ].join("\n");
}
