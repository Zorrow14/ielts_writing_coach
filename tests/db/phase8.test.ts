/**
 * Phase 8 done-when, against a real database:
 *   - a test user opens a past attempt, re-marks it and gets a second
 *     evaluation next to the first (the first unchanged);
 *   - re-coaching for a different target band changes no criterion band;
 *   - the user deletes the attempt, and the delete cascades;
 *   - a second user can neither see nor act on the first user's attempts;
 *   - daily limits hold for a non-admin user: re-marks and re-coaches share
 *     the "mark" counter with first markings, and an admin is not refused.
 * The model is not called: the database functions the routes use are, with
 * fixed scores standing in for Gemini's. The routes' order of checks is pinned
 * by tests/structure/phase8.test.ts and stage4-limits-admin.test.ts.
 * Skips without DATABASE_URL; disposable branch only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { createFullTest, getFullTest, submitFullTest } from "../../lib/db/full-tests";
import { deleteAttempt, listHistory } from "../../lib/db/history";
import {
  claimCoaching,
  claimReanalysis,
  createAttempt,
  createRewrite,
  evaluationsFor,
  getAttempt,
  insertTask1Prompt,
  insertTask2Prompt,
  latestEvaluation,
  releaseMarking,
  saveCoaching,
  saveDraft,
  saveEvaluation,
  saveRecoach,
  submitAttempt,
} from "../../lib/db/writing";
import { codeChecks } from "../../lib/marking/bands";
import type { CoachingOutput, StoredCriteria } from "../../lib/marking/shapes";
import { consumeDailyAllowanceAt, type CapResult } from "../../lib/rate-limit";
import { keyFeatures, task1Question } from "../../lib/task1/spec";
import { buildTask2 } from "../../lib/task2/spec";
import { createTracker, skip } from "./helpers";
import { LINE } from "../unit/task1-fixtures";

const t = createTracker();
const gkeys: string[] = [];
after(async () => {
  if (skip) return;
  await t.cleanup();
  for (const k of gkeys) await getDb().execute(sql`delete from limit_buckets where key_hash = ${k}`);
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

function marking(text: string, crit: StoredCriteria, taskBand: number, rubricVersion = "test-rubric") {
  return {
    rubricVersion,
    textModel: "fake-model",
    claimCheck: {
      codeChecks: codeChecks({ text, minWords: 150, timeLimitSec: 1200, timeUsedSec: 60 }),
      claims: [],
      overview: { present: true, quote: "o" },
      keyFeatures: [],
    },
    criteria: crit,
    taskBand,
    capsApplied: [],
  };
}

function coaching(target: string, corrections: CoachingOutput["corrections"]): CoachingOutput {
  return {
    topFixes: [`Fix for ${target}`],
    corrections,
    paragraphRewrite: { original: "a", rewritten: `b at ${target}` },
    vocabulary: [{ phrase: `phrase ${target}`, meaning: "m", example: "e" }],
    modelAnswer: `Model at ${target}.`,
  };
}

/** A submitted attempt, marked once and coached at 7.0. */
async function markedAttempt(userId: string, promptId: string, text = "An answer about water use.") {
  const attemptId = await createAttempt(userId, { promptId, mode: "practice", timeLimits: LIMITS });
  assert.ok(attemptId);
  await saveDraft(userId, attemptId, { draftText: text, timeUsedSec: 60 });
  assert.equal(await submitAttempt(userId, attemptId, { finalText: text, wordCount: 5, timeUsedSec: 60 }), "submitted");
  const evaluationId = await saveEvaluation(userId, attemptId, marking(text, criteria(6, 6, 6, 6), 6));
  assert.ok(evaluationId);
  assert.ok(await claimCoaching(userId, evaluationId));
  await saveCoaching(userId, {
    evaluationId,
    attemptId,
    targetBand: "7.0",
    model: "fake-model",
    coaching: coaching("7.0", [{ original: "childs", correction: "children", category: "word_form", reason: "r" }]),
  });
  return { attemptId, evaluationId };
}

