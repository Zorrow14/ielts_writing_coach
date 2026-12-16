/**
 * Phase 5 "done when": changing the target band changes the coaching and the
 * model answer, but not the criterion bands for the same essay.
 *
 * Gemini is replaced by a fake that is sensitive to its whole input: the
 * scoring pass derives every band from a hash of the instructions and the
 * prompt it was sent. If a target band leaked into marking anywhere, the
 * bands would move with it. Coaching echoes the target it was asked for, so
 * the test can see the coaching follow the target. Both tasks, all four
 * target bands. Nothing here touches the network.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TARGET_BANDS as SCHEMA_TARGET_BANDS } from "../../lib/db/schema";
import { CRITERIA, TARGET_BANDS, criterionShort, formatDelta } from "../../lib/marking/bands";
import type { StoredCriteria } from "../../lib/marking/shapes";
import { coachTask1, markTask1 } from "../../lib/marking/task1";
import { coachTask2, markTask2 } from "../../lib/marking/task2";
import { keyFeatures } from "../../lib/task1/spec";
import { buildTask2 } from "../../lib/task2/spec";
import { vocabInputSchema } from "../../lib/vocab-input";
import { LINE } from "./task1-fixtures";

type Call = { system: string; prompt: string };

/** A small, stable string hash (FNV-1a). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** A band from 4 to 9 in half steps, decided by the text. */
function bandFrom(text: string, salt: string): number {
  return 4 + (hash(salt + text) % 11) / 2;
}

const words = (n: number, lead: string) => `${lead} ${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}`;

/**
 * Answers each pass by what it was asked. Evidence and scoring depend on the
 * full text they were sent; coaching quotes the target band from its prompt.
 */
function promptSensitiveGemini() {
  const calls: Call[] = [];
  const generate = async (options: { systemInstruction: string; prompt: string }) => {
    calls.push({ system: options.systemInstruction, prompt: options.prompt });
    const all = options.systemInstruction + "\n" + options.prompt;
    const target = /TARGET BAND: ([0-9.]+)/.exec(options.prompt)?.[1];
    let data: unknown = null;
    if (target) {
      data = {
        topFixes: [`Fix one for band ${target}`, `Fix two for band ${target}`, `Fix three for band ${target}`],
        corrections: [],
        paragraphRewrite: { original: "x", rewritten: `Rewritten for band ${target}` },
        vocabulary: [{ phrase: `phrase for ${target}`, meaning: "m", example: "e" }],
        modelAnswer: words(320, `A band ${target} model answer.`),
      };
    }
    return { data, model: "fake-model", all };
  };
  return { calls, generate };
}

function criterionReply(all: string, c: string) {
  return { band: bandFrom(all, c), evidence: ["a quote"], why_not_next_band: "Because." };
}

/** Wraps the sensitive fake with the evidence and scoring replies for one task. */
function geminiFor(task: "task1" | "task2") {
  const base = promptSensitiveGemini();
  let pass = 0;
  const generate = async (options: { systemInstruction: string; prompt: string }) => {
    const reply = await base.generate(options);
    if (reply.data) return { data: reply.data, model: reply.model };
    pass += 1;
    const all = reply.all;
    // Marking makes exactly two calls: evidence, then scoring.
    if (pass % 2 === 1) {
      const data =
        task === "task1"
          ? {
              claims: [{ quote: "Northport used 180 litres", verdict: "correct", explanation: "180 in 2000." }],
              overview: { present: true, quote: "Overall, consumption fell" },
              keyFeatures: [{ id: "k1", covered: true, quote: "Northport" }],
            }
          : {
              position: { present: true, quote: "I believe tuition should be free.", summary: "free tuition" },
              mainIdeas: [{ idea: "access", quote: "widens access", developed: true }],
              parts: [
                { id: "q1", coverage: "full", quote: "free", comment: "ok" },
                { id: "q2", coverage: "full", quote: "pay", comment: "ok" },
                { id: "q3", coverage: "full", quote: "I believe", comment: "ok" },
              ],
            };
      return { data, model: "fake-model" };
    }
    const data = Object.fromEntries(CRITERIA.map((c) => [c, criterionReply(all, c)]));
    return { data, model: "fake-model" };
  };
  return { calls: base.calls, generate: generate as never };
}

const TASK1_ESSAY = [
  "The line graph compares daily household water use in three cities between 2000 and 2020.",
  "Overall, consumption fell in Northport but rose in the other two cities.",
  "In 2000 Northport used 180 litres per person, while Easton used 120 litres.",
].join("\n\n");

const QUESTION = buildTask2("discussion", {
  topic: "Paying for higher education",
  statement:
    "Some people believe that university education should be free for every student, while others argue that students should pay for their own degrees.",
  viewA: "university education should be free for every student",
  viewB: "students should pay for their own degrees.",
  questions: [],
}).question;

const TASK2_ESSAY = [
  "Whether university should be free is a contested question. I believe tuition should be free.",
  "Supporters of free education argue that it widens access for poorer students.",
  "Others say students should pay, because graduates earn more.",
  "In conclusion, free tuition is the fairer system.",
].join("\n\n");

