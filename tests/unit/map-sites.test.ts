/**
 * A generated map of proposed sites (lib/task1/map-sites.ts): validation, the
 * comparisons computed by code (checked against facts worked out by hand for
 * the MAP_SITES fixture), the drawing's bounds and overlaps, the generator
 * with a scripted Gemini, and the computed facts as ground truth.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evidencePrompt, markTask1 } from "../../lib/marking/task1";
import { generateMap } from "../../lib/task1/diagrams";
import { generateTask1 } from "../../lib/task1/generate";
import { boxesOverlap } from "../../lib/task1/map";
import {
  areaGap,
  compareSites,
  differences,
  direction,
  lineGap,
  riverBanks,
  siteFacts,
  sitesDescription,
  sitesLayout,
  sitesLegend,
  toMapSingle,
  validateSites,
  type MapSitesSpec,
  type SiteArea,
  type SiteFeature,
  type SiteLine,
} from "../../lib/task1/map-sites";
import { MAP_SINGLE_GUIDANCE } from "../../lib/task1/map-single";
import { MAX_REPAIRS, VisualRejectedError } from "../../lib/task1/repair";
import { riverCourse } from "../../lib/task1/sites-generator";
import {
  groundTruthText,
  randomRequestType,
  storedSubtype,
  task1KeyFeatures,
  TASK1_VISUAL_SUBTYPES,
  validateTask1,
  visualGuidance,
  visualName,
} from "../../lib/task1/visual";
import { MAP, MAP_SITES } from "./task1-diagram-fixtures";

/** The fixture with some features changed, removed (null) or added. */
function change(patch: Record<string, Partial<SiteArea> | Partial<SiteLine> | null>, added: SiteFeature[] = []): MapSitesSpec {
  const features = MAP_SITES.features.flatMap((f) => (f.label in patch ? (patch[f.label] === null ? [] : [{ ...f, ...patch[f.label] } as SiteFeature]) : [f]));
  return { ...MAP_SITES, features: [...features, ...added] };
}
const errors = (spec: MapSitesSpec) => validateSites(spec).join(" ");
const site = (label: string, x: number, y: number): SiteArea => ({ type: "site", label, x, y, w: 2, h: 2 });

