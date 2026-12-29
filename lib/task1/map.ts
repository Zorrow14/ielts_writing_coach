/**
 * Task 1 maps: spec, validation, the change list and layout.
 *
 * Plan, "Rules for process and map visuals": one grid (20 by 14 cells), a
 * fixed set of feature types, an earlier and a later state. Code checks that
 * every feature is inside the grid, buildings do not overlap, labels are
 * unique, and there are three to six changes. The change list (added,
 * removed, moved, replaced, plus enlarged/reduced and extended/shortened/
 * rerouted, which IELTS maps use constantly) is computed here by comparing
 * the two states. Gemini never writes it.
 *
 * Coordinates are grid cells: x runs west to east (0 to 20), y runs north to
 * south (0 to 14), so north is at the top of the drawing.
 *
 *   areas  building, lake, park, trees, farmland, beach, bridge: a rectangle
 *          {x, y, w, h} of whole cells (a lake is drawn as the ellipse inside it)
 *   lines  road, river: 2 to 6 grid points
 *
 * Pure: no server code, no React. Relative imports only (tests run compiled).
 */
import type { KeyFeature } from "./spec";

export const MAP_AREA_TYPES = ["building", "lake", "park", "trees", "farmland", "beach", "bridge"] as const;
export const MAP_LINE_TYPES = ["road", "river"] as const;
export type MapAreaType = (typeof MAP_AREA_TYPES)[number];
export type MapLineType = (typeof MAP_LINE_TYPES)[number];
export type MapFeatureType = MapAreaType | MapLineType;
/** The plan's fixed vocabulary, in its order. */
export const MAP_FEATURE_TYPES: readonly MapFeatureType[] = [
  "road",
  "building",
  "river",
  "lake",
  "park",
  "trees",
  "farmland",
  "beach",
  "bridge",
];

export type GridPoint = { x: number; y: number };
export type MapArea = { type: MapAreaType; label: string; x: number; y: number; w: number; h: number };
export type MapLine = { type: MapLineType; label: string; points: GridPoint[] };
export type MapFeature = MapArea | MapLine;
export type MapState = { label: string; features: MapFeature[] };

export type MapSpec = {
  kind: "map";
  title: string;
  /** Stored with the spec, so a map keeps drawing if the default grid ever changes. */
  width: number;
  height: number;
  before: MapState;
  after: MapState;
};

export const GRID_W = 20;
export const GRID_H = 14;
export const MAP_FEATURES_PER_STATE: readonly [number, number] = [4, 14];
export const MAP_CHANGES: readonly [number, number] = [3, 6];
export const MAP_MIN_UNCHANGED = 2;
export const MAP_LABEL_MAX = 24;
export const MAP_LINE_POINTS: readonly [number, number] = [2, 6];

export function isLine(f: MapFeature): f is MapLine {
  return f.type === "road" || f.type === "river";
}

export const TYPE_NAME: Readonly<Record<MapFeatureType, string>> = {
  road: "a road",
  building: "a building",
  river: "a river",
  lake: "a lake",
  park: "a park",
  trees: "an area of trees",
  farmland: "farmland",
  beach: "a beach",
  bridge: "a bridge",
};

/** Legend wording. */
export const TYPE_LEGEND: Readonly<Record<MapFeatureType, string>> = {
  road: "Road",
  building: "Building",
  river: "River",
  lake: "Lake",
  park: "Park",
  trees: "Trees",
  farmland: "Farmland",
  beach: "Beach",
  bridge: "Bridge",
};

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export type Box = { x: number; y: number; w: number; h: number };

export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function contains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h
  );
}

export function shrink(b: Box, by: number): Box {
  return { x: b.x + by, y: b.y + by, w: Math.max(0, b.w - 2 * by), h: Math.max(0, b.h - 2 * by) };
}