async function markOnce(task: "task1" | "task2") {
  const gemini = geminiFor(task);
  const result =
    task === "task1"
      ? await markTask1(
          {
            question: "The graph below shows household water use.",
            specs: [LINE],
            keyFeatures: keyFeatures([LINE]),
            essay: TASK1_ESSAY,
            timeLimitSec: 1200,
            timeUsedSec: 900,
          },
          { generate: gemini.generate },
        )
      : await markTask2(
          {
            question: QUESTION.questionText,
            parts: QUESTION.answerKey.parts,
            positionRequired: QUESTION.answerKey.positionRequired,
            essay: TASK2_ESSAY,
            timeLimitSec: 2400,
            timeUsedSec: 1800,
          },
          { generate: gemini.generate },
        );
  return { result, calls: gemini.calls };
}

async function coachAt(task: "task1" | "task2", targetBand: string, criteria: StoredCriteria) {
  const gemini = geminiFor(task);
  const out =
    task === "task1"
      ? await coachTask1(
          { targetBand, question: "The graph below shows household water use.", specs: [LINE], essay: TASK1_ESSAY, criteria },
          { generate: gemini.generate },
        )
      : await coachTask2(
          { targetBand, question: QUESTION.questionText, parts: QUESTION.answerKey.parts, essay: TASK2_ESSAY, criteria },
          { generate: gemini.generate },
        );
  return { coaching: out.coaching, calls: gemini.calls };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

for (const task of ["task1", "task2"] as const) {
  describe(`${task}: a new target band changes the coaching, not the criterion bands`, () => {
    it("the fake marker really is sensitive to its prompt (so the next tests can catch a leak)", async () => {
      const a = bandFrom("essay one", "lexical_resource");
      const b = bandFrom("essay one, TARGET BAND: 9.0", "lexical_resource");
      const c = bandFrom("essay one, TARGET BAND: 7.0", "lexical_resource");
      assert.ok(a !== b || a !== c, "appending a target must be able to move a band");
    });

    it("marking takes no target, and sends no target to Gemini", async () => {
      const { calls } = await markOnce(task);
      assert.equal(calls.length, 2);
      for (const call of calls) assert.doesNotMatch(call.system + call.prompt, /target/i);
    });

    it("the same essay gets the same criterion bands whatever the target, at all four targets", async () => {
      const runs = [];
      for (const target of TARGET_BANDS) {
        // The whole flow a user goes through at each target: mark, then coach.
        const { result } = await markOnce(task);
        const { coaching } = await coachAt(task, target, result.criteria);
        runs.push({ target, result, coaching });
      }
      const first = runs[0].result;
      for (const run of runs.slice(1)) {
        assert.deepEqual(run.result.criteria, first.criteria, `criteria changed at target ${run.target}`);
        assert.equal(run.result.taskBand, first.taskBand, `task band changed at target ${run.target}`);
        assert.deepEqual(run.result.capsApplied, first.capsApplied);
      }
      const answers = new Set(runs.map((r) => r.coaching.modelAnswer));
      assert.equal(answers.size, TARGET_BANDS.length, "each target gets its own model answer");
      for (const run of runs) {
        assert.match(run.coaching.modelAnswer, new RegExp(`^A band ${run.target.replace(".", "\\.")} model answer`));
        assert.match(run.coaching.topFixes[0], new RegExp(`band ${run.target.replace(".", "\\.")}$`));
      }
    });

    it("coaching again at a new target (the retarget route's path) reads the stored criteria and never changes them", async () => {
      const { result } = await markOnce(task);
      const stored = deepFreeze(structuredClone(result.criteria));
      const at7 = await coachAt(task, "7.0", stored);
      const at9 = await coachAt(task, "9.0", stored);
      assert.deepEqual(stored, result.criteria);
      assert.notEqual(at7.coaching.modelAnswer, at9.coaching.modelAnswer);
      assert.notDeepEqual(at7.coaching.topFixes, at9.coaching.topFixes);
      assert.match(at7.calls[0].prompt, /TARGET BAND: 7\.0/);
      assert.match(at9.calls[0].prompt, /TARGET BAND: 9\.0/);
      // The coaching prompt is told the scores, unchanged, so it explains rather than re-marks.
      const ta = String(stored.task_achievement.band);
      assert.ok(at9.calls[0].prompt.includes(`: ${ta}`), "the stored bands reach the coaching prompt");
    });
  });
}

describe("target bands and small helpers", () => {
  it("the browser-safe target list equals the schema's (the check constraints)", () => {
    assert.deepEqual([...TARGET_BANDS], [...SCHEMA_TARGET_BANDS]);
  });

  it("formatDelta states the sign", () => {
    assert.equal(formatDelta(0.5), "+0.5");
    assert.equal(formatDelta(-1), "−1.0");
    assert.equal(formatDelta(0), "±0");
  });

  it("criterionShort names TA for Task 1 and TR for Task 2", () => {
    assert.equal(criterionShort("task1").task_achievement, "TA");
    assert.equal(criterionShort("task2").task_achievement, "TR");
    assert.equal(criterionShort("task2").grammatical_range_accuracy, "GRA");
  });

  it("a vocabulary entry is trimmed, and an empty meaning or example becomes null", () => {
    assert.deepEqual(vocabInputSchema.parse({ phrase: "  a marked rise ", meaning: " ", example: "" }), {
      phrase: "a marked rise",
      meaning: null,
      example: null,
    });
    assert.equal(vocabInputSchema.safeParse({ phrase: "   " }).success, false);
    assert.equal(vocabInputSchema.safeParse({ phrase: "x".repeat(121) }).success, false);
  });
});
