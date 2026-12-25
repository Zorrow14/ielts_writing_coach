/**
 * Phase 5 against a real database: coaching again at a new target band keeps
 * the scores (since Phase 8 in a new evaluation row); the target-band setting; rewrite
 * and compare; progress, the mistake log and the vocabulary notebook. Every
 * read and write is scoped to its user.
 * Skips without DATABASE_URL; disposable branch only.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { bandSeries, mistakeCategoryCounts, repeatedMistakes, writingSeries } from "../../lib/db/progress";
import { createFullTest, getFullTest, submitFullTest } from "../../lib/db/full-tests";
import { addVocab, countVocab, deleteVocab, listVocab, updateVocab } from "../../lib/db/vocab";
import {
  attemptsOnPrompt,
  claimCoaching,
  claimReanalysis,
  createAttempt,
  createRewrite,
  defaultTargetBand,
  evaluationsFor,
  getAttempt,
  insertTask1Prompt,
  insertTask2Prompt,
  latestEvaluation,
  previousOnPrompt,
  releaseMarking,
  saveCoaching,
  saveDraft,
  saveEvaluation,
  saveRecoach,
  setDefaultTargetBand,
  submitAttempt,
} from "../../lib/db/writing";
import { codeChecks } from "../../lib/marking/bands";
import type { CoachingOutput, StoredCriteria } from "../../lib/marking/shapes";
import { keyFeatures, task1Question } from "../../lib/task1/spec";
import { buildTask2 } from "../../lib/task2/spec";
import { createTracker, skip } from "./helpers";
import { LINE } from "../unit/task1-fixtures";

const t = createTracker();
after(async () => {
  if (!skip) await t.cleanup();
});

const LIMITS = { task1: 1200, task2: 2400 };

const QUESTION = buildTask2("opinion", {
  topic: "Homework",
  statement: "Young children should not be given homework, because their time after school is better spent on play and family life.",
  viewA: "",
  viewB: "",
  questions: [],
}).question;

async function task1Prompt(userId: string) {
  return insertTask1Prompt(userId, {
    subtype: "line",
    topic: "Water use",
    questionText: task1Question("The graph shows water use."),
    specs: [LINE],
    answerKey: { keyFeatures: keyFeatures([LINE]) },
  });
}

async function task2Prompt(userId: string) {
  return insertTask2Prompt(userId, {
    subtype: "opinion",
    topic: QUESTION.topic,
    questionText: QUESTION.questionText,
    answerKey: QUESTION.answerKey,
  });
}

function criteria(ta: number, cc: number, lr: number, gra: number): StoredCriteria {
  const c = (band: number) => ({ band, modelBand: band, evidence: ["x"], whyNotNextBand: "y" });
  return { task_achievement: c(ta), coherence_cohesion: c(cc), lexical_resource: c(lr), grammatical_range_accuracy: c(gra) };
}

/** An attempt at a prompt, submitted and marked with the given criteria. */
async function marked(userId: string, promptId: string, text: string, crit: StoredCriteria, taskBand: number) {
  const attemptId = await createAttempt(userId, { promptId, mode: "practice", timeLimits: LIMITS });
  assert.ok(attemptId);
  await saveDraft(userId, attemptId, { draftText: text, timeUsedSec: 60 });
  assert.equal(await submitAttempt(userId, attemptId, { finalText: text, wordCount: text.split(/\s+/).length, timeUsedSec: 60 }), "submitted");
  const evaluationId = await saveEvaluation(userId, attemptId, {
    rubricVersion: "test",
    textModel: "fake",
    claimCheck: {
      codeChecks: codeChecks({ text, minWords: 150, timeLimitSec: 1200, timeUsedSec: 60 }),
      claims: [],
      overview: { present: true, quote: "o" },
      keyFeatures: [],
    },
    criteria: crit,
    taskBand,
    capsApplied: [],
  });
  assert.ok(evaluationId);
  return { attemptId, evaluationId };
}

