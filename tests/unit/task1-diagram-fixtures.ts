/** Hand-made process and map specs for the Phase 3 tests. Invented, like every prompt in the app. */
import type { MapSpec } from "../../lib/task1/map";
import type { MapListSpec } from "../../lib/task1/map-list";
import type { MapSingleSpec } from "../../lib/task1/map-single";
import type { MapSitesSpec } from "../../lib/task1/map-sites";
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

/**
 * One uploaded map with two proposed sites, as confirmed. Text only: it is the
 * list of features, never the picture. "Housing state" is misspelt on purpose,
 * because names are kept exactly as printed, and it stands in two places.
 */
export const MAP_SINGLE: MapSingleSpec = {
  kind: "map_single",
  title: "City with two proposed school locations",
  features: [
    { label: "City centre", place: "in the middle of the map", site: false },
    { label: "Park", place: "north-west, north of the river", site: false },
    { label: "Housing state", place: "north, beside A1", site: false },
    { label: "Housing state", place: "south-east, beside A2", site: false },
    { label: "Business district", place: "east of the city centre", site: false },
    { label: "Railway", place: "from the north to the city centre", site: false },
    { label: "Road", place: "from the south-east to the city centre", site: false },
    { label: "River", place: "running from west to east, south of the park", site: false },
    { label: "A1", place: "north, beside the railway", site: true },
    { label: "A2", place: "south-east, beside the road", site: true },
  ],
  comparisons: [
    "A1 is north of the city centre and A2 is south-east of it.",
    "A2 is closer to the city centre than A1.",
    "The railway connects A1 to the city centre, while a road connects A2.",
    "A1 is north of the river and A2 is south of it.",
    "A1 is near the park, but A2 is far from any park.",
    "Both A1 and A2 are next to a housing state.",
    "A2 is nearer to the business district than A1.",
  ],
};

/**
 * A generated map of two proposed sites, laid out by hand so its facts are
 * known without the code: A1 is north of the river, one cell from the railway
 * and from Elm Park; A2 is south of it, one cell from Mill Road and from the
 * South Estate, and two cells further from the centre than A1.
 */
export const MAP_SITES: MapSitesSpec = {
  kind: "map_sites",
  title: "Ferndale",
  use: "school",
  setting: "town",
  width: 20,
  height: 14,
  features: [
    { type: "river", label: "River Ash", points: [{ x: 0, y: 4 }, { x: 7, y: 5 }, { x: 14, y: 3 }, { x: 20, y: 4 }] },
    { type: "centre", label: "Town centre", x: 8, y: 6, w: 4, h: 3 },
    { type: "railway", label: "Valley Line", points: [{ x: 10, y: 0 }, { x: 10, y: 6 }] },
    { type: "road", label: "Mill Road", points: [{ x: 12, y: 8 }, { x: 20, y: 8 }] },
    { type: "site", label: "A1", x: 11, y: 0, w: 2, h: 2 },
    { type: "site", label: "A2", x: 18, y: 9, w: 2, h: 2 },
    { type: "park", label: "Elm Park", x: 14, y: 0, w: 4, h: 3 },
    { type: "housing", label: "North Estate", x: 3, y: 0, w: 4, h: 3 },
    { type: "housing", label: "South Estate", x: 14, y: 10, w: 3, h: 3 },
    { type: "business", label: "Market Quarter", x: 2, y: 7, w: 4, h: 3 },
  ],
};

/** An uploaded pair of maps, as confirmed: an invented village with ten changes and features no grid type covers. */
export const MAP_LIST: MapListSpec = {
  kind: "map_list",
  title: "Harlow Bay, 1990 and 2025",
  before: {
    label: "1990",
    features: [
      { label: "Farmland", place: "north-west" },
      { label: "Woodland", place: "west, below the Farmland" },
      { label: "Main Road", place: "centre, running north to south" },
      { label: "Coast Road", place: "south, running east from Main Road" },
      { label: "School", place: "north, east of Main Road" },
      { label: "Cottages", place: "north-east" },
      { label: "Fish Market", place: "east of Main Road" },
      { label: "Beach", place: "along the south" },
      { label: "Pier", place: "south-east, from the Beach into the Sea" },
      { label: "Sea", place: "" },
    ],
  },
  after: {
    label: "2025",
    features: [
      { label: "Golf Course", place: "north-west" },
      { label: "Apartments", place: "west" },
      { label: "Car Park", place: "between the Apartments and Main Road" },
      { label: "Main Road", place: "centre, running north to south" },
      { label: "Coast Road", place: "south, running across the whole village" },
      { label: "School", place: "north, east of Main Road" },
      { label: "Cottages", place: "north-east" },
      { label: "Restaurants", place: "east of Main Road" },
      { label: "Hotel", place: "east, beside the Restaurants" },
      { label: "Footpath", place: "south-west, from Coast Road to the Beach" },
      { label: "Beach", place: "along the south" },
      { label: "Marina", place: "south-east" },
      { label: "Sea", place: "" },
    ],
  },
  changes: [
    "The Farmland was replaced by a Golf Course.",
    "The Woodland was replaced by Apartments.",
    "A Car Park was added west of Main Road.",
    "The Fish Market was replaced by Restaurants.",
    "A Hotel was added in the east.",
    "A Footpath was added from Coast Road to the Beach.",
    "The Pier was replaced by a Marina.",
    "The School was enlarged.",
    "The area of Cottages was reduced.",
    "Coast Road was extended to the west.",
  ],
};
