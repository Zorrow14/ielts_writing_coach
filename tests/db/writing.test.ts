/**
 * lib/db/writing.ts against a real database: ownership, the draft/submit
 * transitions, the marking and coaching claims, and the coaching batch that
 * feeds mistakes and the vocabulary notebook. Skips without DATABASE_URL;
 * disposable branch only.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import {
  claimCoaching,
  claimMarking,
  createAttempt,
  getAttempt,
  getPrompt,
  insertTask1Prompt,
  latestEvaluation,
  recentAttempts,
  recentTopics,
  releaseCoaching,
  releaseMarking,
  saveCoaching,
  saveDraft,
  saveEvaluation,
  submitAttempt,
} from "../../lib/db/writing";
import { codeChecks } from "../../lib/marking/bands";
import type { StoredClaimCheck, StoredCriteria } from "../../lib/marking/shapes";
import { keyFeatures, task1Question } from "../../lib/task1/spec";
import { createTracker, skip } from "./helpers";
import { LINE } from "../unit/task1-fixtures";

const t = createTracker();
after(async () => {
  if (!skip) await t.cleanup();
});

const LIMITS = { task1: 1200, task2: 2400 };
const criterion = { band: 6, modelBand: 6, evidence: ["x"], whyNotNextBand: "y" };
const CRITERIA: StoredCriteria = {
  task_achievement: criterion,
  coherence_cohesion: criterion,
  lexical_resource: criterion,
  grammatical_range_accuracy: criterion,
};

async function newPrompt(userId: string, topic = "Water use") {
  return insertTask1Prompt(userId, {
    subtype: "line",
    topic,
    questionText: task1Question("The graph shows water use."),
    specs: [LINE],
    answerKey: { keyFeatures: keyFeatures([LINE]) },
  });
}

async function submitted(userId: string) {
  const promptId = await newPrompt(userId);
  const attemptId = (await createAttempt(userId, { promptId, mode: "practice", timeLimits: LIMITS }))!;
  await submitAttempt(userId, attemptId, { finalText: "An answer.", wordCount: 2, timeUsedSec: 60 });
  return { promptId, attemptId };
}

describe("prompts and attempts belong to their user", { skip }, () => {
  it("another user can neither read a prompt nor start an attempt on it", async () => {
    const owner = await t.user({ label: "owner" });
    const other = await t.user({ label: "other" });
    const promptId = await newPrompt(owner, "Owned topic");

    assert.ok(await getPrompt(owner, promptId));
    assert.equal(await getPrompt(other, promptId), null);
    assert.equal(await createAttempt(other, { promptId, mode: "practice", timeLimits: LIMITS }), null);
    assert.deepEqual(await recentTopics(owner), ["Owned topic"]);
    assert.deepEqual(await recentTopics(other), []);
  });

  it("a library prompt (user_id null) is readable and usable by everyone", async () => {
    const user = await t.user({ label: "lib" });
    const result = await getDb().execute(sql`
      insert into prompts (user_id, task_type, subtype, topic, question_text, visual_spec, answer_key)
      values (null, 'task1', 'line', 'Library test', 'Q', ${JSON.stringify([LINE])}::jsonb, '{}'::jsonb)
      returning id
    `);
    const libraryId = (result.rows[0] as { id: string }).id;
    try {
      assert.ok(await getPrompt(user, libraryId));
      const attemptId = await createAttempt(user, { promptId: libraryId, mode: "exam", timeLimits: LIMITS });
      assert.ok(attemptId);
      await getDb().execute(sql`delete from attempts where id = ${attemptId}`);
    } finally {
      await getDb().execute(sql`delete from prompts where id = ${libraryId}`);
    }
  });

  it("an attempt copies the user's target band and starts drafting", async () => {
    const user = await t.user({ label: "band" });
    await getDb().execute(sql`update users set target_band = 8.0 where id = ${user}`);
    const promptId = await newPrompt(user);
    const attemptId = (await createAttempt(user, { promptId, mode: "exam", timeLimits: LIMITS }))!;
    const attempt = await getAttempt(user, attemptId);
    assert.equal(attempt?.targetBand, "8.0");
    assert.equal(attempt?.status, "drafting");
    assert.equal(attempt?.mode, "exam");
  });
});

describe("draft, submit", { skip }, () => {
  it("autosaves while drafting, submits once, then refuses further drafts", async () => {
    const user = await t.user({ label: "draft" });
    const other = await t.user({ label: "draft-other" });
    const promptId = await newPrompt(user);
    const attemptId = (await createAttempt(user, { promptId, mode: "practice", timeLimits: LIMITS }))!;

    assert.equal(await saveDraft(other, attemptId, { draftText: "hijack", timeUsedSec: 1 }), false);
    assert.equal(await saveDraft(user, attemptId, { draftText: "first words", timeUsedSec: 30 }), true);
    assert.equal((await getAttempt(user, attemptId))?.draftText, "first words");

    assert.equal(await submitAttempt(other, attemptId, { finalText: "x", wordCount: 1, timeUsedSec: 1 }), "missing");
    assert.equal(await submitAttempt(user, attemptId, { finalText: "Final text.", wordCount: 2, timeUsedSec: 90 }), "submitted");
    assert.equal(await submitAttempt(user, attemptId, { finalText: "Again.", wordCount: 1, timeUsedSec: 95 }), "already");
    assert.equal(await saveDraft(user, attemptId, { draftText: "late", timeUsedSec: 99 }), false);

    const attempt = await getAttempt(user, attemptId);
    assert.equal(attempt?.status, "submitted");
    assert.equal(attempt?.finalText, "Final text.");
    assert.equal(attempt?.wordCount, 2);
  });
});

describe("the marking claim", { skip }, () => {
  it("only one of two parallel claims wins, and only on a submitted attempt", async () => {
    const user = await t.user({ label: "claim" });
    const promptId = await newPrompt(user);
    const drafting = (await createAttempt(user, { promptId, mode: "practice", timeLimits: LIMITS }))!;
    assert.equal(await claimMarking(user, drafting), null);

    const { attemptId } = await submitted(user);
    const results = await Promise.all([claimMarking(user, attemptId), claimMarking(user, attemptId)]);
    assert.equal(results.filter(Boolean).length, 1);

    await releaseMarking(user, attemptId, true);
    assert.equal((await getAttempt(user, attemptId))?.status, "failed");
    assert.ok(await claimMarking(user, attemptId), "a failed attempt can be claimed again");
  });

  it("an abandoned claim expires", async () => {
    const user = await t.user({ label: "stale" });
    const { attemptId } = await submitted(user);
    assert.ok(await claimMarking(user, attemptId));
    assert.equal(await claimMarking(user, attemptId), null);
    await getDb().execute(sql`update attempts set marking_started_at = now() - interval '5 minutes' where id = ${attemptId}`);
    assert.ok(await claimMarking(user, attemptId));
  });

  it("another user cannot claim", async () => {
    const user = await t.user({ label: "mine" });
    const other = await t.user({ label: "theirs" });
    const { attemptId } = await submitted(user);
    assert.equal(await claimMarking(other, attemptId), null);
  });
});

describe("evaluations and coaching", { skip }, () => {
  it("saving an evaluation marks the attempt; coaching runs once and feeds mistakes and vocabulary", async () => {
    const user = await t.user({ label: "eval" });
    const { attemptId } = await submitted(user);
    assert.ok(await claimMarking(user, attemptId));

    const evaluationId = await saveEvaluation(user, attemptId, {
      rubricVersion: "test",
      textModel: "fake",
      claimCheck: {
        codeChecks: codeChecks({ text: "An answer.", minWords: 150, timeLimitSec: 1200, timeUsedSec: 60 }),
        claims: [{ quote: "q", verdict: "wrong_figure", explanation: "e" }],
        overview: { present: false, quote: "" },
        keyFeatures: [],
      },
      criteria: CRITERIA,
      taskBand: 6,
      capsApplied: [],
    });
    assert.ok(evaluationId);
    const attempt = await getAttempt(user, attemptId);
    assert.equal(attempt?.status, "marked");
    assert.equal(attempt?.markingStartedAt, null);

    const evaluation = await latestEvaluation(user, attemptId);
    assert.equal(evaluation?.taskBand, 6);
    assert.equal(evaluation?.coaching.status, "pending");
    assert.equal((evaluation?.claimCheck as StoredClaimCheck).claims[0].verdict, "wrong_figure");

    const [first, second] = await Promise.all([claimCoaching(user, evaluationId!), claimCoaching(user, evaluationId!)]);
    assert.equal([first, second].filter(Boolean).length, 1);

    await releaseCoaching(user, evaluationId!);
    assert.equal((await latestEvaluation(user, attemptId))?.coaching.status, "pending");
    assert.ok(await claimCoaching(user, evaluationId!));

    await saveCoaching(user, {
      evaluationId: evaluationId!,
      attemptId,
      targetBand: "7.0",
      model: "fake",
      coaching: {
        topFixes: ["Fix"],
        corrections: [{ original: "An answer", correction: "The answer", category: "article", reason: "r" }],
        paragraphRewrite: { original: "a", rewritten: "b" },
        vocabulary: [{ phrase: "rose steadily", meaning: "m", example: "e" }],
        modelAnswer: "Model.",
      },
    });
    const done = await latestEvaluation(user, attemptId);
    assert.equal(done?.coaching.status, "ready");
    assert.equal(await claimCoaching(user, evaluationId!), false, "ready coaching cannot be claimed again");

    const counts = await getDb().execute(sql`
      select (select count(*) from mistakes where user_id = ${user} and attempt_id = ${attemptId})::int as m,
             (select count(*) from vocab_notebook where user_id = ${user} and source_attempt_id = ${attemptId})::int as v
    `);
    assert.deepEqual(counts.rows[0], { m: 1, v: 1 });

    const recent = await recentAttempts(user);
    assert.equal(recent[0].id, attemptId);
    assert.equal(recent[0].taskBand, 6);
  });

  it("another user sees no evaluation and cannot claim its coaching", async () => {
    const user = await t.user({ label: "eval2" });
    const other = await t.user({ label: "eval2-other" });
    const { attemptId } = await submitted(user);
    await claimMarking(user, attemptId);
    const evaluationId = await saveEvaluation(user, attemptId, {
      rubricVersion: "test",
      textModel: "fake",
      claimCheck: {
        codeChecks: codeChecks({ text: "x", minWords: 150, timeLimitSec: null, timeUsedSec: null }),
        claims: [],
        overview: { present: true, quote: "o" },
        keyFeatures: [],
      },
      criteria: CRITERIA,
      taskBand: 6,
      capsApplied: [],
    });
    assert.equal(await latestEvaluation(other, attemptId), null);
    assert.equal(await claimCoaching(other, evaluationId!), false);
    assert.equal(await saveEvaluation(other, attemptId, {
      rubricVersion: "x",
      textModel: "x",
      claimCheck: {
        codeChecks: codeChecks({ text: "x", minWords: 150, timeLimitSec: null, timeUsedSec: null }),
        claims: [],
        overview: { present: true, quote: "o" },
        keyFeatures: [],
      },
      criteria: CRITERIA,
      taskBand: 6,
      capsApplied: [],
    }), null);
  });
});
