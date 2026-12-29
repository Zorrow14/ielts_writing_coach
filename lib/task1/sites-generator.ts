/**
 * Generates a map of proposed sites (map-sites.ts) with Gemini and the shared
 * repair loop (repair.ts). Gemini writes only the spec: code picks what is
 * proposed when the learner gives no topic, names the centre, words the
 * question, and computes every comparison between the sites.
 *
 * `generate` is injectable so tests run without the network.
 */
import * as z from "zod";
import { ORIGINAL, type GeneratedDiagram } from "./diagrams";
import { GRID_H, GRID_W } from "./map";
import {
  NEXT_TO,
  SITE_AREA_TYPES,
  SITE_FEATURE_TYPES,
  SITE_LINE_TYPES,
  SITE_MAX_SIZE,
  SITE_SETTINGS,
  SITE_USES,
  sitesDescription,
  validateSites,
  type MapSitesSpec,
  type SiteAreaType,
  type SiteFeature,
  type SiteLineType,
} from "./map-sites";
import { checkText, generateWithRepairs, type RepairDeps } from "./repair";

export const SITES_SYSTEM = [
  ...ORIGINAL,
  `You draw one map of an invented place, with two or three proposed sites for a new building, on a grid of ${GRID_W} columns by ${GRID_H} rows.`,
  `Coordinates: x runs from 0 (west) to ${GRID_W} (east); y runs from 0 (north, the top) to ${GRID_H} (south, the bottom).`,
  `Feature types: ${SITE_FEATURE_TYPES.join(", ")}. Use no others.`,
  `- Areas (${SITE_AREA_TYPES.join(", ")}): x and y are the top-left cell, w and h the size in whole cells; x + w <= ${GRID_W} and y + h <= ${GRID_H}. Set points to [].`,
  `- Lines (${SITE_LINE_TYPES.join(", ")}): points are 2 to 6 grid corners in whole numbers, x 0 to ${GRID_W}, y 0 to ${GRID_H}; prefer straight horizontal or vertical runs. Set x, y, w and h to 0.`,
  "- 9 to 12 features in all: exactly 1 centre (about 4 by 3), 1 or 2 parks, 1 or 2 housing areas, 1 business area, the sites, 1 railway, 1 or 2 roads, and the river if there is one. Add at most 1 other.",
  `- Sites have type site and are 2 by 2 cells, at most ${SITE_MAX_SIZE} by ${SITE_MAX_SIZE}. Label them A1, A2 (and A3).`,
  `- A road or railway runs along an edge of every site, at most ${NEXT_TO} cell away, never through it.`,
  "- A road or railway that serves the centre must end on the centre's edge or pass through it. The other lines need not reach it.",
  "- Plan in this order, and list the features in this order: the river, the centre, the railway, the roads, the sites, then the parks, housing and business areas, then anything else. Place each one clear of everything before it.",
  "- Check every site against every road and railway. A horizontal run at y = Y clears a site only when y + h <= Y or y >= Y; a vertical run at x = X clears it only when x + w <= X or x >= X.",
  "- Areas never overlap, except that a bridge lies over the river. Leave at least one empty cell between areas, so labels fit.",
  "- No area lies on the river. No road or railway passes through a site, a building or a lake; crossing anything else is fine.",
  "- Two lines may cross, but never run along the same cells.",
  "- Use the river you are given, with exactly its points, and keep every area out of its band of cells.",
  "- Make the sites clearly different: put them in different directions from the centre and at different distances, for example one across the river by the railway and close to a park, another by a road near housing or business.",
  "- Every feature has a short label of 1 to 3 words (e.g. 'Elm Park', 'North Estate', 'Station Road'), unique on the map.",
  "- The title names the invented place only, e.g. 'Ferndale'. Do not mention or compare the sites anywhere in words.",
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

const sitesOutput = z.object({
  topic: z.string(),
  use: z.enum(SITE_USES),
  setting: z.enum(SITE_SETTINGS),
  title: z.string(),
  features: z.array(rawFeature),
});

const sitesJsonSchema = {
  type: "object",
  properties: {
    topic: { type: "string", description: "Two to five words naming the place and the proposal, e.g. 'School sites in Ferndale'." },
    use: { type: "string", enum: [...SITE_USES], description: "What is proposed." },
    setting: { type: "string", enum: [...SITE_SETTINGS] },
    title: { type: "string", description: "The invented place's name, at least 5 characters." },
    features: {
      type: "array",
      minItems: 8,
      maxItems: 15,
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: [...SITE_FEATURE_TYPES] },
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
      },
    },
  },
  required: ["topic", "use", "setting", "title", "features"],
} as const;

