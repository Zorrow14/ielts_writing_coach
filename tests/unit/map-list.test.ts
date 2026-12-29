/**
 * An uploaded pair of maps, kept as words (lib/task1/map-list.ts): its
 * limits, what the confirm form is told to look at again, the way from the
 * model's reply to the save route, and the confirmed lists as ground truth.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coachTask1, markTask1 } from "../../lib/marking/task1";
import { confirmedDraftSchema, draftFrom, extractVisual, UnsupportedImageError } from "../../lib/task1/extract";
import { validateMap, type MapSpec } from "../../lib/task1/map";
import { reviewMapList, validateMapList, type MapListSpec } from "../../lib/task1/map-list";
import type { Generate } from "../../lib/task1/repair";
import { draftFromForm, formFromDraft, uploadSubtype, validateUpload, type UploadDraft } from "../../lib/task1/upload";
import { groundTruthText, task1KeyFeatures, visualGuidance, visualName } from "../../lib/task1/visual";
import { LINE } from "./task1-fixtures";
import { MAP, MAP_LIST } from "./task1-diagram-fixtures";

const SENTENCE = "The maps below show changes to the village of Harlow Bay between 1990 and 2025.";
const DRAFT: UploadDraft = { description: SENTENCE, specs: [MAP_LIST] };
const problems = (patch: Partial<MapListSpec>) => validateMapList({ ...MAP_LIST, ...patch }).join(" ");
const features = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Place ${i}`, place: "" }));

describe("validateMapList: the looser limits of an upload", () => {
  it("accepts any kind of feature and more changes than a generated map may have", () => {
    assert.equal(MAP_LIST.changes.length, 10);
    assert.deepEqual(validateMapList(MAP_LIST), []);
    assert.deepEqual(validateUpload(DRAFT), []);
  });

  it("names what to fix in the lists", () => {
    assert.match(problems({ title: "Map" }), /title must be 5 to 140/);
    assert.match(problems({ after: { ...MAP_LIST.after, label: " 1990 " } }), /different names/);
    assert.match(problems({ before: { label: "", features: features(3) } }), /first map needs a name/);
    assert.match(problems({ before: { label: "1990", features: features(1) } }), /1 features; it needs 2 to 30/);
    assert.match(problems({ after: { label: "2025", features: features(31) } }), /31 features/);
    assert.match(problems({ after: { label: "2025", features: [...features(2), { label: " ", place: "" }] } }), /Feature 3 of the second map has no name/);
    assert.match(problems({ after: { label: "2025", features: [...features(2), { label: "place 1", place: "" }] } }), /on the second map twice/);
    assert.match(problems({ after: { label: "2025", features: [...features(2), { label: "x".repeat(81), place: "y".repeat(161) }] } }), /name over 80.*place of feature 3/);
    assert.match(problems({ changes: [] }), /0 changes listed; there must be 1 to 25/);
    assert.match(problems({ changes: Array.from({ length: 26 }, (_, i) => `Change number ${i}.`) }), /26 changes listed/);
    assert.match(problems({ changes: ["A hotel was built.", " ", "a  hotel was built."] }), /Change 2 is empty.*Change 3 is listed twice/);
    assert.match(problems({ changes: ["x".repeat(201)] }), /Change 1 is over 200/);
  });

  it("is uploaded on its own; a grid map is still refused, and generated maps keep their own limits", () => {
    assert.match(validateUpload({ ...DRAFT, specs: [MAP_LIST, LINE] }).join(" "), /on its own/);
    assert.match(validateUpload({ ...DRAFT, specs: [MAP] }).join(" "), /can be uploaded/);
    const six = { ...MAP, before: { ...MAP.before, features: MAP.before.features.slice(0, 3) } } as MapSpec;
    assert.match(validateMap(six).join(" "), /it needs 4 to 14/);
  });
});

describe("reviewMapList: what the learner is told to look at again", () => {
  it("names features on both maps with no listed change, and one-map features nobody mentioned", () => {
    // Main Road and the Beach are named in other changes, so only the Sea is certain to be unchanged.
    assert.deepEqual(reviewMapList(MAP_LIST), { unchanged: ["Sea"], unexplained: [] });
    // The three changes the reading missed in the trial on 29 Dec 2026, and one addition left out.
    const missed = { ...MAP_LIST, changes: MAP_LIST.changes.slice(0, 7).filter((c) => !c.includes("Hotel") && !c.includes("Footpath")) };
    const review = reviewMapList(missed);
    for (const label of ["School", "Cottages", "Coast Road"]) assert.ok(review.unchanged.includes(label), label);
    assert.deepEqual(review.unexplained, ["Hotel", "Footpath"]);
  });

  it("matches whole names, in any case, and copes with punctuation", () => {
    const spec: MapListSpec = {
      ...MAP_LIST,
      before: { label: "1990", features: [{ label: "Car Park (P1)", place: "" }, { label: "Inn", place: "" }] },
      after: { label: "2025", features: [{ label: "Car Park (P1)", place: "" }, { label: "Inn", place: "" }] },
      changes: ["The car park (p1) was enlarged into the inner square."],
    };
    assert.deepEqual(reviewMapList(spec).unchanged, ["Inn"]);
  });
});

describe("from the model's reply to the save route", () => {
  const reply = {
    visual: "map" as const,
    description: SENTENCE,
    charts: [],
    maps: {
      title: ` ${MAP_LIST.title} `,
      maps: [MAP_LIST.before, MAP_LIST.after],
      changes: [
        ...MAP_LIST.changes.map((text) => ({ type: "other" as const, text: ` ${text} ` })),
        { type: "unchanged" as const, text: "The Beach is unchanged." },
      ],
    },
  };

  it("keeps every label and change, drops 'unchanged' entries, and asks for a feature-by-feature comparison", async () => {
    const calls: Array<Parameters<Generate>[0]> = [];
    const generate: Generate = async (options) => {
      calls.push(options);
      return { data: options.validator.parse(reply), model: "fake" };
    };
    const { draft } = await extractVisual({ data: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" }, { generate });
    assert.deepEqual(draft, DRAFT);
    assert.equal(calls.length, 1);
    assert.match(calls[0].prompt, /for each name printed on both maps, compare its width, height, length and position/);
  });

  it("one map without its own lists, three maps, or no lists at all is refused as a map", () => {
    const refused = (maps: (typeof reply.maps)["maps"] | null) =>
      assert.throws(
        () => draftFrom({ ...reply, maps: maps ? { ...reply.maps, maps } : null }),
        (error: unknown) => error instanceof UnsupportedImageError && error.reason === "map",
      );
    refused([MAP_LIST.before]);
    refused([MAP_LIST.before, MAP_LIST.after, MAP_LIST.after]);
    refused(null);
  });

  it("round-trips the form without sharing it, passes the save schema, and is saved as a map prompt", () => {
    const form = formFromDraft(DRAFT);
    assert.deepEqual(draftFromForm(form), DRAFT);
    (form.visuals[0] as MapListSpec).before.features[0].label = "Changed";
    assert.equal(MAP_LIST.before.features[0].label, "Farmland");
    const parsed = confirmedDraftSchema.parse({ ...DRAFT, specs: [{ ...MAP_LIST, image: "data:image/jpeg;base64,AAAA" }] });
    assert.deepEqual(parsed.specs[0], MAP_LIST, "only the lists get through, never an image");
    assert.equal(uploadSubtype([MAP_LIST]), "map");
    assert.equal(visualName([MAP_LIST]), "maps");
  });
});

describe("marking an uploaded map against the confirmed lists", () => {
  it("the ground truth and the key features hold every feature, place and change", () => {
    const truth = groundTruthText([MAP_LIST]);
    assert.match(truth, /Map 1, 1990:\n- Farmland: north-west/);
    assert.match(truth, /- Sea\nMap 2, 2025:/, "a feature with no place is still listed");
    for (const change of MAP_LIST.changes) assert.ok(truth.includes(`- ${change}`), change);
    assert.match(truth, /same place on both maps may still have changed: every change below is true\.\nChanges between the maps/);
    assert.match(truth, /On both maps with no change listed: Sea\./);
    const key = task1KeyFeatures([MAP_LIST]);
    assert.deepEqual(key.map((f) => f.id), Array.from({ length: 11 }, (_, i) => `k${i + 1}`));
    assert.match(key[0].text, /10 changes between 1990 and 2025/);
    assert.deepEqual(key.slice(1).map((f) => f.text), MAP_LIST.changes);
    assert.equal(visualGuidance([MAP_LIST]), visualGuidance([MAP]));
  });

  it("the evidence pass and the coaching pass both receive those lists", async () => {
    const prompts: string[] = [];
    const criterion = { band: 6, evidence: ["a quote"], why_not_next_band: "Because." };
    const criteria = ["task_achievement", "coherence_cohesion", "lexical_resource", "grammatical_range_accuracy"];
    const replies: unknown[] = [
      { claims: [], overview: { present: true, quote: "Overall, the village grew." }, keyFeatures: [] },
      Object.fromEntries(criteria.map((c) => [c, criterion])),
      { topFixes: [], corrections: [], paragraphRewrite: { original: "", rewritten: "" }, vocabulary: [], modelAnswer: "word ".repeat(200) },
    ];
    const generate = (async (options: { prompt: string }) => {
      prompts.push(options.prompt);
      return { data: replies[prompts.length - 1], model: "fake" };
    }) as never;
    const essay = "Overall, the village grew.";
    const marked = await markTask1(
      { question: SENTENCE, specs: [MAP_LIST], keyFeatures: task1KeyFeatures([MAP_LIST]), essay, timeLimitSec: null, timeUsedSec: null },
      { generate },
    );
    assert.equal(marked.claimCheck.keyFeatures.length, 11);
    await coachTask1({ targetBand: "7.0", question: SENTENCE, specs: [MAP_LIST], essay, criteria: marked.criteria }, { generate });
    for (const prompt of [prompts[0], prompts[2]]) {
      assert.ok(prompt.includes(groundTruthText([MAP_LIST])));
      assert.match(prompt, /These are two maps of one place/);
    }
  });
});