describe("validateSites", () => {
  it("accepts the fixture, as a map prompt", () => {
    assert.deepEqual(validateSites(MAP_SITES), []);
    assert.deepEqual(validateTask1([MAP_SITES], "map"), []);
    assert.match(validateTask1([MAP_SITES], "process").join(" "), /exactly one process/);
  });

  it("rejects anything out of bounds, or off the grid's whole cells", () => {
    assert.match(errors(change({ A2: { x: 19 } })), /site "A2" at x 19, y 9, w 2, h 2 is outside the grid/);
    assert.match(errors(change({ "Elm Park": { y: -1 } })), /park "Elm Park".*outside the grid/);
    assert.match(errors(change({ "Mill Road": { points: [{ x: 12, y: 8 }, { x: 21, y: 8 }] } })), /point \(21, 8\) is outside the grid/);
    assert.match(errors(change({ A1: { x: 11.5 } })), /in whole cells/);
  });

  it("rejects overlapping areas, and lines through what they may not cross", () => {
    assert.match(errors(change({ "South Estate": { x: 17 } })), /site "A2".*overlaps housing "South Estate"/);
    assert.match(errors(change({ "Valley Line": { points: [{ x: 12, y: 0 }, { x: 12, y: 6 }] } })), /railway "Valley Line" runs through site "A1".*between \(12, 0\) and \(12, 6\)/);
    assert.match(errors(change({ "North Estate": { y: 3 } })), /river "River Ash" runs through housing "North Estate"/);
    // Roads and railways cross housing, as on a real map.
    assert.deepEqual(validateSites(change({ "South Estate": { x: 14, y: 7, h: 3 } })), []);
    assert.match(errors(change({ "Mill Road": { points: [{ x: 10, y: 4 }, { x: 10, y: 14 }] } })), /run on top of each other/);
  });

  it("needs 2 or 3 sites, labelled in order, and exactly one centre, with a park, housing and business area", () => {
    assert.match(errors(change({ A1: null }, [{ type: "building", label: "Mill", x: 0, y: 12, w: 1, h: 1 }])), /1 proposed sites; it needs 2 or 3/);
    assert.match(errors(change({ A1: { label: "B1" } })), /Label the sites A1 and A2/);
    assert.match(errors(change({ "Elm Park": null })), /no park area/);
    assert.match(errors(change({ "Market Quarter": null })), /no business area/);
    assert.match(errors(change({ "Town centre": { type: "building" } })), /0 centres; it needs exactly 1/);
    assert.match(errors(change({ "South Estate": { label: "elm park" } })), /Label "elm park" is used twice/);
    assert.match(errors(change({ "Elm Park": { type: "marina" as never } })), /has type "marina"; use one of/);
    assert.match(errors(change({ A1: { w: 4, x: 11 } })), /4 by 2 cells/);
  });

  it("every site must be beside a road or railway, and the message suggests a place that is", () => {
    const message = errors(change({ A2: { x: 18, y: 11 } }));
    const spot = message.match(/Site "A2".*cannot be reached.*Moving it to x (\d+), y (\d+) would do/);
    assert.ok(spot, message);
    const moved = change({ A2: { x: Number(spot[1]), y: Number(spot[2]) } });
    assert.doesNotMatch(errors(moved), /cannot be reached|overlaps|runs through/);
  });

  it("the river crosses the map, once", () => {
    assert.match(errors(change({ "River Ash": { points: [{ x: 0, y: 4 }, { x: 7, y: 5 }] } })), /must start and end on the edge/);
    assert.match(errors(change({ "River Ash": { points: [{ x: 0, y: 13 }, { x: 20, y: 13 }] } })), /almost nothing on one side/);
    assert.match(errors(change({}, [{ type: "river", label: "River Two", points: [{ x: 0, y: 13 }, { x: 20, y: 12 }] }])), /2 rivers; use at most 1/);
    assert.match(errors(change({}, [{ type: "bridge", label: "Old Bridge", x: 1, y: 11, w: 1, h: 1 }])), /does not cross the river/);
  });

  it("sites that are alike are rejected: fewer than three computed facts differ", () => {
    // A2 right beside A1: same bank, same railway, same nearest areas.
    const twins = change({ A2: { x: 11, y: 2, w: 1, h: 1 }, A1: { x: 11, y: 0, w: 1, h: 1 } });
    assert.match(errors(twins), /Sites A1 and A2 are too alike: they differ only in/);
    // With three sites every pair is compared: A3 stands right beside A2.
    const pair = change({}, [{ ...site("A3", 17, 9), w: 1, h: 1 }]);
    assert.match(errors(pair), /Sites A2 and A3 are too alike/);
  });
});

