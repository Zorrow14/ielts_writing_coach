/**
 * The generator's repair loop, with Gemini replaced by a script of replies:
 * an invalid chart goes back with its errors (at most twice), then gives up.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_REPAIRS, VisualRejectedError, generateCharts, normaliseUnit } from "../../lib/task1/generator";
import { BAR, PIE } from "./task1-fixtures";

type Call = { prompt: string; temperature?: number };

function scripted(replies: unknown[]) {
  const calls: Call[] = [];
  const generate = async (options: { prompt: string; generationConfig?: { temperature?: number } }) => {
    calls.push({ prompt: options.prompt, temperature: options.generationConfig?.temperature });
    const data = replies[Math.min(calls.length - 1, replies.length - 1)];
    return { data, model: "fake-model" };
  };
  return { calls, generate: generate as never };
}

const raw = (spec: typeof BAR) => ({
  title: spec.title,
  unit: spec.unit,
  categoryLabel: spec.categoryLabel,
  seriesLabel: spec.seriesLabel,
  categories: spec.categories,
  series: spec.series,
});

const goodBar = { topic: "Sport hours", description: "The bar chart shows weekly hours of sport by age group.", chart: raw(BAR) };
const badPie = {
  topic: "Electricity",
  description: "The pie charts show electricity sources in Rivania.",
  chart: { ...raw(PIE), series: [{ name: "2005", values: [40, 30, 6, 2, 14] }] },
};
const goodPie = { ...badPie, chart: raw(PIE) };

describe("generateCharts", () => {
  it("returns valid charts on the first reply with no repairs", async () => {
    const { calls, generate } = scripted([goodBar]);
    const result = await generateCharts({ subtype: "bar", topic: null, avoidTopics: [] }, { generate, random: () => 0 });
    assert.equal(result.repairs, 0);
    assert.equal(calls.length, 1);
    assert.equal(result.specs[0].kind, "bar");
    assert.deepEqual(result.specs[0].series, BAR.series);
  });

  it("sends the validation errors back and accepts the repaired reply", async () => {
    const { calls, generate } = scripted([badPie, goodPie]);
    const result = await generateCharts({ subtype: "pie", topic: "energy", avoidTopics: [] }, { generate, random: () => 0 });
    assert.equal(result.repairs, 1);
    assert.equal(calls.length, 2);
    assert.match(calls[1].prompt, /It failed these checks:/);
    assert.match(calls[1].prompt, /sums to 92/);
    assert.ok((calls[1].temperature ?? 1) < (calls[0].temperature ?? 0), "repairs run cooler");
  });

  it(`gives up after ${MAX_REPAIRS} repairs`, async () => {
    const { calls, generate } = scripted([badPie]);
    await assert.rejects(
      generateCharts({ subtype: "pie", topic: null, avoidTopics: [] }, { generate, random: () => 0 }),
      (error) => error instanceof VisualRejectedError && /sums to 92/.test(error.problems.join(" ")),
    );
    assert.equal(calls.length, MAX_REPAIRS + 1);
  });

  it("starts no repair after the deadline, so the request stays inside 60 s", async () => {
    const { calls, generate } = scripted([badPie]);
    let t = 0;
    const now = () => (t += 40_000);
    await assert.rejects(
      generateCharts({ subtype: "pie", topic: null, avoidTopics: [] }, { generate, random: () => 0, now }),
      VisualRejectedError,
    );
    assert.equal(calls.length, 1);
  });

  it("a pie's unit is always %, whatever the model wrote", async () => {
    const { generate } = scripted([{ ...goodPie, chart: { ...goodPie.chart, unit: "percent" } }]);
    const result = await generateCharts({ subtype: "pie", topic: null, avoidTopics: [] }, { generate, random: () => 0 });
    assert.equal(result.specs[0].unit, "%");
  });

  it("spellings of percent become %", () => {
    for (const unit of ["percent", "Percentage", "per cent", " % "]) assert.equal(normaliseUnit(unit), "%");
    assert.equal(normaliseUnit("percentage points"), "percentage points");
    assert.equal(normaliseUnit("million tonnes"), "million tonnes");
  });

  it("asks for two charts of different kinds for a mixed prompt", async () => {
    const mixed = { topic: "Energy", description: "The charts show energy data for Rivania.", chart1: raw(BAR), chart2: raw(PIE) };
    const { generate } = scripted([mixed]);
    const result = await generateCharts({ subtype: "mixed", topic: null, avoidTopics: [] }, { generate, random: () => 0 });
    assert.deepEqual(
      result.specs.map((s) => s.kind),
      ["bar", "pie"],
    );
  });

  it("the prompt asks for an original topic away from recent ones", async () => {
    const { calls, generate } = scripted([goodBar]);
    await generateCharts({ subtype: "bar", topic: null, avoidTopics: ["Coffee exports"] }, { generate, random: () => 0 });
    assert.match(calls[0].prompt, /Coffee exports/);
  });
});
