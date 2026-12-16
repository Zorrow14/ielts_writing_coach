/**
 * The marking engine without the network: band arithmetic and caps (code, not
 * the model), the passes' wiring with a scripted Gemini, and the annotated
 * essay.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mistakeCategory } from "../../lib/db/schema";
import { GeminiOutputError } from "../../lib/gemini";
import { annotate } from "../../lib/marking/annotate";
import {
  applyCaps,
  codeChecks,
  countParagraphs,
  countWords,
  formatBand,
  roundHalfBand,
  taskBand,
  writingBand,
} from "../../lib/marking/bands";
import { RUBRIC_VERSION } from "../../lib/marking/rubric";
import { MISTAKE_CATEGORIES } from "../../lib/marking/shapes";
import { MODEL_ANSWER_MIN_WORDS, coachTask1, keepPlaceable, markTask1, mergeCoverage } from "../../lib/marking/task1";
import { keyFeatures } from "../../lib/task1/spec";
import { LINE } from "./task1-fixtures";

describe("bands are computed in code", () => {
  it("rounds to the nearest half band, .25 up to .5 and .75 up to the next band", () => {
    assert.equal(roundHalfBand(6), 6);
    assert.equal(roundHalfBand(6.125), 6);
    assert.equal(roundHalfBand(6.25), 6.5);
    assert.equal(roundHalfBand(6.5), 6.5);
    assert.equal(roundHalfBand(6.75), 7);
    assert.equal(roundHalfBand(6.7), 6.5);
  });

  it("the task band is the mean of the four criteria", () => {
    const b = (ta: number, cc: number, lr: number, gra: number) =>
      taskBand({ task_achievement: ta, coherence_cohesion: cc, lexical_resource: lr, grammatical_range_accuracy: gra });
    assert.equal(b(6, 6, 6, 7), 6.5); // 6.25
    assert.equal(b(6, 7, 7, 7), 7); // 6.75
    assert.equal(b(6, 6, 7, 7), 6.5);
    assert.equal(b(5, 6, 6, 6), 6); // 5.75
  });

  it("Writing = (T1 + 2 x T2) / 3, rounded the same way", () => {
    assert.equal(writingBand(6, 7), 6.5); // 6.67
    assert.equal(writingBand(6.5, 6), 6); // 6.17
    assert.equal(writingBand(6, 6.5), 6.5); // 6.33
    assert.equal(writingBand(7, 7.5), 7.5); // 7.33
    assert.equal(writingBand(6.5, 7.5), 7); // 7.17
  });

  it("formats bands with one decimal", () => {
    assert.equal(formatBand(7), "7.0");
    assert.equal(formatBand(6.5), "6.5");
  });

  it("caps Task Achievement at 5 without an overview, and says so", () => {
    const bands = { task_achievement: 7, coherence_cohesion: 7, lexical_resource: 6, grammatical_range_accuracy: 6 };
    const capped = applyCaps(bands, { overviewPresent: false });
    assert.equal(capped.bands.task_achievement, 5);
    assert.equal(capped.caps[0].code, "ta_no_overview");
    assert.deepEqual(applyCaps(bands, { overviewPresent: true }).caps, []);
    assert.equal(applyCaps({ ...bands, task_achievement: 4 }, { overviewPresent: false }).caps.length, 0);
  });

  it("code checks count words and paragraphs and flag under-length without a penalty", () => {
    assert.equal(countWords("  The chart's data, in 2020, rose by 5%. "), 8);
    assert.equal(countParagraphs("One.\n\nTwo.\nThree."), 3);
    const checks = codeChecks({ text: "word ".repeat(149), minWords: 150, timeLimitSec: 1200, timeUsedSec: 1300 });
    assert.equal(checks.underLength, true);
    assert.equal(checks.overTime, true);
  });
});

describe("mistake categories", () => {
  it("shapes.ts repeats the database enum exactly", () => {
    assert.deepEqual([...MISTAKE_CATEGORIES], [...mistakeCategory.enumValues]);
  });
});

// ---------------------------------------------------------------------------
// The passes, with Gemini scripted
// ---------------------------------------------------------------------------

const ESSAY = [
  "The line graph compares daily household water use in three cities between 2000 and 2020.",
  "",
  "Overall, consumption fell in Northport but rose in the other two cities, and Easton overtook Northport.",
  "",
  "In 2000 Northport used 180 litres per person, while Easton used 250 litres.",
].join("\n");

type Call = { system: string; prompt: string };

function scripted(replies: unknown[]) {
  const calls: Call[] = [];
  const generate = async (options: { systemInstruction: string; prompt: string }) => {
    calls.push({ system: options.systemInstruction, prompt: options.prompt });
    return { data: replies[calls.length - 1], model: "fake-model" };
  };
  return { calls, generate: generate as never };
}

const criterion = (band: number) => ({ band, evidence: ["a quote"], why_not_next_band: "Because." });

function evidenceReply(overviewPresent: boolean) {
  return {
    claims: [
      { quote: "Northport used 180 litres per person", verdict: "correct", explanation: "180 in 2000." },
      { quote: "Easton used 250 litres", verdict: "wrong_figure", explanation: "Easton used 120 litres in 2000." },
    ],
    overview: { present: overviewPresent, quote: overviewPresent ? "Overall, consumption fell in Northport" : "" },
    keyFeatures: [{ id: "k1", covered: true, quote: "Northport used 180 litres" }],
  };
}

const scoringReply = {
  task_achievement: criterion(7),
  coherence_cohesion: criterion(6),
  lexical_resource: criterion(6),
  grammatical_range_accuracy: criterion(7),
};

const input = {
  question: "The graph below shows household water use.",
  specs: [LINE],
  keyFeatures: keyFeatures([LINE]),
  essay: ESSAY,
  timeLimitSec: 1200,
  timeUsedSec: 900,
};

describe("markTask1", () => {
  it("a wrong figure in the essay comes out as wrong_figure in the claim check", async () => {
    const { generate } = scripted([evidenceReply(true), scoringReply]);
    const result = await markTask1(input, { generate });
    const wrong = result.claimCheck.claims.filter((c) => c.verdict === "wrong_figure");
    assert.deepEqual(
      wrong.map((c) => c.quote),
      ["Easton used 250 litres"],
    );
    assert.equal(result.taskBand, 6.5);
    assert.equal(result.rubricVersion, RUBRIC_VERSION);
    assert.equal(result.claimCheck.codeChecks.words, countWords(ESSAY));
  });

  it("the evidence pass sees every figure of the chart as ground truth", async () => {
    const { calls, generate } = scripted([evidenceReply(true), scoringReply]);
    await markTask1(input, { generate });
    assert.match(calls[0].prompt, /Easton": 2000 = 120 litres per person per day/);
    assert.match(calls[0].prompt, /k1: Highest/);
    // The scoring pass is told which claims were wrong.
    assert.match(calls[1].prompt, /wrong_figure: "Easton used 250 litres"/);
  });

  it("scoring is target-blind: no pass before coaching mentions a target band", async () => {
    const { calls, generate } = scripted([evidenceReply(true), scoringReply]);
    await markTask1(input, { generate });
    for (const call of calls) {
      assert.doesNotMatch(call.system + call.prompt, /target/i);
    }
  });

  it("no overview: Task Achievement is capped at 5 and the band follows", async () => {
    const { generate } = scripted([evidenceReply(false), scoringReply]);
    const result = await markTask1(input, { generate });
    assert.equal(result.criteria.task_achievement.band, 5);
    assert.equal(result.criteria.task_achievement.modelBand, 7);
    assert.equal(result.taskBand, 6); // (5 + 6 + 6 + 7) / 4 = 6
    assert.equal(result.capsApplied[0].code, "ta_no_overview");
  });

  it("every answer-key feature is reported; one the model skipped counts as missed", () => {
    const features = keyFeatures([LINE]);
    const merged = mergeCoverage(features, [{ id: "k2", covered: true, quote: "Westfield" }]);
    assert.equal(merged.length, features.length);
    assert.equal(merged.find((f) => f.id === "k2")?.covered, true);
    assert.equal(merged.find((f) => f.id === "k1")?.covered, false);
  });
});

describe("coachTask1", () => {
  const coachingReply = {
    topFixes: ["Check every figure against the chart."],
    corrections: [
      { original: "Easton used 250 litres", correction: "Easton used 120 litres", category: "other", reason: "Wrong figure." },
      { original: "a phrase that is not in the essay", correction: "x", category: "other", reason: "" },
      { original: "compares  daily", correction: "compares daily", category: "other", reason: "same text" },
    ],
    paragraphRewrite: { original: "In 2000 ...", rewritten: "In 2000 ..." },
    vocabulary: [{ phrase: "overtook", meaning: "went past", example: "Easton overtook Northport." }],
    modelAnswer: "The line graph shows...",
  };

  it("is told the target band, and keeps only corrections it can place in the essay", async () => {
    const { calls, generate } = scripted([{ ...coachingReply, modelAnswer: "word ".repeat(200) }]);
    const criteria = {
      task_achievement: { band: 6, modelBand: 6, evidence: [], whyNotNextBand: "x" },
      coherence_cohesion: { band: 6, modelBand: 6, evidence: [], whyNotNextBand: "x" },
      lexical_resource: { band: 6, modelBand: 6, evidence: [], whyNotNextBand: "x" },
      grammatical_range_accuracy: { band: 6, modelBand: 6, evidence: [], whyNotNextBand: "x" },
    };
    const result = await coachTask1(
      { targetBand: "7.5", question: input.question, specs: [LINE], essay: ESSAY, criteria },
      { generate },
    );
    assert.match(calls[0].prompt, /TARGET BAND: 7\.5/);
    assert.deepEqual(
      result.coaching.corrections.map((c) => c.original),
      ["Easton used 250 litres"],
    );
  });

  const sixes = Object.fromEntries(
    ["task_achievement", "coherence_cohesion", "lexical_resource", "grammatical_range_accuracy"].map((c) => [
      c,
      { band: 6, modelBand: 6, evidence: [], whyNotNextBand: "x" },
    ]),
  ) as never;
  const longAnswer = "word ".repeat(MODEL_ANSWER_MIN_WORDS + 10).trim();

  it(`a model answer under ${MODEL_ANSWER_MIN_WORDS} words gets one lengthening call, from the same data`, async () => {
    const { calls, generate } = scripted([coachingReply, { modelAnswer: longAnswer }]);
    const result = await coachTask1({ targetBand: "7.0", question: "q", specs: [LINE], essay: ESSAY, criteria: sixes }, { generate });
    assert.equal(calls.length, 2);
    assert.match(calls[1].prompt, /DRAFT MODEL ANSWER:\nThe line graph shows\.\.\./);
    assert.match(calls[1].prompt, /Easton": 2000 = 120 litres per person per day/);
    assert.equal(result.coaching.modelAnswer, longAnswer);
    assert.equal(result.coaching.topFixes[0], coachingReply.topFixes[0]);
  });

  it("a long enough model answer needs no second call", async () => {
    const { calls, generate } = scripted([{ ...coachingReply, modelAnswer: longAnswer }]);
    await coachTask1({ targetBand: "7.0", question: "q", specs: [LINE], essay: ESSAY, criteria: sixes }, { generate });
    assert.equal(calls.length, 1);
  });

  it("if lengthening fails, the coaching is kept with the shorter answer", async () => {
    let n = 0;
    const generate = async () => {
      n += 1;
      if (n === 1) return { data: coachingReply, model: "fake" };
      throw new GeminiOutputError("still short");
    };
    const result = await coachTask1(
      { targetBand: "7.0", question: "q", specs: [LINE], essay: ESSAY, criteria: sixes },
      { generate: generate as never },
    );
    assert.equal(result.coaching.modelAnswer, coachingReply.modelAnswer);
  });

  it("keepPlaceable matches across whitespace and case, and drops duplicates", () => {
    const kept = keepPlaceable("The  Chart shows", [
      { original: "the chart", correction: "The chart", category: "other", reason: "" },
      { original: "THE CHART", correction: "This chart", category: "other", reason: "" },
    ]);
    assert.equal(kept.length, 0, "a correction equal to the original (ignoring case) and a duplicate are dropped");
    const kept2 = keepPlaceable("The data show a rise", [
      { original: "data show", correction: "data shows", category: "agreement", reason: "" },
    ]);
    assert.equal(kept2.length, 1);
  });
});

describe("annotate", () => {
  const note = (original: string) => ({ original, correction: "x", category: "other", reason: "" });

  it("splits the essay into plain and corrected pieces that rejoin to the original", () => {
    const essay = "Coal fell sharply.\n\nGas rised slowly, and wind rised too.";
    const pieces = annotate(essay, [note("rised slowly"), note("wind rised")]);
    assert.equal(pieces.map((p) => p.text).join(""), essay);
    assert.deepEqual(
      pieces.filter((p) => p.note).map((p) => [p.text, p.index]),
      [
        ["rised slowly", 0],
        ["wind rised", 1],
      ],
    );
  });

  it("never overlaps two corrections, and skips one it cannot place", () => {
    const essay = "the the the";
    const pieces = annotate(essay, [note("the the"), note("the the"), note("missing")]);
    assert.equal(pieces.map((p) => p.text).join(""), essay);
    assert.equal(pieces.filter((p) => p.note).length, 1);
  });

  it("matches across line breaks and case", () => {
    const pieces = annotate("It Rose\nquickly.", [note("rose quickly")]);
    assert.equal(pieces.find((p) => p.note)?.text, "Rose\nquickly");
  });
});
