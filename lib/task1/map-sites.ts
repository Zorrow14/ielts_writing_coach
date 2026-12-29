/**
 * A generated single map with proposed sites to compare: "The map below shows
 * a town where two locations, A1 and A2, are proposed for a new school."
 *
 * It uses the grid of the before-and-after maps (map.ts) but one state, more
 * feature types (a railway, a centre, housing, a business district, sites),
 * and no change list. Gemini writes only the spec. Code checks it, words the
 * question, and computes every comparison between the sites (compareSites):
 * where each lies from the centre, which is nearer, the side of the river,
 * the railway or road to the centre, the nearest park, housing and business
 * area, and what stands next to it.
 *
 * For marking, toMapSingle turns the map and those facts into the same lists
 * an uploaded single map has (map-single.ts), so both are marked alike.
 *
 * The map has no scale, so distances are only ever compared, and two that
 * look alike are called about the same. "Next to" means within one cell.
 *
 * Pure: no server code, no React. Relative imports only (tests run compiled).
 */
import {
  boxesOverlap,
  candidates,
  CELL,
  clampBox,
  compass,
  GRID_H,
  GRID_W,
  LABEL_FONT,
  labelSize,
  MAP_AREA_TYPES,
  MAP_LABEL_MAX,
  MAP_LINE_POINTS,
  MAP_LINE_TYPES,
  overlapArea,
  px,
  segmentHitsBox,
  shapesFor,
  shrink,
  TYPE_LEGEND,
  TYPE_NAME,
  type Box,
  type GridPoint,
  type MapFeature,
  type MapLabel,
  type MapShape,
  type MapShapePart,
  type PxRect,
} from "./map";
import type { MapSingleSpec } from "./map-single";

export const SITE_AREA_TYPES = [...MAP_AREA_TYPES, "centre", "housing", "business", "site"] as const;
export const SITE_LINE_TYPES = [...MAP_LINE_TYPES, "railway"] as const;
export type SiteAreaType = (typeof SITE_AREA_TYPES)[number];
export type SiteLineType = (typeof SITE_LINE_TYPES)[number];
export type SiteFeatureType = SiteAreaType | SiteLineType;
/** In legend order. */
export const SITE_FEATURE_TYPES: readonly SiteFeatureType[] = [
  "site",
  "centre",
  "business",
  "housing",
  "park",
  "railway",
  "road",
  "river",
  "bridge",
  "lake",
  "trees",
  "farmland",
  "beach",
  "building",
];

export type SiteArea = { type: SiteAreaType; label: string; x: number; y: number; w: number; h: number };
export type SiteLine = { type: SiteLineType; label: string; points: GridPoint[] };
export type SiteFeature = SiteArea | SiteLine;

export const SITE_USES = [
  "school",
  "hospital",
  "library",
  "supermarket",
  "sports centre",
  "hotel",
  "museum",
  "community centre",
  "theatre",
  "health clinic",
] as const;
export type SiteUse = (typeof SITE_USES)[number];

export const SITE_SETTINGS = ["town", "city", "village"] as const;
export type SiteSetting = (typeof SITE_SETTINGS)[number];

export type MapSitesSpec = {
  kind: "map_sites";
  title: string;
  /** What is proposed, and where: both go into the question. */
  use: SiteUse;
  setting: SiteSetting;
  width: number;
  height: number;
  features: SiteFeature[];
};

export const SITE_COUNT: readonly [number, number] = [2, 3];
export const SITE_FEATURES: readonly [number, number] = [8, 15];
export const SITE_MAX_SIZE = 3;
/** Every two sites must differ in at least this many computed facts. */
export const MIN_DIFFERENCES = 3;
/** At most this gap, in cells, is "next to". */
export const NEXT_TO = 1;
/** Distances closer than this, in cells, are "about the same". */
export const CLEARLY_NEARER = 1.5;

const NAME: Readonly<Record<SiteFeatureType, string>> = {
  ...TYPE_NAME,
  railway: "a railway",
  centre: "the centre",
  housing: "a housing area",
  business: "a business area",
  site: "a proposed site",
};

export const SITE_LEGEND: Readonly<Record<SiteFeatureType, string>> = {
  ...TYPE_LEGEND,
  railway: "Railway",
  centre: "Centre",
  housing: "Housing",
  business: "Business area",
  site: "Proposed site",
};

export function isSiteLine(f: SiteFeature): f is SiteLine {
  return f.type === "road" || f.type === "river" || f.type === "railway";
}

function isArea(f: SiteFeature): f is SiteArea {
  return !isSiteLine(f);
}

function key(label: string): string {
  return label.trim().toLowerCase();
}