async function count(table: "evaluations" | "mistakes", attemptId: string): Promise<number> {
  const r = await getDb().execute(sql`select count(*)::int as n from ${sql.identifier(table)} where attempt_id = ${attemptId}`);
  return (r.rows[0] as { n: number }).n;
}

describe("Phase 8: history lists the user's own attempts", { skip }, () => {
  it("newest first, with task, word count, latest band and number of evaluations, filtered and paged", async () => {
    const user = await t.user({ label: "p8-list" });
    const p1 = await task1Prompt(user);
    const p2 = await task2Prompt(user);
    const a = await markedAttempt(user, p1);
    const b = await markedAttempt(user, p2);
    // A re-mark on the first: two evaluations, the newer band shown.
    assert.ok(await claimReanalysis(user, a.attemptId));
    assert.ok(await saveEvaluation(user, a.attemptId, marking("x", criteria(7, 7, 7, 7), 7)));
    const draft = await createAttempt(user, { promptId: p1, mode: "exam", timeLimits: LIMITS });
    assert.ok(draft);
    const testId = await createFullTest(user, { task1PromptId: p1, task2PromptId: p2 });
    assert.ok(testId);
    const test = await getFullTest(user, testId);
    assert.ok(test);

    const all = await listHistory(user, { filter: "all", page: 1 });
    assert.equal(all.total, 5);
    assert.deepEqual(
      all.rows.map((r) => r.id),
      [...all.rows].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || (y.id > x.id ? 1 : -1)).map((r) => r.id),
      "newest first",
    );
    const rowA = all.rows.find((r) => r.id === a.attemptId);
    assert.equal(rowA?.taskType, "task1");
    assert.equal(rowA?.evaluationCount, 2);
    assert.equal(rowA?.taskBand, 7, "the newest evaluation's band");
    assert.equal(rowA?.wordCount, 5);
    assert.equal(rowA?.fullTestId, null);
    const rowDraft = all.rows.find((r) => r.id === draft);
    assert.equal(rowDraft?.taskBand, null);
    assert.equal(rowDraft?.evaluationCount, 0);

    const t1 = await listHistory(user, { filter: "task1", page: 1 });
    assert.equal(t1.total, 3, "two Task 1 attempts plus the full test's Task 1");
    assert.ok(t1.rows.every((r) => r.taskType === "task1"));
    const t2 = await listHistory(user, { filter: "task2", page: 1 });
    assert.equal(t2.total, 2);
    const tests = await listHistory(user, { filter: "test", page: 1 });
    assert.equal(tests.total, 2);
    assert.ok(tests.rows.every((r) => r.fullTestId === test.id));
    assert.ok(tests.rows.some((r) => r.id === test.task1AttemptId));

    const page1 = await listHistory(user, { filter: "all", page: 1, pageSize: 2 });
    const page3 = await listHistory(user, { filter: "all", page: 3, pageSize: 2 });
    const page4 = await listHistory(user, { filter: "all", page: 4, pageSize: 2 });
    assert.equal(page1.rows.length, 2);
    assert.equal(page3.rows.length, 1);
    assert.equal(page4.rows.length, 0);
    assert.equal(page4.total, 5);
    assert.deepEqual(page1.rows.map((r) => r.id), all.rows.slice(0, 2).map((r) => r.id));
    assert.ok(b);
  });
});

