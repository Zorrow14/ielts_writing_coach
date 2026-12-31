/**
 * A learner's own Task 2 question against a real database: stored unchanged,
 * read back with the confirmed answer key, visible and usable only by its
 * owner, listed in history like any other, and never fed to the generator.
 * Skips without DATABASE_URL; disposable branch only.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { createFullTest } from "../../lib/db/full-tests";
import { listHistory } from "../../lib/db/history";
import {
  createAttempt,
  createRewrite,
  getAttempt,
  getPrompt,
  insertTask1Prompt,
  insertTask2Prompt,
  recentTopics,
} from "../../lib/db/writing";
import { customAnswerKey, customTopic } from "../../lib/task2/custom";
import { keyFeatures, task1Question } from "../../lib/task1/spec";
import { createTracker, skip } from "./helpers";
import { LINE } from "../unit/task1-fixtures";

const t = createTracker();
after(async () => {
  if (!skip) await t.cleanup();
});

const LIMITS = { task1: 1200, task2: 2400 };

/** Everything a tidy-up would touch: edges, single and triple line breaks, tabs, HTML, quotes, an emoji. */
const TEXT =
  "  Some people say  “cars” should be banned;\nothers <b>don't</b> agree & drive.\n\n\n\tDiscuss both views \\ and give your own opinion. 🚗\n ";
const PARTS = ["Discuss banning cars", "Discuss allowing cars", "Give your own opinion"];

const custom = (userId: string, positionRequired = true) =>
  insertTask2Prompt(userId, {
    subtype: "discussion",
    topic: customTopic(TEXT, "discussion"),
    questionText: TEXT,
    answerKey: customAnswerKey({ parts: PARTS, positionRequired }),
  });

describe("a custom Task 2 question", { skip }, () => {
  it("is stored exactly as pasted, with the confirmed answer key", async () => {
    const user = await t.user({ label: "cq" });
    const prompt = await getPrompt(user, await custom(user, false));
    assert.equal(prompt?.questionText, TEXT);
    assert.equal(prompt?.taskType, "task2");
    assert.equal(prompt?.subtype, "discussion");
    assert.deepEqual(prompt?.answerKey, {
      parts: PARTS.map((text, i) => ({ id: `q${i + 1}`, text })),
      positionRequired: false,
      origin: "custom",
    });
  });

  it("another user can neither read it nor use it", async () => {
    const owner = await t.user({ label: "cq-owner" });
    const other = await t.user({ label: "cq-other" });
    const promptId = await custom(owner);
    assert.equal(await getPrompt(other, promptId), null);
    assert.equal(await createAttempt(other, { promptId, mode: "practice", timeLimits: LIMITS }), null);
    const task1 = await insertTask1Prompt(other, {
      subtype: "line",
      topic: "Water use",
      questionText: task1Question("The graph shows water use."),
      specs: [LINE],
      answerKey: { keyFeatures: keyFeatures([LINE]) },
    });
    assert.equal(await createFullTest(other, { task1PromptId: task1, task2PromptId: promptId }), null);
    const attemptId = await createAttempt(owner, { promptId, mode: "practice", timeLimits: LIMITS });
    assert.ok(attemptId, "the owner can use it");
    assert.equal(await getAttempt(other, attemptId), null);
    assert.equal(await createRewrite(other, { sourceAttemptId: attemptId, timeLimits: LIMITS }), null);
    assert.equal((await listHistory(other, { filter: "all", page: 1 })).rows.length, 0);
  });

  it("is in its owner's history under its own first words, with the Task 2 clock", async () => {
    const user = await t.user({ label: "cq-hist" });
    const attemptId = await createAttempt(user, { promptId: await custom(user), mode: "exam", timeLimits: LIMITS });
    assert.ok(attemptId);
    assert.equal((await getAttempt(user, attemptId))?.timeLimitSec, LIMITS.task2);
    const { rows } = await listHistory(user, { filter: "task2", page: 1 });
    assert.deepEqual(rows.map((r) => r.id), [attemptId]);
    assert.match(rows[0].topic ?? "", /^Some people say “cars” should be banned/);
  });

  it("its title is not among the topics sent to the question generator; a generated one still is", async () => {
    const user = await t.user({ label: "cq-topics" });
    await custom(user);
    await insertTask2Prompt(user, {
      subtype: "opinion",
      topic: "Homework",
      questionText: "q",
      answerKey: { parts: [{ id: "q1", text: "p" }], positionRequired: true },
    });
    assert.deepEqual(await recentTopics(user, "task2"), ["Homework"]);
  });
});