/** The proposed sites, in label order. */
export function sitesOf(spec: MapSitesSpec): SiteArea[] {
  return spec.features
    .filter(isArea)
    .filter((f) => f.type === "site")
    .sort((a, b) => a.label.localeCompare(b.label));
}

function centreOf(spec: MapSitesSpec): SiteArea | undefined {
  return spec.features.filter(isArea).find((f) => f.type === "centre");
}

/** "A1 and A2", "A1, A2 and A3". */
export function joinNames(names: string[], word: "and" | "or" = "and"): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} ${word} ${names[names.length - 1]}`;
}

/** The question's first sentence: a fixed template, never written by the model. */
export function sitesDescription(spec: MapSitesSpec): string {
  const labels = sitesOf(spec).map((s) => s.label.trim());
  const count = labels.length === 3 ? "three" : "two";
  return `The map below shows a ${spec.setting} where ${count} locations, ${joinNames(labels)}, are proposed for a new ${spec.use}.`;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

function middle(b: Box): GridPoint {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/** The empty space between two areas, in cells; 0 when they touch. */
export function areaGap(a: Box, b: Box): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

function pointToSegment(p: GridPoint, a: GridPoint, b: GridPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function segments(line: SiteLine): Array<[GridPoint, GridPoint]> {
  return line.points.slice(1).map((q, i) => [line.points[i], q]);
}

/** The space between a line and an area, in cells; 0 when the line touches or enters it. */
export function lineGap(line: SiteLine, b: Box): number {
  const corners = [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x, y: b.y + b.h },
    { x: b.x + b.w, y: b.y + b.h },
  ];
  let best = Infinity;
  for (const [p, q] of segments(line)) {
    if (segmentHitsBox(p, q, b)) return 0;
    for (const end of [p, q]) best = Math.min(best, areaGap({ ...end, w: 0, h: 0 }, b));
    for (const corner of corners) best = Math.min(best, pointToSegment(corner, p, q));
  }
  return best;
}

function gap(site: SiteArea, f: SiteFeature): number {
  return isSiteLine(f) ? lineGap(f, site) : areaGap(site, f);
}

function cross(o: GridPoint, a: GridPoint, b: GridPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function segmentsMeet(p: GridPoint, q: GridPoint, r: GridPoint, s: GridPoint): boolean {
  const d1 = cross(r, s, p);
  const d2 = cross(r, s, q);
  const d3 = cross(p, q, r);
  const d4 = cross(p, q, s);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return [pointToSegment(p, r, s), pointToSegment(q, r, s), pointToSegment(r, p, q), pointToSegment(s, p, q)].some((d) => d < 1e-9);
}

function linesMeet(a: SiteLine, b: SiteLine): boolean {
  return segments(a).some(([p, q]) => segments(b).some(([r, s]) => segmentsMeet(p, q, r, s)));
}

/** Two lines run on top of each other, so one would hide the other. */
function linesCoincide(a: SiteLine, b: SiteLine): boolean {
  return segments(a).some(([p, q]) =>
    segments(b).some(([r, s]) => {
      if (Math.abs(cross(p, q, r)) > 1e-9 || Math.abs(cross(p, q, s)) > 1e-9) return false;
      const overlap = (k: "x" | "y") => Math.min(Math.max(p[k], q[k]), Math.max(r[k], s[k])) - Math.max(Math.min(p[k], q[k]), Math.min(r[k], s[k]));
      return Math.max(overlap("x"), overlap("y")) > 1e-9;
    }),
  );
}

const POINTS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;

/** Degrees clockwise from north; y grows to the south. */
function bearing(from: GridPoint, to: GridPoint): number {
  return ((Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI + 360) % 360;
}

/**
 * One of eight compass words. Close to the line between two of them both are
 * given ("north (or north-west)"), so neither reading of the map is marked wrong.
 */
export function direction(from: GridPoint, to: GridPoint): string {
  const angle = bearing(from, to);
  const sector = Math.round(angle / 45);
  const off = angle - sector * 45;
  const main = POINTS[sector % 8];
  if (Math.abs(off) < 14) return main;
  return `${main} (or ${POINTS[(sector + (off > 0 ? 1 : 7)) % 8]})`;
}

function nearestPoint(from: GridPoint, b: Box): GridPoint {
  return { x: Math.max(b.x, Math.min(from.x, b.x + b.w)), y: Math.max(b.y, Math.min(from.y, b.y + b.h)) };
}

// ---------------------------------------------------------------------------
// The river: which side of it a place is on
// ---------------------------------------------------------------------------

function onBorder(p: GridPoint, W: number, H: number): boolean {
  return p.x === 0 || p.x === W || p.y === 0 || p.y === H;
}

/** Distance along the border, clockwise from the north-west corner. */
function along(p: GridPoint, W: number, H: number): number {
  if (p.y === 0) return p.x;
  if (p.x === W) return W + p.y;
  if (p.y === H) return W + H + (W - p.x);
  return 2 * W + H + (H - p.y);
}

/** The river and the border clockwise from its end back to its start: one of its two banks. */
function bankPolygon(river: SiteLine, W: number, H: number): GridPoint[] {
  const round = 2 * (W + H);
  const start = along(river.points[0], W, H);
  const end = along(river.points[river.points.length - 1], W, H);
  const span = (start - end + round) % round;
  const corners = [
    { x: 0, y: 0 },
    { x: W, y: 0 },
    { x: W, y: H },
    { x: 0, y: H },
  ]
    .map((p) => ({ p, d: (along(p, W, H) - end + round) % round }))
    .filter(({ d }) => d > 0 && d < span)
    .sort((a, b) => a.d - b.d)
    .map(({ p }) => p);
  return [...river.points, ...corners];
}

function insidePolygon(p: GridPoint, polygon: GridPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export type Banks = { sideOf: (b: Box) => string; share: number };

/** Names the two banks by where they lie: north and south, or west and east. */
export function riverBanks(river: SiteLine, W: number, H: number): Banks {
  const polygon = bankPolygon(river, W, H);
  const sums = [0, 1].map(() => ({ n: 0, x: 0, y: 0 }));
  for (let x = 0.5; x < W; x += 1) {
    for (let y = 0.5; y < H; y += 1) {
      const s = sums[insidePolygon({ x, y }, polygon) ? 1 : 0];
      s.n += 1;
      s.x += x;
      s.y += y;
    }
  }
  const mean = sums.map((s) => ({ x: s.x / Math.max(1, s.n), y: s.y / Math.max(1, s.n) }));
  const first = river.points[0];
  const last = river.points[river.points.length - 1];
  const flat = Math.abs(last.x - first.x) >= Math.abs(last.y - first.y);
  const names = flat
    ? mean[1].y < mean[0].y
      ? ["south", "north"]
      : ["north", "south"]
    : mean[1].x < mean[0].x
      ? ["east", "west"]
      : ["west", "east"];
  return {
    sideOf: (b) => names[insidePolygon(middle(b), polygon) ? 1 : 0],
    share: Math.min(sums[0].n, sums[1].n) / (W * H),
  };
}

// ---------------------------------------------------------------------------
// The facts about each site
// ---------------------------------------------------------------------------

export type Nearest = { labels: string[]; gap: number; where: string };

export type SiteFacts = {
  label: string;
  /** Compass direction from the centre. */
  fromCentre: string;
  bearing: number;
  /** Gap to the centre's edge, and between the middles, in cells. */
  centreGap: number;
  centreMiddle: number;
  /** The bank it is on; null when the map has no river. */
  side: string | null;
  /** Line types that lead from the site to the centre. */
  links: Array<"railway" | "road">;
  nearest: Record<"park" | "housing" | "business", Nearest | null>;
  /** Labels of everything within NEXT_TO. */
  nextTo: string[];
};

/** Do lines of one type, joined where they meet, lead from the site to the centre? */
function connects(spec: MapSitesSpec, type: "railway" | "road", site: SiteArea, centre: SiteArea): boolean {
  const lines = spec.features.filter(isSiteLine).filter((l) => l.type === type);
  const reached = new Set(lines.filter((l) => lineGap(l, site) <= NEXT_TO));
  for (const line of reached) {
    for (const other of lines) if (!reached.has(other) && linesMeet(line, other)) reached.add(other);
  }
  // The same "beside" as for a site: a road along the centre's edge serves it.
  return [...reached].some((l) => lineGap(l, centre) <= NEXT_TO);
}

function nearestOf(spec: MapSitesSpec, site: SiteArea, type: SiteAreaType): Nearest | null {
  const found = spec.features
    .filter(isArea)
    .filter((f) => f.type === type)
    .map((f) => ({ f, gap: areaGap(site, f) }))
    .sort((a, b) => a.gap - b.gap);
  if (found.length === 0) return null;
  const best = found[0].gap;
  // Two that look equally near are both named.
  const near = found.filter((x) => x.gap - best < NEXT_TO);
  const from = middle(site);
  return {
    labels: near.map((x) => x.f.label.trim()),
    gap: best,
    where: near
      .map(({ f, gap: g }) => {
        const way = direction(from, nearestPoint(from, f));
        return g <= NEXT_TO ? `${f.label.trim()}, next to it on the ${way}` : `${f.label.trim()}, to the ${way}`;
      })
      .join(", and "),
  };
}

export function siteFacts(spec: MapSitesSpec): SiteFacts[] {
  const centre = centreOf(spec);
  if (!centre) return [];
  const river = spec.features.filter(isSiteLine).find((f) => f.type === "river");
  const banks = river ? riverBanks(river, spec.width, spec.height) : null;
  return sitesOf(spec).map((site) => ({
    label: site.label.trim(),
    fromCentre: direction(middle(centre), middle(site)),
    bearing: bearing(middle(centre), middle(site)),
    centreGap: areaGap(site, centre),
    centreMiddle: Math.hypot(middle(site).x - middle(centre).x, middle(site).y - middle(centre).y),
    side: banks ? banks.sideOf(site) : null,
    links: (["railway", "road"] as const).filter((type) => connects(spec, type, site, centre)),
    nearest: {
      park: nearestOf(spec, site, "park"),
      housing: nearestOf(spec, site, "housing"),
      business: nearestOf(spec, site, "business"),
    },
    nextTo: spec.features.filter((f) => f.type !== "site" && gap(site, f) <= NEXT_TO).map((f) => f.label.trim()),
  }));
}

/** -1 when a is clearly nearer, 1 when b is, 0 when they look about the same. */
function nearer(a: number, b: number): -1 | 0 | 1 {
  if (b - a >= CLEARLY_NEARER) return -1;
  if (a - b >= CLEARLY_NEARER) return 1;
  return 0;
}

/** To the centre, the gap and the distance between the middles must not disagree. */
function nearerCentre(a: SiteFacts, b: SiteFacts): -1 | 0 | 1 {
  const byGap = nearer(a.centreGap, b.centreGap);
  return byGap !== 0 && Math.sign(a.centreMiddle - b.centreMiddle) === byGap ? byGap : 0;
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** The names of the facts in which two sites differ clearly. */
export function differences(a: SiteFacts, b: SiteFacts): string[] {
  const turn = Math.abs(a.bearing - b.bearing);
  const near = (k: "park" | "housing" | "business") => {
    const [p, q] = [a.nearest[k], b.nearest[k]];
    return p !== null && q !== null && (nearer(p.gap, q.gap) !== 0 || !sameList(p.labels, q.labels));
  };
  return [
    ["direction from the centre", Math.min(turn, 360 - turn) >= 45],
    ["distance from the centre", nearerCentre(a, b) !== 0],
    ["side of the river", a.side !== b.side],
    ["link to the centre", !sameList(a.links, b.links)],
    ["nearest park", near("park")],
    ["nearest housing", near("housing")],
    ["nearest business area", near("business")],
    ["what is next to it", !sameList(a.nextTo, b.nextTo)],
  ]
    .filter(([, differs]) => differs)
    .map(([name]) => name as string);
}

// ---------------------------------------------------------------------------
// The comparisons, in words
// ---------------------------------------------------------------------------

/** "A2 is nearer to X than A1.", for two or three sites, never claiming a close call. */
function ranking(facts: SiteFacts[], to: string, order: (a: SiteFacts, b: SiteFacts) => -1 | 0 | 1): string {
  const pairs = facts.flatMap((a, i) => facts.slice(i + 1).map((b) => ({ a, b, r: order(a, b) })));
  if (pairs.every((p) => p.r === 0)) return `${joinNames(facts.map((f) => f.label))} are about the same distance from ${to}.`;
  if (facts.length > 2 && pairs.every((p) => p.r !== 0)) {
    return `From nearest to furthest from ${to}: ${[...facts].sort(order).map((f) => f.label).join(", ")}.`;
  }
  return pairs
    .map(({ a, b, r }) =>
      r === 0
        ? `${a.label} and ${b.label} are about the same distance from ${to}.`
        : `${r < 0 ? a.label : b.label} is nearer to ${to} than ${r < 0 ? b.label : a.label}.`,
    )
    .join(" ");
}

/** Sites that share a fact are named together, so three alike do not make three clauses. */
function grouped(facts: SiteFacts[], by: (f: SiteFacts) => string, say: (labels: string[], one: SiteFacts, first: boolean) => string): string {
  const groups = new Map<string, SiteFacts[]>();
  for (const f of facts) groups.set(by(f), [...(groups.get(by(f)) ?? []), f]);
  return sentence([...groups.values()].map((g, i) => say(g.map((f) => f.label), g[0], i === 0)).join("; "));
}

const are = (labels: string[]) => `${joinNames(labels)} ${labels.length === 1 ? "is" : "are"}`;

function linkText(labels: string[], links: SiteFacts["links"], centre: string): string {
  if (links.length === 2) return `both a railway and a road connect ${joinNames(labels)} to ${centre}`;
  if (links.length === 1) return `a ${links[0]} connects ${joinNames(labels)} to ${centre}`;
  return `neither a railway nor a road connects ${joinNames(labels, "or")} to ${centre}`;
}

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** Every comparison between the sites, computed from the spec. Gemini never writes these. */
export function compareSites(spec: MapSitesSpec): string[] {
  const facts = siteFacts(spec);
  const centre = centreOf(spec);
  if (!centre || facts.length === 0) return [];
  const name = `the ${centre.label.trim().toLowerCase()}`;
  const river = spec.features.find((f) => f.type === "river");
  const out = [
    grouped(facts, (f) => f.fromCentre, (labels, f) => `${are(labels)} ${f.fromCentre} of ${name}`),
    ranking(facts, name, nearerCentre),
    grouped(facts, (f) => f.links.join(), (labels, f) => linkText(labels, f.links, name)),
  ];
  if (river) {
    const side = riverBanks(river as SiteLine, spec.width, spec.height).sideOf(centre);
    out.push(
      `${grouped(
        facts,
        (f) => String(f.side),
        (labels, f, first) => `${are(labels)} on the ${f.side} side${first ? ` of ${river.label.trim()}` : ""}`,
      )} ${sentence(`${name} is on the ${side} side`)}`,
    );
  }
  for (const [type, noun] of [
    ["park", "park"],
    ["housing", "housing area"],
    ["business", "business area"],
  ] as const) {
    if (facts.some((f) => f.nearest[type] === null)) continue;
    const each = facts.map((f) => `for ${f.label}, ${f.nearest[type]!.where}`).join("; ");
    out.push(`Nearest ${noun}: ${each}. ${ranking(facts, `a ${noun}`, (a, b) => nearer(a.nearest[type]!.gap, b.nearest[type]!.gap))}`);
  }
  out.push(sentence(facts.map((f) => `next to ${f.label}: ${joinNames(f.nextTo) || "nothing"}`).join("; ")));
  return out;
}

function placeText(spec: MapSitesSpec, f: SiteFeature): string {
  const at = (p: GridPoint) => compass(p, spec.width, spec.height);
  if (isArea(f)) return `in ${at(middle(f))}`;
  const [from, to] = [at(f.points[0]), at(f.points[f.points.length - 1])];
  return from === to ? `in ${from}` : `running from ${from} to ${to}`;
}

/** The map as the lists an uploaded single map has: one shape for marking both. */
export function toMapSingle(spec: MapSitesSpec): MapSingleSpec {
  return {
    kind: "map_single",
    title: spec.title.trim(),
    features: spec.features.map((f) => ({
      label: f.label.trim(),
      place: f.type === "site" || f.type === "centre" ? placeText(spec, f) : `${NAME[f.type]}, ${placeText(spec, f)}`,
      site: f.type === "site",
    })),
    comparisons: compareSites(spec),
  };
}

/** "Elm Park: a park", for the list beside the map. */
export function featureNames(spec: MapSitesSpec): string[] {
  return spec.features.filter((f) => f.type !== "site" && f.type !== "centre").map((f) => `${f.label.trim()}: ${NAME[f.type]}`);
}

export function describeSites(spec: MapSitesSpec): string {
  const sites = sitesOf(spec).map((s) => s.label.trim());
  return `A map of a ${spec.setting}: ${spec.title.trim()}. It has ${spec.features.length - sites.length} labelled features and ${sites.length} proposed sites, ${joinNames(sites)}. Each one's place is listed under "Show where everything is".`;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function cells(f: Box): string {
  return `x ${f.x}-${f.x + f.w}, y ${f.y}-${f.y + f.h}`;
}

