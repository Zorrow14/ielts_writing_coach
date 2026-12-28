/** Hand-made process and map specs for the Phase 3 tests. Invented, like every prompt in the app. */
import type { MapSpec } from "../../lib/task1/map";
import type { ProcessSpec } from "../../lib/task1/process";

export const PROCESS_LINEAR: ProcessSpec = {
  kind: "process",
  title: "How recycled paper becomes egg boxes",
  layout: "linear",
  stages: [
    { label: "Paper is collected", detail: "from homes and offices" },
    { label: "Sorting by grade", detail: "" },
    { label: "Pulping with water", detail: "for about 20 minutes" },
    { label: "Ink is removed", detail: "" },
    { label: "Pulp is moulded", detail: "into egg box shapes" },
    { label: "Drying in ovens", detail: "at 200°C" },
    { label: "Packing and delivery", detail: "" },
  ],
};

/**
 * An uploaded process copied from a paper whose stage labels are whole
 * sentences: every label has 8 to 12 words, some notes are long, and one
 * label holds a word wider than a box line. Invented, like the others.
 */
export const PROCESS_UPLOAD_LONG: ProcessSpec = {
  kind: "process",
  title: "How instant coffee is produced from fresh coffee cherries",
  layout: "linear",
  stages: [
    { label: "Ripe coffee cherries are picked by hand from the bushes", detail: "between October and December each year" },
    { label: "The cherries are washed and the outer fruit is removed", detail: "" },
    {
      label: "Beans are spread out on large racks and dried in the sun",
      detail: "for about two weeks, turned over by workers every few hours so that they dry evenly",
    },
    { label: "Dried beans are roasted at high temperatures in large ovens", detail: "at around 230°C" },
    { label: "Roasted beans are cooled and then ground into a fine powder", detail: "" },
    { label: "The ground coffee is mixed with hot water and then filtered", detail: "to make a strong liquid" },
    { label: "The liquid is frozen and then broken into small granules", detail: "" },
    { label: "Granules are freeze-dried, packed into airtight jars and sent to supermarkets", detail: "" },
  ],
};

export const PROCESS_CYCLE: ProcessSpec = {
  kind: "process",
  title: "The life cycle of the marsh beetle",
  layout: "cycle",
  stages: [
    { label: "Eggs laid in mud", detail: "in early spring" },
    { label: "Larvae hatch", detail: "after ten days" },
    { label: "Larvae feed underwater", detail: "" },
    { label: "Pupa forms", detail: "on a reed stem" },
    { label: "Adult beetle emerges", detail: "and mates" },
  ],
};

/**
 * Westbrook, 1995 and 2025. Four changes:
 *   Old Mill -> Riverside Flats (replaced, same spot)
 *   Farm Fields -> Sports Centre (replaced, same spot)
 *   Green Park enlarged
 *   Library added
 * Unchanged: Main Road, River Ash, Ash Bridge, Town Hall, Willow Lake.
 */
export const MAP: MapSpec = {
  kind: "map",
  title: "Westbrook village, 1995 and 2025",
  width: 20,
  height: 14,
  before: {
    label: "1995",
    features: [
      { type: "road", label: "Main Road", points: [{ x: 0, y: 7 }, { x: 20, y: 7 }] },
      { type: "river", label: "River Ash", points: [{ x: 12, y: 0 }, { x: 12, y: 14 }] },
      { type: "bridge", label: "Ash Bridge", x: 11, y: 6, w: 2, h: 2 },
      { type: "building", label: "Town Hall", x: 3, y: 3, w: 3, h: 2 },
      { type: "building", label: "Old Mill", x: 14, y: 9, w: 3, h: 2 },
      { type: "farmland", label: "Farm Fields", x: 1, y: 9, w: 6, h: 4 },
      { type: "lake", label: "Willow Lake", x: 15, y: 1, w: 4, h: 3 },
      { type: "park", label: "Green Park", x: 7, y: 1, w: 3, h: 4 },
    ],
  },
  after: {
    label: "2025",
    features: [
      { type: "road", label: "Main Road", points: [{ x: 0, y: 7 }, { x: 20, y: 7 }] },
      { type: "river", label: "River Ash", points: [{ x: 12, y: 0 }, { x: 12, y: 14 }] },
      { type: "bridge", label: "Ash Bridge", x: 11, y: 6, w: 2, h: 2 },
      { type: "building", label: "Town Hall", x: 3, y: 3, w: 3, h: 2 },
      { type: "building", label: "Riverside Flats", x: 14, y: 9, w: 4, h: 3 },
      { type: "building", label: "Sports Centre", x: 2, y: 10, w: 3, h: 2 },
      { type: "building", label: "Library", x: 7, y: 9, w: 2, h: 2 },
      { type: "lake", label: "Willow Lake", x: 15, y: 1, w: 4, h: 3 },
      { type: "park", label: "Green Park", x: 7, y: 1, w: 4, h: 5 },
    ],
  },
};

/** A copy to break in one place per test. */
export function cloneMap(): MapSpec {
  return JSON.parse(JSON.stringify(MAP)) as MapSpec;
}