/** Does segment p-q pass through the inside of b? (Liang-Barsky clipping.) */
export function segmentHitsBox(p: GridPoint, q: GridPoint, b: Box): boolean {
  if (b.w <= 0 || b.h <= 0) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const checks: Array<[number, number]> = [
    [-dx, p.x - b.x],
    [dx, b.x + b.w - p.x],
    [-dy, p.y - b.y],
    [dy, b.y + b.h - p.y],
  ];
  for (const [pk, qk] of checks) {
    if (pk === 0) {
      if (qk < 0) return false;
    } else {
      const t = qk / pk;
      if (pk < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

function lineHitsBox(line: MapLine, b: Box): boolean {
  for (let i = 1; i < line.points.length; i += 1) {
    if (segmentHitsBox(line.points[i - 1], line.points[i], b)) return true;
  }
  return false;
}

function bounds(f: MapFeature): Box {
  if (!isLine(f)) return { x: f.x, y: f.y, w: f.w, h: f.h };
  const xs = f.points.map((p) => p.x);
  const ys = f.points.map((p) => p.y);
  // A line has no area; half a cell either side stands in for its width.
  const x = Math.min(...xs) - 0.5;
  const y = Math.min(...ys) - 0.5;
  return { x, y, w: Math.max(...xs) + 0.5 - x, h: Math.max(...ys) + 0.5 - y };
}

function onSegment(p: GridPoint, a: GridPoint, b: GridPoint): boolean {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-9) return false;
  return p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
}

/** Every vertex of `inner` lies on the path of `outer`. */
function covers(outer: MapLine, inner: MapLine): boolean {
  return inner.points.every((p) =>
    outer.points.some((_, i) => i > 0 && onSegment(p, outer.points[i - 1], outer.points[i])),
  );
}

function pathLength(line: MapLine): number {
  let total = 0;
  for (let i = 1; i < line.points.length; i += 1) {
    total += Math.hypot(line.points[i].x - line.points[i - 1].x, line.points[i].y - line.points[i - 1].y);
  }
  return total;
}

function sameGeometry(a: MapFeature, b: MapFeature): boolean {
  if (isLine(a) && isLine(b)) {
    return a.points.length === b.points.length && a.points.every((p, i) => p.x === b.points[i].x && p.y === b.points[i].y);
  }
  if (!isLine(a) && !isLine(b)) return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  return false;
}

// ---------------------------------------------------------------------------
// Words for places: thirds of the grid
// ---------------------------------------------------------------------------

export function compass(p: GridPoint, width: number, height: number): string {
  const col = p.x < width / 3 ? "west" : p.x > (2 * width) / 3 ? "east" : "";
  const row = p.y < height / 3 ? "north" : p.y > (2 * height) / 3 ? "south" : "";
  if (!row && !col) return "the centre";
  return `the ${row && col ? `${row}-${col}` : row || col}`;
}

/** "in the north-west", or "running from the west to the east" for a line. */
export function placeOf(f: MapFeature, width: number, height: number): string {
  if (isLine(f)) {
    const from = compass(f.points[0], width, height);
    const to = compass(f.points[f.points.length - 1], width, height);
    return from === to ? `in ${from}` : `running from ${from} to ${to}`;
  }
  return `in ${compass({ x: f.x + f.w / 2, y: f.y + f.h / 2 }, width, height)}`;
}

function key(label: string): string {
  return label.trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// The change list: computed by comparing the two states
// ---------------------------------------------------------------------------

export type MapChangeType =
  | "added"
  | "removed"
  | "replaced"
  | "moved"
  | "enlarged"
  | "reduced"
  | "extended"
  | "shortened"
  | "rerouted";

export type MapChange = { type: MapChangeType; label: string; text: string };

export type MapDiff = { changes: MapChange[]; unchanged: string[] };

/**
 * Features are matched across the two states by label. A label in only one
 * state is removed or added; a removed and an added feature on the same spot
 * become one "replaced". A matched feature that changed type is replaced; one
 * that changed shape or place is moved, enlarged, reduced (areas), or
 * extended, shortened, rerouted (roads and rivers).
 */
export function compareMaps(spec: MapSpec): MapDiff {
  const { width: W, height: H } = spec;
  const where = (f: MapFeature) => placeOf(f, W, H);
  const name = (f: MapFeature) => TYPE_NAME[f.type];
  const after = new Map(spec.after.features.map((f) => [key(f.label), f]));
  const matched = new Set<string>();
  const changes: MapChange[] = [];
  const unchanged: string[] = [];
  const removed: MapFeature[] = [];

  for (const b of spec.before.features) {
    const a = after.get(key(b.label));
    if (!a) {
      removed.push(b);
      continue;
    }
    matched.add(key(b.label));
    const label = a.label.trim();
    if (a.type !== b.type) {
      changes.push({
        type: "replaced",
        label,
        text: `Replaced: ${b.label.trim()} (${name(b)}, ${where(b)}) became ${name(a)}, ${where(a)}.`,
      });
    } else if (sameGeometry(a, b)) {
      unchanged.push(label);
    } else if (isLine(a) && isLine(b)) {
      const longer = pathLength(a) > pathLength(b);
      const type: MapChangeType =
        longer && covers(a, b) ? "extended" : !longer && covers(b, a) ? "shortened" : "rerouted";
      const verb = type === "extended" ? "Extended" : type === "shortened" ? "Shortened" : "Rerouted";
      changes.push({
        type,
        label,
        text:
          type === "rerouted"
            ? `${verb}: ${label} (${name(a)}), now ${where(a)}; before, ${where(b)}.`
            : `${verb}: ${label} (${name(a)}), now ${where(a)}.`,
      });
    } else if (!isLine(a) && !isLine(b)) {
      const sameSize = a.w === b.w && a.h === b.h;
      const from = where(b).replace(/^in /, "");
      const to = where(a).replace(/^in /, "");
      if (sameSize) {
        changes.push({
          type: "moved",
          label,
          text: from === to ? `Moved: ${label} (${name(a)}), a short distance within ${to}.` : `Moved: ${label} (${name(a)}), from ${from} to ${to}.`,
        });
      } else if (contains(a, b)) {
        changes.push({ type: "enlarged", label, text: `Enlarged: ${label} (${name(a)}, ${where(a)}) was made bigger.` });
      } else if (contains(b, a)) {
        changes.push({ type: "reduced", label, text: `Reduced: ${label} (${name(a)}, ${where(a)}) was made smaller.` });
      } else {
        changes.push({
          type: "moved",
          label,
          text: `Moved: ${label} (${name(a)}), from ${from} to ${to}, and changed in size.`,
        });
      }
    }
  }

  const added = spec.after.features.filter((f) => !matched.has(key(f.label)));

  // Pair removed and added features that occupy the same ground: "replaced".
  const pairs: Array<{ r: number; a: number; area: number }> = [];
  removed.forEach((r, ri) =>
    added.forEach((a, ai) => {
      const area = overlapArea(bounds(r), bounds(a));
      if (area > 0) pairs.push({ r: ri, a: ai, area });
    }),
  );
  pairs.sort((p, q) => q.area - p.area);
  const usedR = new Set<number>();
  const usedA = new Set<number>();
  for (const p of pairs) {
    if (usedR.has(p.r) || usedA.has(p.a)) continue;
    usedR.add(p.r);
    usedA.add(p.a);
    const r = removed[p.r];
    const a = added[p.a];
    changes.push({
      type: "replaced",
      label: a.label.trim(),
      text: `Replaced: ${r.label.trim()} (${name(r)}, ${where(r)}) was replaced by ${a.label.trim()} (${name(a)}).`,
    });
  }
  removed.forEach((r, i) => {
    if (!usedR.has(i)) changes.push({ type: "removed", label: r.label.trim(), text: `Removed: ${r.label.trim()} (${name(r)}, ${where(r)}).` });
  });
  added.forEach((a, i) => {
    if (!usedA.has(i)) changes.push({ type: "added", label: a.label.trim(), text: `Added: ${a.label.trim()} (${name(a)}, ${where(a)}).` });
  });
  return { changes, unchanged };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function cells(f: MapArea): string {
  return `x ${f.x}-${f.x + f.w}, y ${f.y}-${f.y + f.h}`;
}

function validateState(state: MapState, which: string, W: number, H: number): string[] {
  const errors: string[] = [];
  const [fMin, fMax] = MAP_FEATURES_PER_STATE;
  if (!state.label.trim() || state.label.length > 30) errors.push(`The ${which} map needs a label (a year or "Present") of 1 to 30 characters.`);
  if (state.features.length < fMin || state.features.length > fMax) {
    errors.push(`The ${which} map has ${state.features.length} features; it needs ${fMin} to ${fMax}.`);
  }
  const seen = new Set<string>();
  for (const f of state.features) {
    const label = f.label.trim();
    if (!MAP_FEATURE_TYPES.includes(f.type)) {
      errors.push(`${which} map: "${label}" has type "${f.type}"; use one of ${MAP_FEATURE_TYPES.join(", ")}.`);
      continue;
    }
    if (!label) errors.push(`${which} map: a ${f.type} has no label.`);
    else if (label.length > MAP_LABEL_MAX || label.split(/\s+/).length > 4) {
      errors.push(`${which} map: label "${label}" is too long; use at most 4 words and ${MAP_LABEL_MAX} characters.`);
    }
    if (seen.has(key(label))) errors.push(`${which} map: label "${label}" is used twice; labels must be unique within a map.`);
    seen.add(key(label));

    if (isLine(f)) {
      const [pMin, pMax] = MAP_LINE_POINTS;
      if (f.points.length < pMin || f.points.length > pMax) {
        errors.push(`${which} map: ${f.type} "${label}" has ${f.points.length} points; it needs ${pMin} to ${pMax}.`);
      }
      f.points.forEach((p, i) => {
        if (!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.x > W || p.y < 0 || p.y > H) {
          errors.push(`${which} map: ${f.type} "${label}" point (${p.x}, ${p.y}) is outside the grid; x must be 0 to ${W} and y 0 to ${H}, in whole numbers.`);
        }
        if (i > 0 && p.x === f.points[i - 1].x && p.y === f.points[i - 1].y) {
          errors.push(`${which} map: ${f.type} "${label}" repeats the point (${p.x}, ${p.y}).`);
        }
      });
    } else {
      const ints = [f.x, f.y, f.w, f.h].every(Number.isInteger);
      if (!ints || f.w < 1 || f.h < 1 || f.x < 0 || f.y < 0 || f.x + f.w > W || f.y + f.h > H) {
        errors.push(
          `${which} map: ${f.type} "${label}" at x ${f.x}, y ${f.y}, w ${f.w}, h ${f.h} is outside the grid; it must fit inside x 0 to ${W} and y 0 to ${H}, in whole cells, at least 1 by 1.`,
        );
      }
    }
  }

  const areas = state.features.filter((f): f is MapArea => !isLine(f));
  const lines = state.features.filter(isLine);
  const buildings = areas.filter((f) => f.type === "building");
  const lakes = areas.filter((f) => f.type === "lake");
  for (let i = 0; i < buildings.length; i += 1) {
    for (let j = i + 1; j < buildings.length; j += 1) {
      if (overlapArea(buildings[i], buildings[j]) > 0) {
        errors.push(
          `${which} map: building "${buildings[i].label}" (${cells(buildings[i])}) overlaps building "${buildings[j].label}" (${cells(buildings[j])}); buildings must not overlap.`,
        );
      }
    }
    for (const lake of lakes) {
      if (overlapArea(buildings[i], lake) > 0) {
        errors.push(`${which} map: building "${buildings[i].label}" (${cells(buildings[i])}) stands in lake "${lake.label}" (${cells(lake)}).`);
      }
    }
  }
  // A road or river through a building, or a road through a lake. Shrinking
  // the box lets a line run along an edge, which the drawing shows cleanly.
  for (const line of lines) {
    for (const b of buildings) {
      if (lineHitsBox(line, shrink(b, 0.4))) {
        errors.push(`${which} map: ${line.type} "${line.label}" runs through building "${b.label}" (${cells(b)}); route it around.`);
      }
    }
    if (line.type === "road") {
      for (const lake of lakes) {
        if (lineHitsBox(line, shrink(lake, 0.4))) {
          errors.push(`${which} map: road "${line.label}" runs through lake "${lake.label}" (${cells(lake)}); route it around.`);
        }
      }
    }
  }
  const rivers = lines.filter((l) => l.type === "river");
  for (const bridge of areas.filter((f) => f.type === "bridge")) {
    if (!rivers.some((r) => lineHitsBox(r, bridge))) {
      errors.push(`${which} map: bridge "${bridge.label}" (${cells(bridge)}) does not cross a river; place it over a river.`);
    }
  }
  return errors;
}

/** Every problem with a map spec, as sentences Gemini can repair from. Empty when valid. */
export function validateMap(spec: MapSpec): string[] {
  const errors: string[] = [];
  if (spec.title.trim().length < 5 || spec.title.length > 140) errors.push("The map title must be 5 to 140 characters.");
  if (spec.width !== GRID_W || spec.height !== GRID_H) errors.push(`The grid must be ${GRID_W} by ${GRID_H}.`);
  errors.push(...validateState(spec.before, "earlier", spec.width, spec.height));
  errors.push(...validateState(spec.after, "later", spec.width, spec.height));
  if (key(spec.before.label) && key(spec.before.label) === key(spec.after.label)) {
    errors.push("The two maps need different labels, for example two years.");
  }
  if (errors.length > 0) return errors;

  const { changes, unchanged } = compareMaps(spec);
  const [cMin, cMax] = MAP_CHANGES;
  if (changes.length < cMin || changes.length > cMax) {
    errors.push(
      `Comparing the two maps gives ${changes.length} changes; there must be ${cMin} to ${cMax}. ` +
        `Features match by label, so an unchanged feature must keep exactly the same label, type and coordinates in both maps. ` +
        `The changes found were: ${changes.map((c) => c.text).join(" ") || "none"}`,
    );
  }
  if (unchanged.length < MAP_MIN_UNCHANGED) {
    errors.push(
      `Only ${unchanged.length} features are identical in both maps; keep at least ${MAP_MIN_UNCHANGED} unchanged (same label, type and coordinates) so the maps can be compared.`,
    );
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Key features and text for the marker and for screen readers
// ---------------------------------------------------------------------------

export function mapKeyFeatures(spec: MapSpec, chart: number): Omit<KeyFeature, "id">[] {
  const { changes, unchanged } = compareMaps(spec);
  const counts = new Map<MapChangeType, number>();
  for (const c of changes) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  const summary = [...counts.entries()].map(([type, n]) => `${n} ${type}`).join(", ");
  return [
    {
      chart,
      type: "map_overall",
      text: `Overall: ${changes.length} changes between ${spec.before.label.trim()} and ${spec.after.label.trim()} (${summary}); unchanged: ${unchanged.join(", ") || "nothing"}.`,
    },
    ...changes.map((c) => ({ chart, type: `map_${c.type}` as const, text: c.text })),
  ];
}

function featureLine(f: MapFeature, W: number, H: number): string {
  return `${f.label.trim()}: ${TYPE_NAME[f.type]}, ${placeOf(f, W, H)}`;
}

/** Both states and the computed change list: the ground truth for a map. */
export function mapText(spec: MapSpec, index: number): string {
  const { width: W, height: H } = spec;
  const { changes, unchanged } = compareMaps(spec);
  return [
    `Visual ${index + 1} (two maps of the same place): ${spec.title}. North is at the top.`,
    `Map 1, ${spec.before.label.trim()}:`,
    ...spec.before.features.map((f) => `- ${featureLine(f, W, H)}`),
    `Map 2, ${spec.after.label.trim()}:`,
    ...spec.after.features.map((f) => `- ${featureLine(f, W, H)}`),
    "Changes between the maps (computed by comparing them; this list is the ground truth):",
    ...changes.map((c) => `- ${c.text}`),
    `Unchanged: ${unchanged.join(", ") || "nothing"}.`,
  ].join("\n");
}

export function describeMap(spec: MapSpec): string {
  const { changes } = compareMaps(spec);
  return `Two maps of the same place: ${spec.title}. The first shows ${spec.before.label.trim()} with ${spec.before.features.length} labelled features; the second shows ${spec.after.label.trim()}, with ${changes.length} changes. Every feature and change is listed under "Show the maps as text".`;
}

/** For the text alternative: one state's features as sentences. */
export function stateLines(spec: MapSpec, state: MapState): string[] {
  return state.features.map((f) => featureLine(f, spec.width, spec.height));
}

// ---------------------------------------------------------------------------
// Layout: drawing units are CELL per grid cell
// ---------------------------------------------------------------------------

export const CELL = 30;
export const LABEL_FONT = 12;
/** A conservative average glyph width for the label font, so estimated boxes are never too small. */
const CHAR_W = LABEL_FONT * 0.6;
const LABEL_H = 16;

export type Px = { x: number; y: number };
export type PxRect = { x: number; y: number; w: number; h: number };

export type MapShapePart =
  | "farmland"
  | "furrow"
  | "beach"
  | "park"
  | "tree"
  | "lake"
  | "river"
  | "road"
  | "road-centre"
  | "bridge"
  | "building";

/** P is the set of parts drawn: a map of proposed sites (map-sites.ts) adds its own. */
export type MapShape<P = MapShapePart> =
  | { shape: "rect"; part: P; x: number; y: number; w: number; h: number; r: number }
  | { shape: "ellipse"; part: P; cx: number; cy: number; rx: number; ry: number }
  | { shape: "circle"; part: P; cx: number; cy: number; r: number }
  | { shape: "path"; part: P; points: Px[]; width: number };

export type MapLabel = { text: string; x: number; y: number; box: PxRect };

export type MapLayout = {
  width: number;
  height: number;
  shapes: MapShape[];
  labels: MapLabel[];
  /** The north arrow's box, kept clear of labels. */
  compass: PxRect;
};

/** Drawing order: ground first, buildings on top. */
const ORDER: readonly MapFeatureType[] = ["farmland", "beach", "park", "trees", "lake", "river", "road", "bridge", "building"];

export function px(p: GridPoint): Px {
  return { x: p.x * CELL, y: p.y * CELL };
}

export function shapesFor(f: MapFeature): MapShape[] {
  if (isLine(f)) {
    const points = f.points.map(px);
    if (f.type === "river") return [{ shape: "path", part: "river", points, width: CELL * 0.9 }];
    return [
      { shape: "path", part: "road", points, width: CELL * 0.7 },
      { shape: "path", part: "road-centre", points, width: 1.5 },
    ];
  }
  const x = f.x * CELL;
  const y = f.y * CELL;
  const w = f.w * CELL;
  const h = f.h * CELL;
  switch (f.type) {
    case "lake":
      return [{ shape: "ellipse", part: "lake", cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 }];
    case "trees": {
      const trees: MapShape[] = [];
      for (let i = 0; i < f.w; i += 1) {
        for (let j = 0; j < f.h; j += 1) {
          trees.push({ shape: "circle", part: "tree", cx: x + (i + 0.5) * CELL, cy: y + (j + 0.5) * CELL, r: CELL * 0.34 });
        }
      }
      return trees;
    }
    case "farmland": {
      const out: MapShape[] = [{ shape: "rect", part: "farmland", x, y, w, h, r: 0 }];
      for (let k = 1; k < f.h * 2; k += 1) {
        out.push({
          shape: "path",
          part: "furrow",
          points: [
            { x: x + 4, y: y + (k * CELL) / 2 },
            { x: x + w - 4, y: y + (k * CELL) / 2 },
          ],
          width: 1,
        });
      }
      return out;
    }
    case "building":
      return [{ shape: "rect", part: "building", x: x + 2, y: y + 2, w: w - 4, h: h - 4, r: 1 }];
    case "park":
      return [{ shape: "rect", part: "park", x, y, w, h, r: 6 }];
    case "beach":
      return [{ shape: "rect", part: "beach", x, y, w, h, r: 4 }];
    case "bridge":
      return [{ shape: "rect", part: "bridge", x: x + 1, y: y + 1, w: w - 2, h: h - 2, r: 2 }];
  }
}

export function boxesOverlap(a: PxRect, b: PxRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function clampBox(b: PxRect, W: number, H: number): PxRect {
  return {
    x: Math.min(Math.max(b.x, 2), W - 2 - b.w),
    y: Math.min(Math.max(b.y, 2), H - 2 - b.h),
    w: b.w,
    h: b.h,
  };
}

export function labelSize(text: string): { w: number; h: number } {
  return { w: Math.ceil(text.length * CHAR_W) + 6, h: LABEL_H };
}

/** Where a label could go, best first, as box centres. */
export function candidates(f: MapFeature, size: { w: number; h: number }): Px[] {
  if (isLine(f)) {
    const segments = f.points
      .slice(1)
      .map((q, i) => ({ p: px(f.points[i]), q: px(q) }))
      .sort((s, t) => Math.hypot(t.q.x - t.p.x, t.q.y - t.p.y) - Math.hypot(s.q.x - s.p.x, s.q.y - s.p.y));
    const out: Px[] = [];
    for (const { p, q } of segments) {
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      // Perpendicular offsets clear of the line's own width.
      const nx = -(q.y - p.y) / len;
      const ny = (q.x - p.x) / len;
      const off = CELL / 2 + size.h / 2 + 2;
      out.push({ x: mid.x + nx * off, y: mid.y + ny * off }, { x: mid.x - nx * off, y: mid.y - ny * off });
      // Further along the segment, for a long line crowded at its middle.
      for (const t of [0.25, 0.75]) {
        const at = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        out.push({ x: at.x + nx * off, y: at.y + ny * off }, { x: at.x - nx * off, y: at.y - ny * off });
      }
    }
    return out;
  }
  const r = { x: f.x * CELL, y: f.y * CELL, w: f.w * CELL, h: f.h * CELL };
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return [
    { x: cx, y: cy },
    { x: cx, y: r.y - size.h / 2 - 2 },
    { x: cx, y: r.y + r.h + size.h / 2 + 2 },
    { x: r.x + r.w + size.w / 2 + 2, y: cy },
    { x: r.x - size.w / 2 - 2, y: cy },
  ];
}

/**
 * Shapes in drawing order, then labels. Labels are placed small features
 * first; each takes its first candidate that is clear of every placed label
 * and of other buildings, then of labels only, then its first candidate.
 */
export function mapLayout(spec: MapSpec, state: MapState): MapLayout {
  const W = spec.width * CELL;
  const H = spec.height * CELL;
  const features = [...state.features].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  const shapes = features.flatMap(shapesFor);
  const compassBox: PxRect = { x: W - 30, y: 4, w: 26, h: 40 };

  const buildingBoxes = state.features
    .filter((f): f is MapArea => f.type === "building")
    .map((f) => ({ label: f.label, box: { x: f.x * CELL, y: f.y * CELL, w: f.w * CELL, h: f.h * CELL } }));
  const size = (f: MapFeature) => (isLine(f) ? Infinity : f.w * f.h);
  const order = [...state.features].sort((a, b) => size(a) - size(b));

  const placed: PxRect[] = [compassBox];
  const labels: MapLabel[] = [];
  for (const f of order) {
    const text = f.label.trim();
    const s = labelSize(text);
    const boxes = candidates(f, s).map((c) => clampBox({ x: c.x - s.w / 2, y: c.y - s.h / 2, w: s.w, h: s.h }, W, H));
    const clearOfLabels = (b: PxRect) => placed.every((p) => !boxesOverlap(b, p));
    const clearOfBuildings = (b: PxRect) => buildingBoxes.every((o) => o.label === f.label || !boxesOverlap(b, o.box));
    const box = boxes.find((b) => clearOfLabels(b) && clearOfBuildings(b)) ?? boxes.find(clearOfLabels) ?? boxes[0];
    placed.push(box);
    labels.push({ text, x: box.x + box.w / 2, y: box.y + box.h / 2 + LABEL_FONT * 0.35, box });
  }
  return { width: W, height: H, shapes, labels, compass: compassBox };
}

/** The feature types drawn in either state, in legend order. */
export function legendTypes(spec: MapSpec): MapFeatureType[] {
  const present = new Set([...spec.before.features, ...spec.after.features].map((f) => f.type));
  return MAP_FEATURE_TYPES.filter((t) => present.has(t));
}