/** Problems with single features: type, label, position on the grid. */
function featureErrors(spec: MapSitesSpec): string[] {
  const { width: W, height: H } = spec;
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const f of spec.features) {
    const label = f.label.trim();
    if (!SITE_FEATURE_TYPES.includes(f.type)) {
      errors.push(`"${label}" has type "${f.type}"; use one of ${SITE_FEATURE_TYPES.join(", ")}.`);
      continue;
    }
    if (!label) errors.push(`A ${f.type} has no label.`);
    else if (label.length > MAP_LABEL_MAX || label.split(/\s+/).length > 4) {
      errors.push(`Label "${label}" is too long; use at most 4 words and ${MAP_LABEL_MAX} characters.`);
    }
    if (seen.has(key(label))) errors.push(`Label "${label}" is used twice; labels must be unique.`);
    seen.add(key(label));
    if (isSiteLine(f)) {
      const [min, max] = MAP_LINE_POINTS;
      if (f.points.length < min || f.points.length > max) {
        errors.push(`${f.type} "${label}" has ${f.points.length} points; it needs ${min} to ${max}.`);
      }
      f.points.forEach((p, i) => {
        if (!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.x > W || p.y < 0 || p.y > H) {
          errors.push(`${f.type} "${label}" point (${p.x}, ${p.y}) is outside the grid; x must be 0 to ${W} and y 0 to ${H}, in whole numbers.`);
        }
        if (i > 0 && p.x === f.points[i - 1].x && p.y === f.points[i - 1].y) errors.push(`${f.type} "${label}" repeats the point (${p.x}, ${p.y}).`);
      });
    } else if (![f.x, f.y, f.w, f.h].every(Number.isInteger) || f.w < 1 || f.h < 1 || f.x < 0 || f.y < 0 || f.x + f.w > W || f.y + f.h > H) {
      errors.push(
        `${f.type} "${label}" at x ${f.x}, y ${f.y}, w ${f.w}, h ${f.h} is outside the grid; it must fit inside x 0 to ${W} and y 0 to ${H}, in whole cells, at least 1 by 1.`,
      );
    }
  }
  return errors;
}