describe("Phase 8: re-mark and re-coach", { skip }, () => {
  it("a re-mark inserts a second evaluation and leaves the first exactly as it was", async () => {
    const user = await t.user({ label: "p8-remark" });
    const { attemptId, evaluationId } = await markedAttempt(user, await task1Prompt(user));
    const [first] = await evaluationsFor(user, attemptId);

    // The claim takes only a marked attempt that no request holds.
    const claimed = await claimReanalysis(user, attemptId);
    assert.ok(claimed);
    assert.equal(claimed.finalText, "An answer about water use.", "re-marking reads the saved final_text");
    assert.equal(await claimReanalysis(user, attemptId), null, "a double click cannot spend twice");
    const secondId = await saveEvaluation(user, attemptId, marking("x", criteria(7, 6, 7, 6), 6.5, "test-rubric-2"));
    assert.ok(secondId);

    const list = await evaluationsFor(user, attemptId);
    assert.deepEqual(list.map((e) => e.id), [evaluationId, secondId], "oldest first");
    assert.deepEqual(list[0], first, "the first evaluation is unchanged");
    assert.equal(list[1].rubricVersion, "test-rubric-2");
    assert.equal(list[1].textModel, "fake-model");
    assert.equal(list[1].coaching.status, "pending", "the page then runs pass 3 for it");
    const attempt = await getAttempt(user, attemptId);
    assert.equal(attempt?.status, "marked");
    assert.equal(attempt?.markingStartedAt, null, "saving clears the claim");
    assert.equal((await latestEvaluation(user, attemptId))?.id, secondId);

    // A failed re-mark (released) leaves the answer marked and claimable.
    assert.ok(await claimReanalysis(user, attemptId));
    await releaseMarking(user, attemptId, false);
    assert.equal((await getAttempt(user, attemptId))?.status, "marked");
    assert.ok(await claimReanalysis(user, attemptId));
    await releaseMarking(user, attemptId, false);

    // Drafts and unmarked answers are not re-marked.
    const draft = await createAttempt(user, { promptId: (await getAttempt(user, attemptId))!.promptId, mode: "practice", timeLimits: LIMITS });
    assert.equal(await claimReanalysis(user, draft!), null);
  });

  it("re-coaching for a different target band changes no criterion band", async () => {
    const user = await t.user({ label: "p8-recoach" });
    const { attemptId } = await markedAttempt(user, await task2Prompt(user));
    // Re-mark first, so the re-coach copies the newest evaluation, not the first.
    assert.ok(await claimReanalysis(user, attemptId));
    const remarkId = await saveEvaluation(user, attemptId, marking("x", criteria(5.5, 7, 6.5, 6), 6.5));
    assert.ok(remarkId && (await claimCoaching(user, remarkId)));
    await saveCoaching(user, {
      evaluationId: remarkId,
      attemptId,
      targetBand: "7.0",
      model: "fake-model",
      coaching: coaching("7.0", [{ original: "a homework", correction: "homework", category: "countability", reason: "r" }]),
    });
    const source = await latestEvaluation(user, attemptId);
    assert.ok(source && source.id === remarkId);

    for (const target of ["8.0", "9.0", "7.5"]) {
      assert.ok(await claimReanalysis(user, attemptId));
      const before = await latestEvaluation(user, attemptId);
      assert.ok(before);
      const id = await saveRecoach(user, {
        sourceEvaluationId: before.id,
        attemptId,
        targetBand: target,
        model: "fake-coach",
        coaching: coaching(target, [{ original: "childs", correction: "children", category: "word_form", reason: "r" }]),
      });
      assert.ok(id);
      const after = await latestEvaluation(user, attemptId);
      assert.ok(after && after.id === id);
      assert.deepEqual(after.criteria, source.criteria, `criterion bands unchanged at ${target}`);
      assert.equal(after.taskBand, source.taskBand, `task band unchanged at ${target}`);
      assert.equal(after.rubricVersion, source.rubricVersion);
      assert.equal(after.textModel, source.textModel, "the scoring model is the source's");
      assert.equal(after.coaching.status === "ready" && after.coaching.targetBand, target);
      assert.equal(after.coaching.status === "ready" && after.coaching.model, "fake-coach");
      assert.equal(after.coaching.status === "ready" && after.coaching.modelAnswer, `Model at ${target}.`);
      assert.equal((await getAttempt(user, attemptId))?.targetBand, target);
    }
    const all = await evaluationsFor(user, attemptId);
    assert.equal(all.length, 5, "first marking, re-mark, three re-coaches");
    for (const e of all.slice(1)) assert.deepEqual(e.criteria, source.criteria);
    assert.equal(all[0].taskBand, 6, "the first marking keeps its own scores");
    assert.equal(await count("mistakes", attemptId), 1, "this answer's mistakes follow the newest coaching");
  });

  it("a new attempt from a past one copies the text and leaves the old attempt untouched", async () => {
    const user = await t.user({ label: "p8-copy" });
    const { attemptId } = await markedAttempt(user, await task1Prompt(user));
    const before = await getAttempt(user, attemptId);
    const beforeEvals = await evaluationsFor(user, attemptId);
    const copy = await createRewrite(user, { sourceAttemptId: attemptId, timeLimits: LIMITS });
    assert.ok(copy && copy !== attemptId);
    const fresh = await getAttempt(user, copy);
    assert.equal(fresh?.draftText, before?.finalText);
    assert.equal(fresh?.status, "drafting");
    assert.equal(fresh?.finalText, null);
    assert.deepEqual(await getAttempt(user, attemptId), before);
    assert.deepEqual(await evaluationsFor(user, attemptId), beforeEvals);
  });
});