function coaching(target: string, corrections: CoachingOutput["corrections"], phrases: string[]): CoachingOutput {
  return {
    topFixes: [`Fix for ${target}`, "Second", "Third"],
    corrections,
    paragraphRewrite: { original: "a", rewritten: `b at ${target}` },
    vocabulary: phrases.map((phrase) => ({ phrase, meaning: "m", example: "e" })),
    modelAnswer: `Model at ${target}.`,
  };
}

async function countsFor(userId: string, attemptId: string) {
  const result = await getDb().execute(sql`
    select (select count(*) from mistakes where user_id = ${userId} and attempt_id = ${attemptId})::int as m,
           (select count(*) from vocab_notebook where user_id = ${userId})::int as v
  `);
  return result.rows[0] as { m: number; v: number };
}

describe("a new target band changes the coaching, not the scores", { skip }, () => {
  it("re-coaching at 9 adds a row with the same scores, keeps the old coaching, replaces this answer's mistakes", async () => {
    const user = await t.user({ label: "p5-retarget" });
    const promptId = await task2Prompt(user);
    const { attemptId, evaluationId } = await marked(user, promptId, "An essay about homework.", criteria(6, 7, 6, 6), 6.5);

    // First coaching at the attempt's target (7.0 by default).
    assert.ok(await claimCoaching(user, evaluationId));
    await saveCoaching(user, {
      evaluationId,
      attemptId,
      targetBand: "7.0",
      model: "fake",
      coaching: coaching("7.0", [
        { original: "a homework", correction: "homework", category: "countability", reason: "r" },
        { original: "childs", correction: "children", category: "word_form", reason: "r" },
      ], ["a heavy workload", "free time"]),
    });
    const before = await latestEvaluation(user, attemptId);
    assert.equal(before?.coaching.status, "ready");
    assert.deepEqual(await countsFor(user, attemptId), { m: 2, v: 2 });
    assert.equal(await claimCoaching(user, evaluationId), false, "ready coaching is never claimed again");

    // The re-analysis lock: one run at a time; a release leaves the answer marked.
    assert.ok(await claimReanalysis(user, attemptId));
    assert.equal(await claimReanalysis(user, attemptId), null, "one run at a time");
    await releaseMarking(user, attemptId, false);
    assert.equal((await getAttempt(user, attemptId))?.status, "marked");

    // A successful run at 9.0.
    assert.ok(await claimReanalysis(user, attemptId));
    const newId = await saveRecoach(user, {
      sourceEvaluationId: evaluationId,
      attemptId,
      targetBand: "9.0",
      model: "fake",
      coaching: coaching("9.0", [{ original: "childs", correction: "children", category: "word_form", reason: "r" }], [
        "A Heavy Workload",
        "formative feedback",
      ]),
    });
    assert.ok(newId && before);
    const after9 = await latestEvaluation(user, attemptId);
    assert.ok(after9);
    assert.equal(after9.id, newId, "a new evaluation, now the newest");
    assert.notEqual(after9.id, before.id);
    assert.deepEqual(after9.criteria, before.criteria, "criteria unchanged");
    assert.equal(after9.taskBand, before.taskBand, "task band unchanged");
    assert.deepEqual(after9.capsApplied, before.capsApplied);
    assert.deepEqual(after9.claimCheck, before.claimCheck);
    assert.equal(after9.rubricVersion, before.rubricVersion);
    assert.equal(after9.textModel, before.textModel);
    assert.equal(after9.coaching.status === "ready" && after9.coaching.targetBand, "9.0");
    assert.equal(after9.coaching.status === "ready" && after9.coaching.recoachOf, evaluationId);
    assert.equal(after9.coaching.status === "ready" && after9.coaching.modelAnswer, "Model at 9.0.");

    // The old row is untouched; both are listed, oldest first.
    const all = await evaluationsFor(user, attemptId);
    assert.deepEqual(all.map((e) => e.id), [evaluationId, newId]);
    assert.deepEqual(all[0].coaching, before.coaching, "the first coaching stays on record");

    const attempt = await getAttempt(user, attemptId);
    assert.equal(attempt?.targetBand, "9.0", "the attempt's target follows");
    assert.equal(attempt?.markingStartedAt, null, "the lock is cleared");
    assert.equal(attempt?.status, "marked");
    // Mistakes replaced (1, not 3); vocabulary added once per phrase, any case (3, not 4).
    assert.deepEqual(await countsFor(user, attemptId), { m: 1, v: 3 });
  });

  it("another user can neither claim nor write the coaching, nor add mistakes to the answer", async () => {
    const user = await t.user({ label: "p5-owner" });
    const other = await t.user({ label: "p5-other" });
    const promptId = await task1Prompt(user);
    const { attemptId, evaluationId } = await marked(user, promptId, "A Task 1 answer.", criteria(6, 6, 6, 6), 6);
    assert.equal(await claimCoaching(other, evaluationId), false);
    assert.equal(await claimReanalysis(other, attemptId), null);
    assert.equal(
      await saveRecoach(other, {
        sourceEvaluationId: evaluationId,
        attemptId,
        targetBand: "9.0",
        model: "fake",
        coaching: coaching("9.0", [{ original: "x", correction: "y", category: "article", reason: "r" }], ["stolen"]),
      }),
      null,
    );
    await saveCoaching(other, {
      evaluationId,
      attemptId,
      targetBand: "9.0",
      model: "fake",
      coaching: coaching("9.0", [{ original: "x", correction: "y", category: "article", reason: "r" }], ["stolen"]),
    });
    assert.equal((await latestEvaluation(user, attemptId))?.coaching.status, "pending");
    assert.equal((await getAttempt(user, attemptId))?.targetBand, "7.0");
    const leaked = await getDb().execute(sql`select count(*)::int as n from mistakes where attempt_id = ${attemptId}`);
    assert.equal((leaked.rows[0] as { n: number }).n, 0);
    assert.equal(await countVocab(other), 0);
  });
});