/** Problems between features: overlaps, lines through areas, the river, bridges. */
function layoutErrors(spec: MapSitesSpec): string[] {
  const errors: string[] = [];
  const areas = spec.features.filter(isArea);
  const solid = areas.filter((f) => f.type !== "bridge");
  const lines = spec.features.filter(isSiteLine);

  solid.forEach((a, i) =>
    solid.slice(i + 1).forEach((b) => {
      if (overlapArea(a, b) > 0) errors.push(`${a.type} "${a.label}" (${cells(a)}) overlaps ${b.type} "${b.label}" (${cells(b)}); areas must not overlap.`);
    }),
  );
  for (const line of lines) {
    for (const a of solid) {
      // Roads and railways cross towns: only a site, a building or a lake stops them. A river
      // goes round everything. Shrinking the box lets a line run along an edge.
      if (line.type !== "river" && !["site", "building", "lake"].includes(a.type)) continue;
      const inner = shrink(a, 0.4);
      const hit = segments(line).find(([p, q]) => segmentHitsBox(p, q, inner));
      if (hit) {
        const [p, q] = hit;
        errors.push(
          `${line.type} "${line.label}" runs through ${a.type} "${a.label}" (${cells(a)}) between (${p.x}, ${p.y}) and (${q.x}, ${q.y}); move the ${a.type} wholly to one side of that run, or move the run.`,
        );
      }
    }
  }
  lines.forEach((a, i) =>
    lines.slice(i + 1).forEach((b) => {
      if (linesCoincide(a, b)) errors.push(`${a.type} "${a.label}" and ${b.type} "${b.label}" run on top of each other; move one at least 1 cell away.`);
    }),
  );

  const rivers = lines.filter((l) => l.type === "river");
  if (rivers.length > 1) errors.push(`The map has ${rivers.length} rivers; use at most 1.`);
  for (const river of rivers) {
    const ends = [river.points[0], river.points[river.points.length - 1]];
    if (!ends.every((p) => onBorder(p, spec.width, spec.height))) {
      errors.push(`river "${river.label}" must start and end on the edge of the map (x 0 or ${spec.width}, or y 0 or ${spec.height}).`);
    } else if (riverBanks(river, spec.width, spec.height).share < 0.1) {
      errors.push(`river "${river.label}" leaves almost nothing on one side; run it across the map.`);
    }
  }
  for (const bridge of areas.filter((f) => f.type === "bridge")) {
    if (!rivers.some((r) => lineGap(r, bridge) === 0)) errors.push(`bridge "${bridge.label}" (${cells(bridge)}) does not cross the river; place it over the river.`);
    for (const a of solid) {
      if (overlapArea(bridge, a) > 0) errors.push(`bridge "${bridge.label}" overlaps ${a.type} "${a.label}" (${cells(a)}).`);
    }
  }
  return errors;
}