describe("the facts computed by code, against the fixture worked out by hand", () => {
  it("each site's facts", () => {
    const [a1, a2] = siteFacts(MAP_SITES);
    assert.equal(a1.fromCentre, "north (or north-east)");
    assert.equal(a2.fromCentre, "east (or south-east)");
    assert.deepEqual([a1.centreGap, a2.centreGap], [4, 6]);
    assert.deepEqual([a1.side, a2.side], ["north", "south"]);
    assert.deepEqual([a1.links, a2.links], [["railway"], ["road"]]);
    assert.deepEqual([a1.nextTo, a2.nextTo], [["Valley Line", "Elm Park"], ["Mill Road", "South Estate"]]);
    assert.deepEqual(a1.nearest.housing, { labels: ["North Estate"], gap: 4, where: "North Estate, to the west" });
    assert.deepEqual(a2.nearest.housing, { labels: ["South Estate"], gap: 1, where: "South Estate, next to it on the west" });
    assert.equal(a2.nearest.park!.gap, 6);
    assert.equal(differences(a1, a2).length, 8, "every fact differs");
  });

  it("the comparisons in words", () => {
    assert.deepEqual(compareSites(MAP_SITES), [
      "A1 is north (or north-east) of the town centre; A2 is east (or south-east) of the town centre.",
      "A1 is nearer to the town centre than A2.",
      "A railway connects A1 to the town centre; a road connects A2 to the town centre.",
      "A1 is on the north side of River Ash; A2 is on the south side. The town centre is on the south side.",
      "Nearest park: for A1, Elm Park, next to it on the east; for A2, Elm Park, to the north. A1 is nearer to a park than A2.",
      "Nearest housing area: for A1, North Estate, to the west; for A2, South Estate, next to it on the west. A2 is nearer to a housing area than A1.",
      "Nearest business area: for A1, Market Quarter, to the south-west; for A2, Market Quarter, to the west. A1 is nearer to a business area than A2.",
      "Next to A1: Valley Line and Elm Park; next to A2: Mill Road and South Estate.",
    ]);
  });

  it("a line that stops short of the centre does not connect; joined lines do", () => {
    const short = change({ "Mill Road": { points: [{ x: 14, y: 8 }, { x: 20, y: 8 }] } });
    assert.deepEqual(siteFacts(short)[1].links, []);
    assert.match(compareSites(short)[2], /neither a railway nor a road connects A2 to the town centre/);
    const joined = { ...short, features: [...short.features, { type: "road", label: "High Street", points: [{ x: 14, y: 8 }, { x: 14, y: 6 }, { x: 12, y: 6 }] } as SiteLine] };
    assert.deepEqual(siteFacts(joined)[1].links, ["road"]);
  });

  it("a road along the centre's edge serves it, as one along a site's edge serves the site", () => {
    const beside = change({ "Mill Road": { points: [{ x: 13, y: 8 }, { x: 20, y: 8 }] } });
    assert.deepEqual(siteFacts(beside)[1].links, ["road"]);
  });

  it("three sites: those that share a fact are named together, and a clear order is given once", () => {
    const three = change({}, [site("A3", 0, 0)]);
    const text = compareSites(three);
    // Gaps of 4, 6 and 7.2 cells: A2 and A3 are too close to call. To the business area they are 7.1, 12 and 5.
    assert.equal(text[1], "A1 is nearer to the town centre than A2. A1 is nearer to the town centre than A3. A2 and A3 are about the same distance from the town centre.");
    assert.match(text[6], /From nearest to furthest from a business area: A3, A1, A2\.$/);
    assert.equal(text[3], "A1 and A3 are on the north side of River Ash; A2 is on the south side. The town centre is on the south side.");
    assert.match(compareSites(change({ "Valley Line": null, "Mill Road": null }))[2], /^Neither a railway nor a road connects A1 or A2 to the town centre\.$/);
  });

  it("a close call is never claimed: distances that look alike are about the same", () => {
    const close = change({ A2: { x: 17 }, "South Estate": { x: 13 } });
    assert.deepEqual(siteFacts(close).map((f) => f.centreGap), [4, 5]);
    assert.equal(compareSites(close)[1], "A1 and A2 are about the same distance from the town centre.");
  });

  it("without a river nothing is said about one", () => {
    const dry = change({ "River Ash": null });
    assert.deepEqual(siteFacts(dry).map((f) => f.side), [null, null]);
    assert.ok(!compareSites(dry).some((c) => /side of/.test(c)));
  });

  it("geometry: compass words, gaps and river banks", () => {
    const o = { x: 0, y: 0 };
    assert.equal(direction(o, { x: 0, y: -5 }), "north");
    assert.equal(direction(o, { x: 5, y: 5 }), "south-east");
    assert.equal(direction(o, { x: -5, y: -2 }), "west (or north-west)");
    assert.equal(areaGap({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 6, w: 1, h: 1 }), 5);
    assert.equal(areaGap({ x: 0, y: 0, w: 2, h: 2 }, { x: 2, y: 0, w: 1, h: 1 }), 0);
    assert.equal(lineGap({ type: "road", label: "r", points: [{ x: 0, y: 3 }, { x: 9, y: 3 }] }, { x: 4, y: 0, w: 2, h: 2 }), 1);
    const at = (x: number, y: number) => ({ x, y, w: 1, h: 1 });
    const river = (...points: Array<[number, number]>): SiteLine => ({ type: "river", label: "r", points: points.map(([x, y]) => ({ x, y })) });
    for (const points of [[[0, 5], [20, 7]], [[20, 7], [0, 5]]] as Array<Array<[number, number]>>) {
      const banks = riverBanks(river(...points), 20, 14);
      assert.deepEqual([banks.sideOf(at(10, 1)), banks.sideOf(at(10, 11))], ["north", "south"], "either way round");
    }
    const down = riverBanks(river([6, 0], [7, 8], [5, 14]), 20, 14);
    assert.deepEqual([down.sideOf(at(1, 6)), down.sideOf(at(15, 6))], ["west", "east"]);
    // Corner to corner, and a river that cuts off one corner.
    const corner = riverBanks(river([0, 6], [8, 0]), 20, 14);
    assert.notEqual(corner.sideOf(at(0, 0)), corner.sideOf(at(15, 10)));
  });
});