describe("Phase 8: delete", { skip }, () => {
  it("deletes the attempt with its evaluations and mistakes; vocabulary stays, unlinked", async () => {
    const user = await t.user({ label: "p8-delete" });
    const { attemptId } = await markedAttempt(user, await task1Prompt(user));
    assert.ok(await claimReanalysis(user, attemptId));
    assert.ok(await saveEvaluation(user, attemptId, marking("x", criteria(6, 6, 6, 6), 6)));
    assert.equal(await count("evaluations", attemptId), 2);
    assert.equal(await count("mistakes", attemptId), 1);

    assert.equal(await deleteAttempt(user, attemptId), true);
    assert.equal(await getAttempt(user, attemptId), null);
    assert.equal(await count("evaluations", attemptId), 0, "evaluations cascade");
    assert.equal(await count("mistakes", attemptId), 0, "mistakes cascade");
    const vocab = await getDb().execute(sql`select source_attempt_id from vocab_notebook where user_id = ${user}`);
    assert.equal(vocab.rows.length, 1, "the saved phrase stays");
    assert.equal((vocab.rows[0] as { source_attempt_id: string | null }).source_attempt_id, null);
    assert.equal(await deleteAttempt(user, attemptId), false, "already gone");
    assert.equal((await listHistory(user, { filter: "all", page: 1 })).total, 0);
  });

  it("deleting one task of a full test deletes the full test; the other task stays", async () => {
    const user = await t.user({ label: "p8-delete-test" });
    const testId = await createFullTest(user, {
      task1PromptId: await task1Prompt(user),
      task2PromptId: await task2Prompt(user),
    });
    assert.ok(testId);
    const test = await getFullTest(user, testId);
    assert.ok(test);
    assert.ok(await submitFullTest(user, test.id));
    assert.equal(await deleteAttempt(user, test.task1AttemptId), true);
    assert.equal(await getFullTest(user, test.id), null);
    assert.ok(await getAttempt(user, test.task2AttemptId));
    const left = await listHistory(user, { filter: "all", page: 1 });
    assert.deepEqual(left.rows.map((r) => [r.id, r.fullTestId]), [[test.task2AttemptId, null]]);
  });
});