/**
 * The free place nearest to a site that a road or railway does reach, for the
 * repair message: the model finds one far more often when it is shown one.
 */
function reachableSpot(spec: MapSitesSpec, site: SiteArea): Box | null {
  const others = spec.features.filter((f): f is SiteArea => isArea(f) && f !== site);
  const lines = spec.features.filter(isSiteLine);
  let best: { box: Box; d: number } | null = null;
  for (let x = 0; x + site.w <= spec.width; x += 1) {
    for (let y = 0; y + site.h <= spec.height; y += 1) {
      const box = { x, y, w: site.w, h: site.h };
      const d = Math.hypot(x - site.x, y - site.y);
      if (best && d >= best.d) continue;
      if (others.some((o) => overlapArea(o, box) > 0)) continue;
      if (lines.some((l) => segments(l).some(([p, q]) => segmentHitsBox(p, q, shrink(box, 0.4))))) continue;
      if (lines.some((l) => l.type !== "river" && lineGap(l, box) <= NEXT_TO)) best = { box, d };
    }
  }
  return best?.box ?? null;
}

/** Every problem with a map of proposed sites, as sentences Gemini can repair from. Empty when valid. */
export function validateSites(spec: MapSitesSpec): string[] {
  const errors: string[] = [];
  if (spec.title.trim().length < 5 || spec.title.length > 140) errors.push("The map title must be 5 to 140 characters.");
  if (spec.width !== GRID_W || spec.height !== GRID_H) errors.push(`The grid must be ${GRID_W} by ${GRID_H}.`);
  if (!SITE_USES.includes(spec.use)) errors.push(`use must be one of ${SITE_USES.join(", ")}.`);
  if (!SITE_SETTINGS.includes(spec.setting)) errors.push(`setting must be one of ${SITE_SETTINGS.join(", ")}.`);
  const [fMin, fMax] = SITE_FEATURES;
  if (spec.features.length < fMin || spec.features.length > fMax) {
    errors.push(`The map has ${spec.features.length} features; it needs ${fMin} to ${fMax}, sites included.`);
  }
  errors.push(...featureErrors(spec));
  if (errors.length > 0) return errors;

  const count = (type: SiteFeatureType) => spec.features.filter((f) => f.type === type).length;
  if (count("centre") !== 1) errors.push(`The map has ${count("centre")} centres; it needs exactly 1.`);
  for (const type of ["park", "housing", "business"] as const) {
    if (count(type) === 0) errors.push(`The map has no ${type} area; add at least 1.`);
  }
  const sites = sitesOf(spec);
  const [sMin, sMax] = SITE_COUNT;
  if (sites.length < sMin || sites.length > sMax) errors.push(`The map has ${sites.length} proposed sites; it needs ${sMin} or ${sMax}.`);
  else if (sites.some((s, i) => s.label.trim() !== `A${i + 1}`)) errors.push(`Label the sites ${joinNames(sites.map((_, i) => `A${i + 1}`))}.`);
  for (const s of sites) {
    if (s.w > SITE_MAX_SIZE || s.h > SITE_MAX_SIZE) errors.push(`Site "${s.label}" is ${s.w} by ${s.h} cells; use at most ${SITE_MAX_SIZE} by ${SITE_MAX_SIZE}.`);
  }
  errors.push(...layoutErrors(spec));
  const ways = spec.features.filter(isSiteLine).filter((l) => l.type !== "river");
  for (const s of sites) {
    if (!ways.some((l) => lineGap(l, s) <= NEXT_TO)) {
      const spot = reachableSpot(spec, s);
      errors.push(
        `Site "${s.label}" (${cells(s)}) cannot be reached: a road or railway must run along one of its edges, at most 1 cell away.` +
          (spot ? ` Moving it to x ${spot.x}, y ${spot.y} would do.` : ""),
      );
    }
  }
  if (errors.length > 0) return errors;

  const facts = siteFacts(spec);
  facts.forEach((a, i) =>
    facts.slice(i + 1).forEach((b) => {
      const found = differences(a, b);
      if (found.length < MIN_DIFFERENCES) {
        errors.push(
          `Sites ${a.label} and ${b.label} are too alike: they differ only in ${found.join(" and ") || "nothing"}. Move one so that at least ${MIN_DIFFERENCES} of these differ clearly: direction or distance from the centre, side of the river, railway or road to the centre, nearest park, housing or business area.`,
        );
      }
    }),
  );
  return errors;
}

