/**
 * One entry point for every Task 1 visual: charts (generator.ts), process
 * diagrams and maps (diagrams.ts), maps of proposed sites
 * (sites-generator.ts). The route calls this; the answer key is
 * computed from the result by code (visual.ts).
 */
import { generateMap, generateProcess } from "./diagrams";
import { generateCharts } from "./generator";
import type { RepairDeps } from "./repair";
import { generateSites } from "./sites-generator";
import { isChartSubtype, type Task1RequestType, type VisualSpec } from "./visual";

export type GeneratedVisual = {
  topic: string;
  description: string;
  specs: VisualSpec[];
  model: string;
  repairs: number;
};

export async function generateTask1(
  options: { subtype: Task1RequestType; topic: string | null; avoidTopics: string[] },
  deps: RepairDeps = {},
): Promise<GeneratedVisual> {
  const { subtype, ...rest } = options;
  if (subtype === "process") return generateProcess(rest, deps);
  if (subtype === "map") return generateMap(rest, deps);
  if (subtype === "map-sites") return generateSites(rest, deps);
  if (isChartSubtype(subtype)) return generateCharts({ subtype, ...rest }, deps);
  throw new Error(`Unknown Task 1 subtype: ${String(subtype)}`);
}
