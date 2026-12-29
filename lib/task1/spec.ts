/**
 * Task 1 chart specs: the one object that is drawn, stored and marked against.
 *
 * Plan, "Task 1 visual generation": Gemini writes the numbers, code validates
 * them, the browser draws them, and the marker receives the same object as
 * ground truth. This file is pure (no server code, no React), so the browser,
 * the server and the tests all use the same rules.
 *
 * Every chart kind uses one shape: `categories` along one dimension and
 * `series` (each with one value per category) along the other.
 *
 *   line   categories = time points on the x-axis; series = the lines
 *   bar    categories = the groups on the x-axis;  series = bars per group
 *   pie    categories = the slices;                series = the pies (1 or 2)
 *   table  categories = the columns;               series = the rows
 *
 * Relative imports only: tests run this file as compiled CommonJS, where the
 * "@/" alias does not resolve.
 */

export const CHART_KINDS = ["line", "bar", "pie", "table"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** The chart subtypes. Process and map are in visual.ts (TASK1_VISUAL_SUBTYPES). */
export const CHART_SUBTYPES = ["line", "bar", "pie", "table", "mixed"] as const;
export type ChartSubtype = (typeof CHART_SUBTYPES)[number];

export type Series = { name: string; values: number[] };

export type ChartSpec = {
  kind: ChartKind;
  title: string;
  /** "%" for pies; otherwise a unit such as "million tonnes" or "°C". */
  unit: string;
  /** What the categories are: "Year", "Age group", "Energy source". */
  categoryLabel: string;
  /** What the series are: "Country", "Gender", "Year". */
  seriesLabel: string;
  categories: string[];
  series: Series[];
};

/**
 * The limits per kind. "Compared items" (the plan's "three to six categories
 * or series") are the series for line and table, and the categories for bar
 * and pie. The other dimension has its own range.
 */
export const LIMITS: Readonly<
  Record<
    ChartKind,
    { categories: readonly [number, number]; series: readonly [number, number] }
  >
> = {
  line: { categories: [4, 10], series: [3, 6] },
  bar: { categories: [3, 6], series: [1, 4] },
  pie: { categories: [3, 6], series: [1, 2] },
  table: { categories: [2, 6], series: [3, 6] },
};

/**
 * Looser limits for a chart the learner uploaded (Phase 6): a real exam chart
 * can have two lines or ten years. The ceilings are what the renderer draws
 * clearly: six colours (Task1Visual's COLOURS) for the compared items, and a
 * readable number of points along the axis. A table uses no colours.
 */
export const UPLOAD_LIMITS: typeof LIMITS = {
  line: { categories: [2, 12], series: [1, 6] },
  bar: { categories: [2, 12], series: [1, 6] },
  pie: { categories: [2, 6], series: [1, 2] },
  table: { categories: [2, 8], series: [1, 10] },
};

/** A pie's slices must sum to 100 within this, to allow for rounding. */
export const PIE_SUM_TOLERANCE = 1;

export const KIND_NAME: Readonly<Record<ChartKind, string>> = {
  line: "line graph",
  bar: "bar chart",
  pie: "pie chart",
  table: "table",
};

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function label(value: string): string {
  return value.trim().toLowerCase();
}

function checkLabels(where: string, labels: string[], errors: string[]) {
  const seen = new Set<string>();
  for (const value of labels) {
    if (!value.trim()) errors.push(`${where} has an empty label.`);
    else if (value.length > 40) errors.push(`${where} label "${value.slice(0, 20)}..." is over 40 characters.`);
    else if (seen.has(label(value))) errors.push(`${where} label "${value}" appears twice.`);
    seen.add(label(value));
  }
}

/**
 * Every problem with one spec, as short sentences that can be sent back to
 * Gemini for a repair, or shown to the learner correcting an upload. Empty
 * when the spec is valid.
 *
 * `upload`: the chart came from the learner's photo, so the counts follow
 * UPLOAD_LIMITS, and zero or negative values are allowed (a temperature in
 * °C, a year with no sales). A pie slice still cannot be negative.
 */
export function validateSpec(spec: ChartSpec, options: { upload?: boolean } = {}): string[] {
  const errors: string[] = [];
  const upload = options.upload === true;
  const limits = (upload ? UPLOAD_LIMITS : LIMITS)[spec.kind];
  const name = KIND_NAME[spec.kind];

  if (spec.title.trim().length < 5 || spec.title.length > 140) {
    errors.push(`The ${name} title must be 5 to 140 characters.`);
  }
  if (!spec.unit.trim() || spec.unit.length > 30) {
    errors.push(`The ${name} needs a unit of 1 to 30 characters.`);
  }
  if (spec.kind === "pie" && spec.unit.trim() !== "%") {
    errors.push(`A pie chart's unit must be "%".`);
  }
  if (!spec.categoryLabel.trim() || !spec.seriesLabel.trim()) {
    errors.push(`The ${name} needs a categoryLabel and a seriesLabel.`);
  }

  const [cMin, cMax] = limits.categories;
  if (spec.categories.length < cMin || spec.categories.length > cMax) {
    errors.push(
      `The ${name} has ${spec.categories.length} categories; it needs ${cMin} to ${cMax}.`,
    );
  }
  const [sMin, sMax] = limits.series;
  if (spec.series.length < sMin || spec.series.length > sMax) {
    errors.push(`The ${name} has ${spec.series.length} series; it needs ${sMin} to ${sMax}.`);
  }
  checkLabels(`A ${name} category`, spec.categories, errors);
  checkLabels(`A ${name} series`, spec.series.map((s) => s.name), errors);

  for (const series of spec.series) {
    if (series.values.length !== spec.categories.length) {
      errors.push(
        `Series "${series.name}" has ${series.values.length} values but there are ${spec.categories.length} categories; they must match.`,
      );
      continue;
    }
    if (upload) {
      if (series.values.some((v) => !Number.isFinite(v))) {
        errors.push(`Series "${series.name}" has a value that is not a number.`);
      } else if (spec.kind === "pie" && series.values.some((v) => v < 0)) {
        errors.push(`Pie "${series.name}" has a negative slice; a share cannot be below zero.`);
      }
    } else if (series.values.some((v) => !Number.isFinite(v) || v <= 0)) {
      errors.push(`Series "${series.name}" has a value that is zero, negative or not a number; every value must be positive.`);
    }
    if (spec.kind === "pie") {
      const sum = series.values.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > PIE_SUM_TOLERANCE) {
        errors.push(
          `Pie "${series.name}" sums to ${round(sum)}; its slices must sum to 100 (within ${PIE_SUM_TOLERANCE}).`,
        );
      }
    }
  }

  // Too-tidy data makes a poor practice chart: not every value the same.
  const all = spec.series.flatMap((s) => s.values);
  if (all.length > 2 && new Set(all).size === 1) {
    errors.push(`All values in the ${name} are identical; the data needs variation.`);
  }
  return errors;
}