// ---------------------------------------------------------------------------
// Layout: drawing units are CELL per grid cell, as in map.ts
// ---------------------------------------------------------------------------

export type SiteShapePart = MapShapePart | "centre" | "housing" | "business" | "site" | "railway" | "road-dashed";
export type SiteShape = MapShape<SiteShapePart>;
export type SitesLayout = { width: number; height: number; shapes: SiteShape[]; labels: Array<MapLabel & { site: boolean }>; compass: PxRect };

/** Drawing order: ground first, then lines, then the sites on top. */
const ORDER: readonly SiteFeatureType[] = [
  "farmland",
  "beach",
  "park",
  "trees",
  "lake",
  "housing",
  "business",
  "building",
  "river",
  "bridge",
  "centre",
  "road",
  "railway",
  "site",
];

function siteShapes(f: SiteFeature): SiteShape[] {
  if (isSiteLine(f)) {
    if (f.type === "river") return shapesFor({ ...f, type: "river" });
    // As in an exam key: a railway is a solid line, a road is dashed.
    return [{ shape: "path", part: f.type === "railway" ? "railway" : "road-dashed", points: f.points.map(px), width: f.type === "railway" ? 5 : 4 }];
  }
  if (f.type === "centre" || f.type === "housing" || f.type === "business" || f.type === "site") {
    const inset = f.type === "site" ? 2 : 0;
    return [
      { shape: "rect", part: f.type, x: f.x * CELL + inset, y: f.y * CELL + inset, w: f.w * CELL - inset * 2, h: f.h * CELL - inset * 2, r: 2 },
    ];
  }
  return shapesFor(f as MapFeature);
}