describe("the drawing: bounds and overlaps", () => {
  function check(spec: MapSitesSpec) {
    const { width, height, shapes, labels, compass } = sitesLayout(spec);
    assert.deepEqual([width, height], [600, 420]);
    for (const s of shapes) {
      if (s.shape === "rect") assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.w <= width && s.y + s.h <= height, s.part);
      if (s.shape === "path") for (const p of s.points) assert.ok(p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height, s.part);
    }
    assert.equal(labels.length, spec.features.length, "every feature is named");
    const boxes = [compass, ...labels.map((l) => l.box)];
    boxes.forEach((a, i) => {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height, "label out of the map");
      boxes.slice(i + 1).forEach((b, j) => assert.ok(!boxesOverlap(a, b), `labels ${i} and ${i + 1 + j} overlap`));
    });
    for (const s of spec.features.filter((f): f is SiteArea => f.type === "site")) {
      const label = labels.find((l) => l.text === s.label)!;
      assert.ok(label.site && label.x > s.x * 30 && label.x < (s.x + s.w) * 30 && label.y > s.y * 30 && label.y < (s.y + s.h) * 30, "a site's label sits in it");
    }
  }

  it("the fixture, and with a third site, stay inside with no label over another", () => {
    check(MAP_SITES);
    check(change({}, [site("A3", 13, 5)]));
  });

  it("names stay off the lines and off other areas, even where a road runs through the centre", () => {
    const busy = change({ "Mill Road": { points: [{ x: 10, y: 6 }, { x: 10, y: 14 }] }, A2: { x: 11, y: 11 }, "South Estate": { x: 15, y: 10 } });
    check(busy);
    for (const spec of [MAP_SITES, busy]) {
      const lines = spec.features.filter((f): f is SiteLine => "points" in f);
      for (const label of sitesLayout(spec).labels) {
        const b = { x: label.box.x / 30, y: label.box.y / 30, w: label.box.w / 30, h: label.box.h / 30 };
        for (const line of lines) assert.ok(lineGap(line, b) > 0, `${label.text} is printed on ${line.label}`);
      }
    }
  });

  it("the railway is one solid line and the road a separate dashed part; sites are drawn last", () => {
    const parts = sitesLayout(MAP_SITES).shapes.map((s) => s.part);
    assert.equal(parts.filter((p) => p === "railway").length, 1);
    assert.equal(parts.filter((p) => p === "road-dashed").length, 1);
    assert.deepEqual(parts.slice(-2), ["site", "site"]);
    assert.deepEqual(sitesLegend(MAP_SITES), ["site", "centre", "business", "housing", "park", "railway", "road", "river"]);
  });
});