describe("the target band setting", { skip }, () => {
  it("new attempts copy the default; existing ones keep theirs", async () => {
    const user = await t.user({ label: "p5-setting" });
    const promptId = await task1Prompt(user);
    const old = await createAttempt(user, { promptId, mode: "practice", timeLimits: LIMITS });
    assert.equal(await defaultTargetBand(user), "7.0");
    assert.ok(await setDefaultTargetBand(user, "8.0"));
    assert.equal(await defaultTargetBand(user), "8.0");
    const fresh = await createAttempt(user, { promptId, mode: "exam", timeLimits: LIMITS });
    assert.equal((await getAttempt(user, old!))?.targetBand, "7.0");
    assert.equal((await getAttempt(user, fresh!))?.targetBand, "8.0");
  });

  it("the database refuses a band outside 7, 7.5, 8 and 9", async () => {
    const user = await t.user({ label: "p5-bad-band" });
    await assert.rejects(setDefaultTargetBand(user, "6.5"));
  });
});

describe("rewrite and compare", { skip }, () => {
  it("a rewrite is a practice attempt on the same prompt, drafted from the answer", async () => {
    const user = await t.user({ label: "p5-rewrite" });
    await setDefaultTargetBand(user, "7.5");
    const promptId = await task2Prompt(user);
    const first = await marked(user, promptId, "First essay text.", criteria(5, 6, 6, 6), 6);
    await claimCoaching(user, first.evaluationId);
    await saveCoaching(user, {
      evaluationId: first.evaluationId,
      attemptId: first.attemptId,
      targetBand: "7.5",
      model: "fake",
      coaching: coaching("7.5", [], []),
    });

    const rewriteId = await createRewrite(user, { sourceAttemptId: first.attemptId, timeLimits: LIMITS });
    assert.ok(rewriteId);
    const rewrite = await getAttempt(user, rewriteId);
    assert.equal(rewrite?.promptId, promptId);
    assert.equal(rewrite?.mode, "practice");
    assert.equal(rewrite?.status, "drafting");
    assert.equal(rewrite?.draftText, "First essay text.");
    assert.equal(rewrite?.timeLimitSec, 2400);
    assert.equal(rewrite?.targetBand, "7.5");

    const previous = await previousOnPrompt(user, rewriteId);
    assert.equal(previous?.id, first.attemptId);
    assert.equal(previous?.taskBand, 6);
    assert.deepEqual(previous?.topFixes, ["Fix for 7.5", "Second", "Third"]);
    assert.equal(await previousOnPrompt(user, first.attemptId), null, "nothing before the first");

    // Mark the rewrite; the two compare, oldest first.
    await submitAttempt(user, rewriteId, { finalText: "Second, better essay text.", wordCount: 4, timeUsedSec: 90 });
    await saveEvaluation(user, rewriteId, {
      rubricVersion: "test",
      textModel: "fake",
      claimCheck: {
        codeChecks: codeChecks({ text: "x", minWords: 250, timeLimitSec: 2400, timeUsedSec: 90 }),
        claims: [],
        overview: { present: true, quote: "o" },
        keyFeatures: [],
      },
      criteria: criteria(6, 6.5, 6, 7),
      taskBand: 6.5,
      capsApplied: [],
    });
    const both = await attemptsOnPrompt(user, promptId);
    assert.deepEqual(both.map((a) => a.id), [first.attemptId, rewriteId]);
    assert.deepEqual(both[1].bands, {
      task_achievement: 6,
      coherence_cohesion: 6.5,
      lexical_resource: 6,
      grammatical_range_accuracy: 7,
    });
    assert.equal(both[0].taskBand, 6);
    assert.equal(both[1].taskBand, 6.5);
    assert.equal(both[1].finalText, "Second, better essay text.");
  });

  it("another user cannot rewrite or compare the answer; an unsubmitted one cannot be rewritten", async () => {
    const user = await t.user({ label: "p5-rw-owner" });
    const other = await t.user({ label: "p5-rw-other" });
    const promptId = await task1Prompt(user);
    const { attemptId } = await marked(user, promptId, "Mine.", criteria(6, 6, 6, 6), 6);
    assert.equal(await createRewrite(other, { sourceAttemptId: attemptId, timeLimits: LIMITS }), null);
    assert.deepEqual(await attemptsOnPrompt(other, promptId), []);
    const draft = await createAttempt(user, { promptId, mode: "practice", timeLimits: LIMITS });
    assert.equal(await createRewrite(user, { sourceAttemptId: draft!, timeLimits: LIMITS }), null);
  });
});