/** Clear space a label keeps from a line: the river is wide, a road is not. */
const LINE_ROOM: Readonly<Record<SiteLineType, number>> = { river: CELL * 0.45, road: 4, railway: 4 };

/** Where a label could go, best first, as box centres: in or next to an area, or beside a line. */
function labelSpots(f: SiteFeature, size: { w: number; h: number }): GridPoint[] {
  if (!isSiteLine(f)) {
    const [inside, ...outside] = candidates({ ...f, type: "building" }, size);
    // Higher or lower inside the area, for one with a road through its middle.
    const shift = (f.h * CELL) / 2 - size.h / 2 - 3;
    return shift > size.h / 2 ? [inside, { x: inside.x, y: inside.y - shift }, { x: inside.x, y: inside.y + shift }, ...outside] : [inside, ...outside];
  }
  const out: GridPoint[] = [];
  for (const [p, q] of segments(f).map(([a, b]) => [px(a), px(b)])) {
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const normal = { x: -(q.y - p.y) / length, y: (q.x - p.x) / length };
    // Far enough that the whole box clears the line, whichever way the line runs.
    const off = (Math.abs(normal.x) * size.w + Math.abs(normal.y) * size.h) / 2 + LINE_ROOM[f.type] + 2;
    for (const t of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const at = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      for (const side of [1, -1]) out.push({ x: at.x + side * normal.x * off, y: at.y + side * normal.y * off });
    }
  }
  return out;
}