describe("the generator, with a scripted Gemini", () => {
  const reply = (spec: MapSitesSpec) => ({
    topic: "School sites in Ferndale",
    use: spec.use,
    setting: spec.setting,
    title: spec.title,
    features: spec.features.map((f) => ("points" in f ? { ...f, x: 0, y: 0, w: 0, h: 0 } : { ...f, points: [] })),
  });
  function scripted(replies: unknown[]) {
    const calls: Array<{ prompt: string; generationConfig?: { thinking_level?: string }; systemInstruction: string }> = [];
    const generate = async (options: (typeof calls)[number]) => {
      calls.push(options);
      return { data: replies[Math.min(calls.length - 1, replies.length - 1)], model: "fake" };
    };
    return { calls, generate: generate as never };
  }
  const ask = { subtype: "map-sites" as const, topic: null, avoidTopics: [] };

  it("the question is a fixed template, and code names the centre and numbers the sites", async () => {
    const odd = change({ "Town centre": { label: "Downtown" }, A1: { label: "Site X" }, A2: { label: "Site Y" } });
    const { calls, generate } = scripted([reply(odd)]);
    const made = await generateTask1(ask, { generate, random: () => 0.2 });
    assert.deepEqual(made.specs, [MAP_SITES]);
    assert.equal(made.repairs, 0);
    assert.equal(made.description, "The map below shows a town where two locations, A1 and A2, are proposed for a new school.");
    assert.equal(sitesDescription(change({ }, [site("A3", 0, 0)])), "The map below shows a town where three locations, A1, A2 and A3, are proposed for a new school.");
    assert.equal(calls[0].generationConfig?.thinking_level, "low");
  });

  it("identical sites are sent back, and rejected after the last repair", async () => {
    const twins = change({ A2: { x: 11, y: 2, w: 1, h: 1 }, A1: { x: 11, y: 0, w: 1, h: 1 } });
    const fixed = scripted([reply(twins), reply(MAP_SITES)]);
    assert.equal((await generateTask1(ask, { generate: fixed.generate, random: () => 0.2 })).repairs, 1);
    assert.match(fixed.calls[1].prompt, /too alike/);
    const never = scripted([reply(twins)]);
    await assert.rejects(generateTask1(ask, { generate: never.generate, random: () => 0.2 }), VisualRejectedError);
    assert.equal(never.calls.length, MAX_REPAIRS + 1);
  });

  it("the map of changes over time is asked for exactly as before, with no thinking level", async () => {
    const { calls, generate } = scripted([{}]);
    await assert.rejects(generateMap({ topic: null, avoidTopics: [] }, { generate, random: () => 0 }));
    assert.deepEqual(Object.keys(calls[0]?.generationConfig ?? {}).sort(), ["seed", "temperature"]);
  });

  it("every river course code can pick stays on the grid and crosses it", () => {
    for (let seed = 0; seed < 200; seed += 1) {
      let n = seed;
      const course = riverCourse(() => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648));
      if (/no river/.test(course)) continue;
      const points = [...course.matchAll(/\((\d+), (\d+)\)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
      assert.equal(points.length, 4, course);
      for (const p of points) assert.ok(p.x <= 20 && p.y <= 14, course);
      assert.ok(riverBanks({ type: "river", label: "r", points }, 20, 14).share >= 0.1, course);
    }
  });

  it("is saved as a map, and 'Any' gives each subtype its old share, with the two maps sharing one", () => {
    assert.equal(storedSubtype("map-sites"), "map");
    for (const subtype of TASK1_VISUAL_SUBTYPES) assert.equal(storedSubtype(subtype), subtype);
    const rolls = (...values: number[]) => () => values.shift() ?? 0;
    assert.equal(randomRequestType(rolls(0.999, 0.4)), "map-sites");
    assert.equal(randomRequestType(rolls(0.999, 0.6)), "map");
    assert.equal(randomRequestType(rolls(0)), "line");
  });
});

describe("marking uses the computed facts as ground truth", () => {
  it("in the same shape as an uploaded single map", async () => {
    const lists = toMapSingle(MAP_SITES);
    assert.equal(lists.kind, "map_single");
    assert.deepEqual(lists.comparisons, compareSites(MAP_SITES));
    assert.deepEqual(lists.features.filter((f) => f.site).map((f) => f.label), ["A1", "A2"]);
    assert.equal(visualName([MAP_SITES]), "map");
    assert.equal(visualGuidance([MAP_SITES]), MAP_SINGLE_GUIDANCE);

    const truth = groundTruthText([MAP_SITES]);
    assert.match(truth, /Comparisons \(computed from the map; this list is the ground truth\)/);
    assert.doesNotMatch(truth, /learner/);
    for (const fact of compareSites(MAP_SITES)) assert.ok(truth.includes(`- ${fact}`), fact);
    const keyFeatures = task1KeyFeatures([MAP_SITES]);
    assert.deepEqual(keyFeatures.slice(1).map((f) => f.text), compareSites(MAP_SITES));

    const prompts: string[] = [];
    const criterion = { band: 7, evidence: ["q"], why_not_next_band: "x" };
    const scores = Object.fromEntries(["task_achievement", "coherence_cohesion", "lexical_resource", "grammatical_range_accuracy"].map((c) => [c, criterion]));
    const generate = (async (o: { prompt: string }) => {
      prompts.push(o.prompt);
      return { data: prompts.length === 1 ? { claims: [], overview: { present: false, quote: "" }, keyFeatures: [] } : scores, model: "fake" };
    }) as never;
    const marked = await markTask1({ question: "q", specs: [MAP_SITES], keyFeatures, essay: "A1 is near the park.", timeLimitSec: null, timeUsedSec: null }, { generate });
    assert.equal(prompts[0], evidencePrompt("q", [MAP_SITES], keyFeatures, "A1 is near the park."));
    assert.equal(marked.criteria.task_achievement.band, 5, "the overview cap applies");
  });

  it("the map of changes keeps its own ground truth and guidance", () => {
    assert.match(groundTruthText([MAP]), /Changes between the maps \(computed by comparing them/);
    assert.notEqual(visualGuidance([MAP]), MAP_SINGLE_GUIDANCE);
  });
});