/** A mixed prompt is exactly two charts of different kinds on one topic. */
export function validateVisuals(specs: ChartSpec[], subtype: ChartSubtype): string[] {
  const errors: string[] = [];
  if (subtype === "mixed") {
    if (specs.length !== 2) errors.push("A mixed prompt needs exactly two charts.");
    else if (specs[0].kind === specs[1].kind) errors.push("The two charts of a mixed prompt must be of different kinds.");
  } else if (specs.length !== 1 || specs[0].kind !== subtype) {
    errors.push(`A ${subtype} prompt needs exactly one ${KIND_NAME[subtype as ChartKind]}.`);
  }
  specs.forEach((spec, index) => {
    const prefix = specs.length > 1 ? `Chart ${index + 1}: ` : "";
    for (const error of validateSpec(spec)) errors.push(prefix + error);
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** "45%", "3.2 million tonnes". Numbers keep up to two decimals. */
export function formatValue(value: number, unit: string): string {
  const number = round(value).toLocaleString("en-GB", { maximumFractionDigits: 2 });
  const u = unit.trim();
  return u === "%" ? `${number}%` : `${number} ${u}`;
}

// ---------------------------------------------------------------------------
// Key features: computed here from the numbers, never by the model
// ---------------------------------------------------------------------------

export type KeyFeatureType =
  | "overall_trend"
  | "highest"
  | "lowest"
  | "biggest_increase"
  | "biggest_decrease"
  | "crossover"
  | "largest_share"
  | "smallest_share"
  | "biggest_gap"
  // Process diagrams (process.ts)
  | "process_overall"
  | "process_start"
  | "process_middle"
  | "process_end"
  // Maps (map.ts): the overall picture, then one per computed change
  | "map_overall"
  | "map_added"
  | "map_removed"
  | "map_replaced"
  | "map_moved"
  | "map_enlarged"
  | "map_reduced"
  | "map_extended"
  | "map_shortened"
  | "map_rerouted"
  // Uploaded maps (map-list.ts): one per change the learner confirmed
  | "map_change"
  // One uploaded map (map-single.ts): one per comparison the learner confirmed
  | "map_comparison";

export type KeyFeature = {
  /** Stable within a prompt: "k1", "k2", ... The marker reports coverage by id. */
  id: string;
  /** Index into the prompt's visual_spec array. */
  chart: number;
  type: KeyFeatureType;
  /** A plain sentence written by code, e.g. "Highest: Spain in 2010 (45%)." */
  text: string;
};

type Cell = { series: string; category: string; value: number };

function cells(spec: ChartSpec): Cell[] {
  return spec.series.flatMap((s) =>
    s.values.map((value, i) => ({ series: s.name, category: spec.categories[i], value })),
  );
}

function maxBy<T>(items: T[], score: (item: T) => number): T {
  return items.reduce((best, item) => (score(item) > score(best) ? item : best));
}

function minBy<T>(items: T[], score: (item: T) => number): T {
  return items.reduce((best, item) => (score(item) < score(best) ? item : best));
}

function cellText(cell: Cell, spec: ChartSpec): string {
  // A single-series chart has no series worth naming.
  const who = spec.series.length > 1 ? `${cell.series}, ${cell.category}` : cell.category;
  return `${who} (${formatValue(cell.value, spec.unit)})`;
}

function featuresFor(spec: ChartSpec, chart: number): Omit<KeyFeature, "id">[] {
  const out: Omit<KeyFeature, "id">[] = [];
  const add = (type: KeyFeatureType, text: string) => out.push({ chart, type, text });
  const first = spec.categories[0];
  const last = spec.categories[spec.categories.length - 1];

  if (spec.kind === "pie") {
    for (const pie of spec.series) {
      const slices = pie.values.map((value, i) => ({ category: spec.categories[i], value }));
      const big = maxBy(slices, (s) => s.value);
      const small = minBy(slices, (s) => s.value);
      const where = spec.series.length > 1 ? ` in ${pie.name}` : "";
      add("largest_share", `Largest share${where}: ${big.category} (${formatValue(big.value, "%")}).`);
      add("smallest_share", `Smallest share${where}: ${small.category} (${formatValue(small.value, "%")}).`);
    }
    if (spec.series.length === 2) {
      const [a, b] = spec.series;
      const changes = spec.categories.map((category, i) => ({ category, delta: b.values[i] - a.values[i] }));
      const up = maxBy(changes, (c) => c.delta);
      const down = minBy(changes, (c) => c.delta);
      if (up.delta > 0) {
        add("biggest_increase", `Biggest rise from ${a.name} to ${b.name}: ${up.category} (+${round(up.delta)} percentage points).`);
      }
      if (down.delta < 0) {
        add("biggest_decrease", `Biggest fall from ${a.name} to ${b.name}: ${down.category} (${round(down.delta)} percentage points).`);
      }
    }
    return out;
  }

  const all = cells(spec);
  add("highest", `Highest: ${cellText(maxBy(all, (c) => c.value), spec)}.`);
  add("lowest", `Lowest: ${cellText(minBy(all, (c) => c.value), spec)}.`);

  if (spec.kind === "line" || spec.kind === "table") {
    // First to last category: the overall movement of each series.
    const moves = spec.series.map((s) => ({
      name: s.name,
      from: s.values[0],
      to: s.values[s.values.length - 1],
      delta: s.values[s.values.length - 1] - s.values[0],
    }));
    const rising = moves.filter((m) => m.delta > 0).length;
    const falling = moves.filter((m) => m.delta < 0).length;
    const things = spec.kind === "line" ? "lines" : "rows";
    add(
      "overall_trend",
      `From ${first} to ${last}, ${rising} of the ${moves.length} ${things} rose and ${falling} fell.`,
    );
    const up = maxBy(moves, (m) => m.delta);
    const down = minBy(moves, (m) => m.delta);
    if (up.delta > 0) {
      add(
        "biggest_increase",
        `Biggest increase, ${first} to ${last}: ${up.name} (${formatValue(up.from, spec.unit)} to ${formatValue(up.to, spec.unit)}).`,
      );
    }
    if (down.delta < 0) {
      add(
        "biggest_decrease",
        `Biggest decrease, ${first} to ${last}: ${down.name} (${formatValue(down.from, spec.unit)} to ${formatValue(down.to, spec.unit)}).`,
      );
    }
  }

  if (spec.kind === "line") {
    // A crossover: the order of two series flips between adjacent points.
    for (let a = 0; a < spec.series.length; a += 1) {
      for (let b = a + 1; b < spec.series.length; b += 1) {
        const A = spec.series[a];
        const B = spec.series[b];
        for (let i = 1; i < spec.categories.length; i += 1) {
          const before = A.values[i - 1] - B.values[i - 1];
          const after = A.values[i] - B.values[i];
          if (before !== 0 && after !== 0 && Math.sign(before) !== Math.sign(after)) {
            const leader = after > 0 ? A.name : B.name;
            const other = after > 0 ? B.name : A.name;
            add(
              "crossover",
              `${leader} overtook ${other} between ${spec.categories[i - 1]} and ${spec.categories[i]}.`,
            );
          }
        }
      }
    }
  }

  if (spec.kind === "bar" && spec.series.length > 1) {
    const gaps = spec.categories.map((category, i) => {
      const values = spec.series.map((s) => ({ name: s.name, value: s.values[i] }));
      const top = maxBy(values, (v) => v.value);
      const bottom = minBy(values, (v) => v.value);
      return { category, top, bottom, gap: top.value - bottom.value };
    });
    const widest = maxBy(gaps, (g) => g.gap);
    add(
      "biggest_gap",
      `Widest gap between ${spec.seriesLabel.toLowerCase()} values: ${widest.category} (${widest.top.name} ${formatValue(widest.top.value, spec.unit)}, ${widest.bottom.name} ${formatValue(widest.bottom.value, spec.unit)}).`,
    );
  }
  return out;
}

/** At most this many crossovers are kept, so a tangled chart cannot flood the key. */
const MAX_CROSSOVERS = 3;

export function keyFeatures(specs: ChartSpec[]): KeyFeature[] {
  const features = specs.flatMap((spec, chart) => {
    let crossovers = 0;
    return featuresFor(spec, chart).filter((f) => f.type !== "crossover" || (crossovers += 1) <= MAX_CROSSOVERS);
  });
  return features.map((feature, index) => ({ ...feature, id: `k${index + 1}` }));
}

// ---------------------------------------------------------------------------
// The question line: a fixed template; only the first sentence is generated
// ---------------------------------------------------------------------------

export const TASK1_INSTRUCTION =
  "Summarise the information by selecting and reporting the main features, and make comparisons where relevant.";
export const TASK1_MIN_WORDS = 150;
export const TASK1_TIME_LIMIT_SEC = 20 * 60;

export function task1Question(description: string): string {
  return `${description.trim()}\n\n${TASK1_INSTRUCTION}\n\nWrite at least ${TASK1_MIN_WORDS} words.`;
}

// ---------------------------------------------------------------------------
// What the renderers draw. The done-when test checks these against the spec.
// ---------------------------------------------------------------------------

/** Recharts series keys are positional ("s0", "s1"): a name with a dot in it
 * would be read by Recharts as a nested path. */
export function seriesKey(index: number): string {
  return `s${index}`;
}

/** Rows for a Recharts line or bar chart: one per category. */
export function categoryRows(spec: ChartSpec): Array<Record<string, string | number>> {
  return spec.categories.map((category, i) => {
    const row: Record<string, string | number> = { category };
    spec.series.forEach((s, index) => {
      row[seriesKey(index)] = s.values[i];
    });
    return row;
  });
}

/** Slices for one Recharts pie. */
export function pieSlices(spec: ChartSpec, pie: number): Array<{ name: string; value: number }> {
  return spec.categories.map((name, i) => ({ name, value: spec.series[pie].values[i] }));
}

export type DataTable = {
  caption: string;
  /** The corner cell, then one header per category. */
  headers: string[];
  /** One row per series: its name, then the formatted values. */
  rows: Array<{ name: string; cells: string[] }>;
};

/** The table drawn for a "table" chart, and the data-table alternative of every other chart. */
export function dataTable(spec: ChartSpec): DataTable {
  const unit = spec.unit.trim();
  return {
    caption: unit === "%" ? spec.title : `${spec.title} (${unit})`,
    headers: [spec.seriesLabel, ...spec.categories],
    rows: spec.series.map((s) => ({
      name: s.name,
      cells: s.values.map((v) => round(v).toLocaleString("en-GB", { maximumFractionDigits: 2 })),
    })),
  };
}

/** One paragraph for screen readers. */
export function describeSpec(spec: ChartSpec): string {
  const name = KIND_NAME[spec.kind];
  const series = spec.series.map((s) => s.name).join(", ");
  const categories = spec.categories.join(", ");
  if (spec.kind === "pie") {
    return `${spec.series.length === 2 ? "Two pie charts" : "A pie chart"}: ${spec.title}. Slices: ${categories}${spec.series.length === 2 ? `, for ${series}` : ""}. The full figures are in the data table.`;
  }
  return `A ${name}: ${spec.title}, in ${spec.unit.trim()}. ${spec.seriesLabel}: ${series}. ${spec.categoryLabel}: ${categories}. The full figures are in the data table.`;
}