/**
 * Shapes in drawing order, then labels: sites first, then small features.
 * Each takes its first spot clear of the labels before it, the sites, every
 * road, railway and river, and other areas; failing that, it gives those up
 * from the last to the first.
 */
export function sitesLayout(spec: MapSitesSpec): SitesLayout {
  const W = spec.width * CELL;
  const H = spec.height * CELL;
  const shapes = [...spec.features].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)).flatMap(siteShapes);
  const compassBox: PxRect = { x: W - 30, y: 4, w: 26, h: 40 };
  const size = (f: SiteFeature) => (f.type === "site" ? -1 : isSiteLine(f) ? Infinity : f.w * f.h);
  const areas = spec.features.filter(isArea).map((f) => ({ f, box: { x: f.x * CELL, y: f.y * CELL, w: f.w * CELL, h: f.h * CELL } }));
  const lines = spec.features.filter(isSiteLine);

  const placed: PxRect[] = [compassBox];
  const labels: SitesLayout["labels"] = [];
  for (const f of [...spec.features].sort((a, b) => size(a) - size(b))) {
    const text = f.label.trim();
    const s = labelSize(text);
    const boxes = labelSpots(f, s).map((c) => clampBox({ x: c.x - s.w / 2, y: c.y - s.h / 2, w: s.w, h: s.h }, W, H));
    const clear: Array<(b: PxRect) => boolean> = [
      (b) => placed.every((p) => !boxesOverlap(b, p)),
      (b) => areas.every((a) => a.f === f || a.f.type !== "site" || !boxesOverlap(b, a.box)),
      (b) => lines.every((l) => segments(l).every(([p, q]) => !segmentHitsBox(px(p), px(q), shrink(b, -LINE_ROOM[l.type])))),
      (b) => areas.every((a) => a.f === f || !boxesOverlap(b, a.box)),
    ];
    let box: PxRect | undefined;
    for (let rules = clear.length; rules > 0 && !box; rules -= 1) box = boxes.find((b) => clear.slice(0, rules).every((ok) => ok(b)));
    const at = box ?? boxes[0];
    placed.push(at);
    labels.push({ text, x: at.x + at.w / 2, y: at.y + at.h / 2 + LABEL_FONT * 0.35, box: at, site: f.type === "site" });
  }
  return { width: W, height: H, shapes, labels, compass: compassBox };
}

export function sitesLegend(spec: MapSitesSpec): SiteFeatureType[] {
  const present = new Set(spec.features.map((f) => f.type));
  return SITE_FEATURE_TYPES.filter((t) => present.has(t));
}