describe("progress and the mistake log", { skip }, () => {
  it("band series per task, the Writing band per full test, and repeated mistakes grouped across answers", async () => {
    const user = await t.user({ label: "p5-progress" });
    const other = await t.user({ label: "p5-progress-other" });
    const p1 = await task1Prompt(user);
    const p2 = await task2Prompt(user);
    const a = await marked(user, p1, "Task one answer.", criteria(6, 6, 6, 6), 6);
    const b = await marked(user, p1, "Another task one answer.", criteria(7, 6.5, 6.5, 7), 7);

    // A full test with both tasks marked.
    const testId = await createFullTest(user, { task1PromptId: p1, task2PromptId: p2 });
    assert.ok(testId);
    const test = await getFullTest(user, testId);
    assert.ok(test);
    await saveDraft(user, test.task1AttemptId, { draftText: "Test task one.", timeUsedSec: 600 });
    await saveDraft(user, test.task2AttemptId, { draftText: "Test task two.", timeUsedSec: 1800 });
    await submitFullTest(user, test.id);
    for (const [attemptId, band] of [[test.task1AttemptId, 6], [test.task2AttemptId, 7]] as const) {
      await saveEvaluation(user, attemptId, {
        rubricVersion: "test",
        textModel: "fake",
        claimCheck: {
          codeChecks: codeChecks({ text: "x", minWords: 150, timeLimitSec: null, timeUsedSec: null }),
          claims: [],
          overview: { present: true, quote: "o" },
          keyFeatures: [],
        },
        criteria: criteria(band, band, band, band),
        taskBand: band,
        capsApplied: [],
      });
    }

    const t1 = await bandSeries(user, "task1");
    assert.deepEqual(t1.map((p) => p.attemptId), [a.attemptId, b.attemptId, test.task1AttemptId]);
    assert.equal(t1[1].bands.coherence_cohesion, 6.5);
    assert.equal(t1[2].inTest, true);
    const t2 = await bandSeries(user, "task2");
    assert.deepEqual(t2.map((p) => p.attemptId), [test.task2AttemptId]);
    const writing = await writingSeries(user);
    assert.deepEqual(writing.map((w) => [w.task1, w.task2, w.writing]), [[6, 7, 6.5]]); // 6.67 -> 6.5
    assert.deepEqual(await bandSeries(other, "task1"), []);
    assert.deepEqual(await writingSeries(other), []);

    // The same mistake (different case) in two answers groups as one, made twice.
    for (const [attemptId, evaluationId, original] of [
      [a.attemptId, a.evaluationId, "the datas"],
      [b.attemptId, b.evaluationId, "The datas "],
    ] as const) {
      await claimCoaching(user, evaluationId);
      await saveCoaching(user, {
        evaluationId,
        attemptId,
        targetBand: "7.0",
        model: "fake",
        coaching: coaching("7.0", [
          { original, correction: "the data", category: "countability", reason: "Data is uncountable here." },
          { original: "rised", correction: "rose", category: "tense", reason: "r" },
        ], []),
      });
    }
    const counts = await mistakeCategoryCounts(user);
    assert.deepEqual(counts.find((c) => c.category === "countability"), { category: "countability", mistakes: 2, answers: 2 });
    const groups = await repeatedMistakes(user);
    const datas = groups.find((g) => g.correction === "the data");
    assert.equal(datas?.times, 2);
    assert.equal(datas?.answers, 2);
    assert.equal(datas?.explanation, "Data is uncountable here.");
    assert.equal((await repeatedMistakes(user, { category: "tense" })).every((g) => g.category === "tense"), true);
    assert.deepEqual(await mistakeCategoryCounts(other), []);
    assert.deepEqual(await repeatedMistakes(other), []);
  });
});