export function sitesPrompt(options: { topic: string | null; use: string; setting: string; sites: number; river: string; avoidTopics: string[] }): string {
  return [
    `Create one map with ${options.sites} proposed sites for an IELTS Academic Task 1 question.`,
    options.topic
      ? `Topic requested by the learner: ${options.topic}. Choose the closest use and setting.`
      : `Propose a new ${options.use} in a ${options.setting}.`,
    options.river,
    ...(options.avoidTopics.length > 0 ? [`Do not reuse these recent topics: ${options.avoidTopics.join("; ")}.`] : []),
  ].join("\n");
}

/**
 * The river, picked by code: maps vary, and the model gets a course and a
 * band to keep clear instead of having to plan both. It wavers by up to two
 * cells, so it does not look ruled. One map in six has none.
 */
export function riverCourse(random: () => number): string {
  const roll = Math.floor(random() * 6);
  if (roll === 5) return "There is no river on this map.";
  const across = roll % 2 === 0; // west to east, or north to south
  const length = across ? GRID_W : GRID_H;
  // Off the middle, so the centre has room on the larger side.
  const near = random() < 0.5;
  const start = across ? (near ? 3 : 9) : near ? 4 : 14;
  const waver = () => start + Math.floor(random() * 3);
  const stops = [0, Math.round(length * 0.35), Math.round(length * 0.7), length].map((at) => [at, waver()]);
  const points = stops.map(([at, off]) => (across ? `(${at}, ${off})` : `(${off}, ${at})`)).join(", ");
  const [axis, size, end] = across ? ["y", "h", GRID_H] : ["x", "w", GRID_W];
  return [
    `The river has exactly these points: ${points}.`,
    `Its band is ${axis} ${start} to ${start + 2}: every area must have ${axis} + ${size} <= ${start} or ${axis} >= ${start + 2}, up to ${end}.`,
    `Put the centre on the ${near === true ? (across ? "southern" : "eastern") : across ? "northern" : "western"} side, and at least one site on the other side.`,
  ].join(" ");
}

function toFeature(raw: z.infer<typeof rawFeature>, setting: string): SiteFeature {
  const type = raw.type.trim().toLowerCase();
  if ((SITE_LINE_TYPES as readonly string[]).includes(type)) {
    return { type: type as SiteLineType, label: raw.label.trim(), points: raw.points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) };
  }
  // The centre's name is fixed, so the facts read "the town centre" whatever the model called it.
  const label = type === "centre" ? `${setting.charAt(0).toUpperCase()}${setting.slice(1)} centre` : raw.label.trim();
  return { type: type as SiteAreaType, label, x: Math.round(raw.x), y: Math.round(raw.y), w: Math.round(raw.w), h: Math.round(raw.h) };
}

function toSites(raw: z.infer<typeof sitesOutput>): MapSitesSpec {
  // The labels go into the question, so code numbers the sites in the order given.
  let site = 0;
  return {
    kind: "map_sites",
    title: raw.title.trim(),
    use: raw.use,
    setting: raw.setting,
    width: GRID_W,
    height: GRID_H,
    features: raw.features.map((f) => {
      const feature = toFeature(f, raw.setting);
      return feature.type === "site" ? { ...feature, label: `A${(site += 1)}` } : feature;
    }),
  };
}

export async function generateSites(
  options: { topic: string | null; avoidTopics: string[] },
  deps: RepairDeps = {},
): Promise<GeneratedDiagram<MapSitesSpec>> {
  const random = deps.random ?? Math.random;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const { value, model, repairs } = await generateWithRepairs(
    {
      system: SITES_SYSTEM,
      // Two sites most of the time, three now and then.
      prompt: sitesPrompt({ ...options, use: pick(SITE_USES), setting: pick(SITE_SETTINGS), sites: random() < 0.75 ? 2 : 3, river: riverCourse(random) }),
      jsonSchema: sitesJsonSchema,
      validator: sitesOutput,
      // Flash-Lite hardly thinks by default, and then runs lines through areas it has just placed.
      thinking: "low",
      build: (reply) => {
        const data = reply as z.infer<typeof sitesOutput>;
        const spec = toSites(data);
        const description = sitesDescription(spec);
        return {
          value: { topic: data.topic.trim(), description, specs: [spec] as [MapSitesSpec] },
          problems: [...checkText(data.topic, description), ...validateSites(spec)],
        };
      },
    },
    { ...deps, random },
  );
  return { ...value, model, repairs };
}