describe("Phase 8: a second user can neither see nor act on the first user's attempts", { skip }, () => {
  it("every read, re-mark, re-coach, copy and delete is refused or empty", async () => {
    const owner = await t.user({ label: "p8-owner" });
    const other = await t.user({ label: "p8-other" });
    const { attemptId, evaluationId } = await markedAttempt(owner, await task1Prompt(owner));
    const before = await evaluationsFor(owner, attemptId);

    // See
    assert.equal(await getAttempt(other, attemptId), null);
    assert.deepEqual(await evaluationsFor(other, attemptId), []);
    assert.equal(await latestEvaluation(other, attemptId), null);
    assert.equal((await listHistory(other, { filter: "all", page: 1 })).total, 0);
    for (const filter of ["task1", "task2", "test"] as const) {
      assert.equal((await listHistory(other, { filter, page: 1 })).total, 0);
    }

    // Act
    assert.equal(await claimReanalysis(other, attemptId), null, "no re-analysis claim");
    assert.equal(await saveEvaluation(other, attemptId, marking("x", criteria(9, 9, 9, 9), 9)), null, "no re-mark row");
    assert.equal(
      await saveRecoach(other, {
        sourceEvaluationId: evaluationId,
        attemptId,
        targetBand: "9.0",
        model: "fake",
        coaching: coaching("9.0", [{ original: "x", correction: "y", category: "article", reason: "r" }]),
      }),
      null,
      "no re-coach row",
    );
    assert.equal(await createRewrite(other, { sourceAttemptId: attemptId, timeLimits: LIMITS }), null, "no copy");
    assert.equal(await deleteAttempt(other, attemptId), false, "no delete");

    // Nothing changed for the owner.
    assert.deepEqual(await evaluationsFor(owner, attemptId), before);
    const attempt = await getAttempt(owner, attemptId);
    assert.equal(attempt?.status, "marked");
    assert.equal(attempt?.markingStartedAt, null);
    assert.equal(attempt?.targetBand, "7.0");
    assert.equal(await count("mistakes", attemptId), 1);
    const leaked = await getDb().execute(sql`select count(*)::int as n from vocab_notebook where user_id = ${other}`);
    assert.equal((leaked.rows[0] as { n: number }).n, 0);
  });
});

describe("Phase 8: daily limits hold for a non-admin user", { skip }, () => {
  /** Yesterday, mid-day: a window no live request uses; a new minute per call, so the burst cap never decides. */
  const base = Math.floor((Date.now() - 86_400_000) / 86_400_000) * 86_400_000 + 12 * 3_600_000;
  const minute = (n: number) => new Date(base + n * 60_000 + 30_000);
  const big = 100_000;
  const outcome = (r: CapResult) => (r.allowed ? "ok" : r.limit);
  function caps(role: "user" | "admin") {
    const globalKey = `test-${randomUUID()}`;
    gkeys.push(globalKey);
    return { role, globalKey, userMarkCap: 3, userVisualCap: big, globalMarkCap: big, globalRequestCap: big };
  }

  it("a first marking, a re-mark and a re-coach share the mark cap; the fourth is refused", async () => {
    const user = await t.user({ label: "p8-limit" });
    const opts = caps("user");
    const seen: string[] = [];
    // mark, remark, retarget: each route spends consumeDailyAllowance(userId, "mark", ...).
    for (let i = 0; i < 5; i += 1) seen.push(outcome(await consumeDailyAllowanceAt(minute(i), user, "mark", opts)));
    assert.deepEqual(seen, ["ok", "ok", "ok", "marks", "marks"]);
    const last = await consumeDailyAllowanceAt(minute(9), user, "mark", opts);
    assert.equal(last.allowed, false);
    assert.ok(!last.allowed && /\S/.test(last.message), "the refusal explains itself");
  });

  it("an admin with the same counters is not refused", async () => {
    // The role is a parameter, so no admin row is created (account-admin.test.ts owns those).
    const admin = await t.user({ label: "p8-admin" });
    const opts = caps("admin");
    const seen: string[] = [];
    for (let i = 0; i < 5; i += 1) seen.push(outcome(await consumeDailyAllowanceAt(minute(i), admin, "mark", opts)));
    assert.deepEqual(seen, ["ok", "ok", "ok", "ok", "ok"]);
  });
});