describe("the vocabulary notebook", { skip }, () => {
  it("adds, refuses a duplicate in any case, searches (wildcards literal), edits and deletes, all per user", async () => {
    const user = await t.user({ label: "p5-vocab" });
    const other = await t.user({ label: "p5-vocab-other" });
    const id = await addVocab(user, { phrase: "a 50% rise", meaning: "half again", example: null });
    assert.ok(id);
    assert.equal(await addVocab(user, { phrase: "A 50% RISE", meaning: null, example: null }), null);
    assert.ok(await addVocab(other, { phrase: "a 50% rise", meaning: null, example: null }), "another user's notebook is separate");
    const second = await addVocab(user, { phrase: "plummeted", meaning: "fell sharply", example: "Sales plummeted." });
    assert.ok(second);

    assert.deepEqual((await listVocab(user, { query: "50%" })).map((v) => v.id), [id]);
    assert.deepEqual((await listVocab(user, { query: "%" })).map((v) => v.id), [id], "% is a character, not a wildcard");
    assert.deepEqual((await listVocab(user, { query: "SHARPLY" })).map((v) => v.id), [second], "meaning, any case");
    assert.equal((await listVocab(user)).length, 2);
    assert.equal(await countVocab(user), 2);

    assert.equal(await updateVocab(user, second, { phrase: "A 50% rise", meaning: null, example: null }), "duplicate");
    assert.equal(await updateVocab(other, second, { phrase: "nosedived", meaning: null, example: null }), "missing");
    assert.equal(await updateVocab(user, second, { phrase: "nosedived", meaning: "fell fast", example: null }), "updated");
    assert.equal((await listVocab(user, { query: "nose" }))[0]?.meaning, "fell fast");

    assert.equal(await deleteVocab(other, id), false);
    assert.equal(await deleteVocab(user, id), true);
    assert.equal(await countVocab(user), 1);
  });
});
