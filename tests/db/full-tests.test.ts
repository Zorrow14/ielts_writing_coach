/**
 * lib/db/full-tests.ts and the Task 2 additions to lib/db/writing.ts against a
 * real database: a full test is created atomically from one Task 1 and one
 * Task 2 prompt, belongs to its user, runs one clock, hands in both tasks
 * from their drafts, and its Writing band comes from the two task bands.
 * Skips without DATABASE_URL; disposable branch only.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { exportAccount } from "../../lib/db/account";
import { createFullTest, fullTestForAttempt, getFullTest, submitFullTest } from "../../lib/db/full-tests";
import {
  createAttempt,
  getAttempt,
  getPrompt,
  insertTask1Prompt,
  insertTask2Prompt,
  latestEvaluation,
  recentAttempts,
  recentTopics,
  saveDraft,
  saveEvaluation,
} from "../../lib/db/writing";
import { FULL_TEST_TIME_LIMIT_SEC, fullTestWritingBand } from "../../lib/full-test";
import { codeChecks } from "../../lib/marking/bands";
import type { StoredCriteria, StoredTask2Check } from "../../lib/marking/shapes";
import { keyFeatures, task1Question } from "../../lib/task1/spec";
import { buildTask2 } from "../../lib/task2/spec";
import { createTracker, countFor, skip } from "./helpers";
import { LINE } from "../unit/task1-fixtures";

const t = createTracker();
after(async () => {
  if (!skip) await t.cleanup();
});

const LIMITS = { task1: 1200, task2: 2400 };

const QUESTION = buildTask2("two-part", {
  topic: "Older students",
  statement: "More and more adults over sixty are enrolling in university courses after they retire from work.",
  viewA: "",
  viewB: "",
  questions: ["Why do you think this is happening?", "Is this a positive or negative development?"],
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

async function task2Prompt(userId: string, topic = QUESTION.topic) {
  return insertTask2Prompt(userId, {
    subtype: "two-part",
    topic,
    questionText: QUESTION.questionText,
    answerKey: QUESTION.answerKey,
  });
}

function criteria(band: number): StoredCriteria {
  const c = { band, modelBand: band, evidence: ["x"], whyNotNextBand: "y" };
  return { task_achievement: c, coherence_cohesion: c, lexical_resource: c, grammatical_range_accuracy: c };
}

describe("Task 2 prompts and attempts", { skip }, () => {
  it("a Task 2 prompt stores its parts checklist and reads back as task2", async () => {
    const user = await t.user({ label: "t2" });
    const promptId = await task2Prompt(user, "Retired students");
    const prompt = await getPrompt(user, promptId);
    assert.equal(prompt?.taskType, "task2");
    assert.deepEqual(prompt?.specs, []);
    assert.deepEqual(prompt?.answerKey.parts, QUESTION.answerKey.parts);
    assert.equal(prompt?.answerKey.positionRequired, false);
    assert.deepEqual(await recentTopics(user, "task2"), ["Retired students"]);
    assert.deepEqual(await recentTopics(user, "task1"), []);
  });

  it("an attempt gets its task's time limit: 20 minutes for Task 1, 40 for Task 2", async () => {
    const user = await t.user({ label: "limits" });
    const a1 = (await createAttempt(user, { promptId: await task1Prompt(user), mode: "exam", timeLimits: LIMITS }))!;
    const a2 = (await createAttempt(user, { promptId: await task2Prompt(user), mode: "exam", timeLimits: LIMITS }))!;
    assert.equal((await getAttempt(user, a1))?.timeLimitSec, 1200);
    assert.equal((await getAttempt(user, a2))?.timeLimitSec, 2400);
    const recent = await recentAttempts(user);
    assert.deepEqual(recent.map((r) => r.taskType).sort(), ["task1", "task2"]);
  });

  it("a Task 2 evaluation round-trips its position and parts check", async () => {
    const user = await t.user({ label: "t2eval" });
    const attemptId = (await createAttempt(user, { promptId: await task2Prompt(user), mode: "practice", timeLimits: LIMITS }))!;
    await getDb().execute(sql`update attempts set status = 'submitted', final_text = 'An essay.' where id = ${attemptId}`);
    const check: StoredTask2Check = {
      kind: "task2",
      codeChecks: codeChecks({ text: "An essay.", minWords: 250, timeLimitSec: 2400, timeUsedSec: 100 }),
      position: { present: false, quote: "", summary: "" },
      positionRequired: false,
      mainIdeas: [],
      parts: QUESTION.answerKey.parts.map((p) => ({ ...p, coverage: "none" as const, quote: "", comment: "" })),
    };
    await saveEvaluation(user, attemptId, {
      rubricVersion: "task2-test",
      textModel: "m",
      claimCheck: check,
      criteria: criteria(5),
      taskBand: 5,
      capsApplied: [],
    });
    const evaluation = await latestEvaluation(user, attemptId);
    assert.deepEqual(evaluation?.claimCheck, check);
  });
});

describe("full tests", { skip }, () => {
  it("creates both attempts (exam mode, no limit of their own) and the test in one statement", async () => {
    const user = await t.user({ label: "ft" });
    const testId = await createFullTest(user, { task1PromptId: await task1Prompt(user), task2PromptId: await task2Prompt(user) });
    assert.ok(testId);
    const test = await getFullTest(user, testId);
    assert.ok(test);
    assert.equal(test.timeLimitSec, FULL_TEST_TIME_LIMIT_SEC);
    assert.equal(test.submittedAt, null);
    assert.ok(test.remainingSec > FULL_TEST_TIME_LIMIT_SEC - 60 && test.remainingSec <= FULL_TEST_TIME_LIMIT_SEC);
    for (const id of [test.task1AttemptId, test.task2AttemptId]) {
      const attempt = await getAttempt(user, id);
      assert.equal(attempt?.mode, "exam");
      assert.equal(attempt?.timeLimitSec, null);
      assert.equal(attempt?.status, "drafting");
      assert.equal((await fullTestForAttempt(user, id))?.id, testId);
    }
    const p1 = await getPrompt(user, (await getAttempt(user, test.task1AttemptId))!.promptId);
    const p2 = await getPrompt(user, (await getAttempt(user, test.task2AttemptId))!.promptId);
    assert.equal(p1?.taskType, "task1");
    assert.equal(p2?.taskType, "task2");
  });

  it("refuses swapped task types and another user's prompts, and then inserts nothing", async () => {
    const owner = await t.user({ label: "ft-owner" });
    const other = await t.user({ label: "ft-other" });
    const p1 = await task1Prompt(owner);
    const p2 = await task2Prompt(owner);
    assert.equal(await createFullTest(owner, { task1PromptId: p2, task2PromptId: p1 }), null);
    assert.equal(await createFullTest(other, { task1PromptId: p1, task2PromptId: p2 }), null);
    assert.equal(await countFor("attempts", owner), 0);
    assert.equal(await countFor("attempts", other), 0);
    assert.equal(await countFor("full_tests", other), 0);
  });

  it("another user can neither see a test nor hand it in", async () => {
    const owner = await t.user({ label: "ft-a" });
    const other = await t.user({ label: "ft-b" });
    const testId = (await createFullTest(owner, { task1PromptId: await task1Prompt(owner), task2PromptId: await task2Prompt(owner) }))!;
    const test = (await getFullTest(owner, testId))!;
    assert.equal(await getFullTest(other, testId), null);
    assert.equal(await fullTestForAttempt(other, test.task1AttemptId), null);
    assert.equal(await submitFullTest(other, testId), null);
    assert.equal((await getAttempt(owner, test.task1AttemptId))?.status, "drafting");
  });

  it("the clock runs from started_at by the database's time", async () => {
    const user = await t.user({ label: "ft-clock" });
    const testId = (await createFullTest(user, { task1PromptId: await task1Prompt(user), task2PromptId: await task2Prompt(user) }))!;
    await getDb().execute(sql`update full_tests set started_at = now() - interval '61 minutes' where id = ${testId}`);
    assert.equal((await getFullTest(user, testId))?.remainingSec, 0);
    await getDb().execute(sql`update full_tests set started_at = now() - interval '45 minutes' where id = ${testId}`);
    const left = (await getFullTest(user, testId))!.remainingSec;
    assert.ok(left > 14 * 60 && left <= 15 * 60, `${left} seconds left`);
  });

  it("hands in both tasks from their saved drafts; an empty task stays a draft; repeating is safe", async () => {
    const user = await t.user({ label: "ft-submit" });
    const testId = (await createFullTest(user, { task1PromptId: await task1Prompt(user), task2PromptId: await task2Prompt(user) }))!;
    const test = (await getFullTest(user, testId))!;
    assert.equal(await saveDraft(user, test.task1AttemptId, { draftText: "  The graph shows water use.  ", timeUsedSec: 900 }), true);
    assert.equal(await saveDraft(user, test.task2AttemptId, { draftText: "   ", timeUsedSec: 30 }), true);

    assert.deepEqual(await submitFullTest(user, testId), { task1: "submitted", task2: "empty" });
    const a1 = await getAttempt(user, test.task1AttemptId);
    assert.equal(a1?.status, "submitted");
    assert.equal(a1?.finalText, "The graph shows water use.");
    assert.equal(a1?.wordCount, 5);
    assert.equal(a1?.timeUsedSec, 900);
    assert.equal((await getAttempt(user, test.task2AttemptId))?.status, "drafting");
    const stamped = (await getFullTest(user, testId))!.submittedAt;
    assert.ok(stamped);

    assert.deepEqual(await submitFullTest(user, testId), { task1: "already", task2: "empty" });
    assert.deepEqual((await getFullTest(user, testId))!.submittedAt, stamped, "the first hand-in time is kept");
  });

  it("the Writing band comes from the two tasks' latest bands", async () => {
    const user = await t.user({ label: "ft-band" });
    const testId = (await createFullTest(user, { task1PromptId: await task1Prompt(user), task2PromptId: await task2Prompt(user) }))!;
    const test = (await getFullTest(user, testId))!;
    await saveDraft(user, test.task1AttemptId, { draftText: "Task one answer.", timeUsedSec: 1100 });
    await saveDraft(user, test.task2AttemptId, { draftText: "Task two essay.", timeUsedSec: 2300 });
    await submitFullTest(user, testId);

    const mark = (attemptId: string, band: number) =>
      saveEvaluation(user, attemptId, {
        rubricVersion: "test",
        textModel: "m",
        claimCheck: { codeChecks: codeChecks({ text: "x", minWords: 150, timeLimitSec: null, timeUsedSec: null }), claims: [], overview: { present: true, quote: "x" }, keyFeatures: [] },
        criteria: criteria(band),
        taskBand: band,
        capsApplied: [],
      });
    await mark(test.task1AttemptId, 6);
    await mark(test.task2AttemptId, 7);
    const t1 = (await latestEvaluation(user, test.task1AttemptId))!.taskBand;
    const t2 = (await latestEvaluation(user, test.task2AttemptId))!.taskBand;
    assert.equal(fullTestWritingBand(t1, t2), 6.5); // (6 + 14) / 3 = 6.67

    // A re-mark of Task 2 appends a row; the Writing band follows the newest.
    await mark(test.task2AttemptId, 8);
    assert.equal(fullTestWritingBand(t1, (await latestEvaluation(user, test.task2AttemptId))!.taskBand), 7.5); // 22 / 3 = 7.33
  });

  it("is in the account export, and goes with the account", async () => {
    const user = await t.user({ label: "ft-export" });
    const testId = (await createFullTest(user, { task1PromptId: await task1Prompt(user), task2PromptId: await task2Prompt(user) }))!;
    const out = await exportAccount(user);
    assert.deepEqual(
      out?.fullTests.map((r) => (r as { id: string }).id),
      [testId],
    );
    await getDb().execute(sql`delete from users where id = ${user}`);
    assert.equal(await countFor("full_tests", user), 0);
    assert.equal(await countFor("attempts", user), 0);
  });
});
