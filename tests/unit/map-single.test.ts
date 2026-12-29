/**
 * One uploaded map with proposed sites (lib/task1/map-single.ts): its limits,
 * how one, two and three maps are told apart, and the confirmed features and
 * comparisons as ground truth for marking and coaching.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coachTask1, evidencePrompt, markTask1 } from "../../lib/marking/task1";
import { confirmedDraftSchema, draftFrom, extractVisual, extractionSchema, UnsupportedImageError } from "../../lib/task1/extract";
import { unmentionedSites, validateMapSingle, type MapSingleSpec } from "../../lib/task1/map-single";
import type { Generate } from "../../lib/task1/repair";
import { draftFromForm, formFromDraft, uploadSubtype, validateUpload, type UploadDraft } from "../../lib/task1/upload";
import { groundTruthText, task1KeyFeatures, visualGuidance, visualName } from "../../lib/task1/visual";
import { LINE } from "./task1-fixtures";
import { MAP, MAP_LIST, MAP_SINGLE } from "./task1-diagram-fixtures";

const SENTENCE = "The map shows a city where two locations, A1 and A2, are proposed to build a school.";
const DRAFT: UploadDraft = { description: SENTENCE, specs: [MAP_SINGLE] };
const problems = (patch: Partial<MapSingleSpec>) => validateMapSingle({ ...MAP_SINGLE, ...patch }).join(" ");
const places = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Place ${i}`, place: "", site: false }));
const LISTS = { title: MAP_SINGLE.title, features: MAP_SINGLE.features, comparisons: MAP_SINGLE.comparisons };
const oneMap = { visual: "map" as const, description: SENTENCE, charts: [], singleMap: LISTS };
const PAIR = {
  title: MAP_LIST.title,
  maps: [MAP_LIST.before, MAP_LIST.after],
  changes: MAP_LIST.changes.map((text) => ({ type: "other" as const, text })),
};

describe("validateMapSingle", () => {
  it("accepts two proposed sites, a name printed in two places, and a map with no sites", () => {
    assert.deepEqual(validateMapSingle(MAP_SINGLE), []);
    assert.deepEqual(validateUpload(DRAFT), []);
    assert.deepEqual(validateMapSingle({ ...MAP_SINGLE, features: MAP_SINGLE.features.filter((f) => !f.site) }), []);
  });

  it("names what to fix in the lists", () => {
    assert.match(problems({ title: "Map" }), /title must be 5 to 140/);
    assert.match(problems({ features: places(1) }), /1 features; it needs 2 to 30/);
    assert.match(problems({ features: places(31) }), /31 features/);
    assert.match(problems({ features: [...places(2), { label: " ", place: "", site: false }] }), /Feature 3 has no name/);
    assert.match(problems({ features: [...places(2), { label: "place 1", place: " ", site: false }] }), /listed twice in the same place/);
    assert.match(problems({ features: [...places(2), { label: "x".repeat(81), place: "y".repeat(161), site: false }] }), /name over 80.*place of feature 3/);
    assert.match(
      problems({ features: [{ label: "A1", place: "north", site: true }, { label: "a1", place: "south", site: true }] }),
      /Two proposed sites are both called "a1"/,
    );
    assert.match(problems({ comparisons: [] }), /0 comparisons listed; there must be 1 to 15/);
    assert.match(problems({ comparisons: Array.from({ length: 16 }, (_, i) => `Point ${i}.`) }), /16 comparisons/);
    assert.match(problems({ comparisons: ["A1 is north.", " ", "a1  is north."] }), /Comparison 2 is empty.*Comparison 3 is listed twice/);
    assert.match(problems({ comparisons: ["x".repeat(251)] }), /Comparison 1 is over 250/);
  });

  it("is uploaded on its own, and names a site no comparison mentions", () => {
    assert.match(validateUpload({ ...DRAFT, specs: [MAP_SINGLE, LINE] }).join(" "), /on its own/);
    assert.deepEqual(unmentionedSites(MAP_SINGLE), []);
    assert.deepEqual(unmentionedSites({ ...MAP_SINGLE, comparisons: ["A1 is north of the river.", "Site A20 is far away."] }), ["A2"]);
  });
});

describe("one, two or three maps in the picture", () => {
  it("one map becomes a feature list and comparisons, every name exactly as printed", async () => {
    const calls: Array<Parameters<Generate>[0]> = [];
    const generate: Generate = async (options) => {
      calls.push(options);
      return { data: options.validator.parse(oneMap), model: "fake" };
    };
    const { draft } = await extractVisual({ data: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" }, { generate });
    assert.deepEqual(draft, DRAFT);
    assert.equal((draft.specs[0] as MapSingleSpec).features.filter((f) => f.label === "Housing state").length, 2);
    assert.match(calls[0].prompt, /exactly one map.*fill singleMap and leave maps out/);
    assert.match(calls[0].prompt, /exactly as printed, even if it is misspelt/);
  });

  it("drops the paper's own instruction, which the app replaces, but never empties the sentence", () => {
    const from = (description: string) => draftFrom({ ...oneMap, description }).description;
    assert.equal(from(`${SENTENCE} Write a report describing and comparing both locations.`), SENTENCE);
    assert.equal(from(`${SENTENCE} Summarise the information. Write at least 150 words.`), SENTENCE);
    assert.equal(from("Compare the two sites."), "Compare the two sites.");
    const pair = draftFrom({ visual: "map", description: `${SENTENCE} Write a report.`, charts: [], maps: PAIR });
    assert.equal(pair.description, `${SENTENCE} Write a report.`, "two maps are left as they were");
  });

  it("the prompt for two maps is unchanged, and two maps still become before, after and changes", async () => {
    let prompt = "";
    const generate: Generate = async (options) => {
      prompt = options.prompt;
      return { data: options.validator.parse({ visual: "map", description: SENTENCE, charts: [], maps: PAIR }), model: "fake" };
    };
    const { draft } = await extractVisual({ data: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" }, { generate });
    assert.deepEqual(draft.specs, [MAP_LIST]);
    assert.match(prompt, /Return visual=map for maps or plans of a place\. List every labelled feature of each map\. North is at the top unless a compass shows otherwise\. Then compare the maps feature by feature/);
    // Both filled in: the pair wins.
    assert.deepEqual(draftFrom({ ...oneMap, maps: PAIR }).specs, [MAP_LIST]);
  });

  it("three maps are refused, even with single-map lists, and so is a picture that is not a map", () => {
    const refused = (data: Parameters<typeof draftFrom>[0], reason: "map" | "other") =>
      assert.throws(() => draftFrom(data), (e: unknown) => e instanceof UnsupportedImageError && e.reason === reason);
    const three = { ...PAIR, maps: [MAP_LIST.before, MAP_LIST.after, MAP_LIST.after] };
    refused({ visual: "map", description: SENTENCE, charts: [], maps: three }, "map");
    refused({ ...oneMap, maps: three }, "map");
    refused({ ...oneMap, singleMap: null }, "map");
    refused({ ...oneMap, visual: "other" }, "other");
    assert.ok(extractionSchema.safeParse({ ...oneMap, singleMap: null, maps: null }).success);
  });

  it("round-trips the form without sharing it, and only the lists reach the save route", () => {
    const form = formFromDraft(DRAFT);
    assert.deepEqual(draftFromForm(form), DRAFT);
    (form.visuals[0] as MapSingleSpec).features[0].label = "Changed";
    assert.equal(MAP_SINGLE.features[0].label, "City centre");
    const parsed = confirmedDraftSchema.parse({ ...DRAFT, specs: [{ ...MAP_SINGLE, image: "data:image/jpeg;base64,AAAA" }], image: "x" });
    assert.deepEqual(parsed, DRAFT);
    assert.equal(uploadSubtype([MAP_SINGLE]), "map");
    assert.equal(visualName([MAP_SINGLE]), "map");
  });
});

describe("marking a single map against the confirmed lists", () => {
  it("the ground truth and key features hold every feature, site and comparison, and no change list", () => {
    const truth = groundTruthText([MAP_SINGLE]);
    assert.match(truth, /- Housing state: north, beside A1\n- Housing state: south-east, beside A2/);
    assert.match(truth, /Proposed sites \(nothing is built there yet\):\n- A1: north, beside the railway\n- A2: south-east, beside the road/);
    assert.match(truth, /Every comparison below is true/);
    for (const c of MAP_SINGLE.comparisons) assert.ok(truth.includes(`- ${c}`), c);
    assert.doesNotMatch(truth, /Changes|Map 2|before/i);
    const features = task1KeyFeatures([MAP_SINGLE]);
    assert.match(features[0].text, /2 proposed sites \(A1, A2\)/);
    assert.deepEqual(features.slice(1).map((f) => f.text), MAP_SINGLE.comparisons);
    assert.deepEqual(features.map((f) => f.id), Array.from({ length: 8 }, (_, i) => `k${i + 1}`));
    assert.match(visualGuidance([MAP_SINGLE]), /one map of a place at one time/);
    for (const pair of [MAP, MAP_LIST]) assert.match(visualGuidance([pair]), /^These are two maps of one place/);
  });

  it("marking and coaching receive those lists, and a missing overview still caps Task Achievement at 5", async () => {
    const prompts: string[] = [];
    const criterion = { band: 7, evidence: ["a quote"], why_not_next_band: "Because." };
    const criteria = ["task_achievement", "coherence_cohesion", "lexical_resource", "grammatical_range_accuracy"];
    const replies: unknown[] = [
      { claims: [{ quote: "A1 is closer", verdict: "wrong_trend", explanation: "A2 is closer." }], overview: { present: false, quote: "" }, keyFeatures: [{ id: "k3", covered: true, quote: "closer" }] },
      Object.fromEntries(criteria.map((c) => [c, criterion])),
      { topFixes: [], corrections: [], paragraphRewrite: { original: "", rewritten: "" }, vocabulary: [], modelAnswer: "word ".repeat(200) },
    ];
    const generate = (async (options: { prompt: string }) => {
      prompts.push(options.prompt);
      return { data: replies[prompts.length - 1], model: "fake" };
    }) as never;
    const keyFeatures = task1KeyFeatures([MAP_SINGLE]);
    const essay = "A1 is closer to the city centre.";
    const marked = await markTask1({ question: SENTENCE, specs: [MAP_SINGLE], keyFeatures, essay, timeLimitSec: null, timeUsedSec: null }, { generate });
    assert.equal(prompts[0], evidencePrompt(SENTENCE, [MAP_SINGLE], keyFeatures, essay));
    assert.equal(marked.criteria.task_achievement.band, 5);
    assert.equal(marked.capsApplied.length, 1);
    assert.deepEqual(marked.claimCheck.keyFeatures.map((f) => f.covered), [false, false, true, false, false, false, false, false]);
    assert.match(prompts[1], /missed: The railway connects A1 to the city centre/);
    await coachTask1({ targetBand: "7.0", question: SENTENCE, specs: [MAP_SINGLE], essay, criteria: marked.criteria }, { generate });
    for (const prompt of [prompts[0], prompts[2]]) assert.ok(prompt.includes(groundTruthText([MAP_SINGLE])));
  });
});
