/**
 * Task 2 (Phase 4): the question generator (fixed template, parts checklist,
 * validation and repairs) and the marker (evidence against the parts, caps
 * applied by code, target-blind scoring, coaching with a 250-word model
 * answer). Gemini is scripted; nothing here touches the network.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TASK2_SUBTYPES } from "../../lib/db/schema";
import { applyTask2Caps, criterionLabels, TASK2_TR_CAP } from "../../lib/marking/bands";
import { TASK2_RUBRIC, TASK2_RUBRIC_VERSION, TASK1_RUBRIC } from "../../lib/marking/rubric";
import type { StoredCriteria } from "../../lib/marking/shapes";
import {
  coachTask2,
  markTask2,
  mergeParts,
  TASK2_MODEL_ANSWER_MIN_WORDS,
  task2EvidencePrompt,
} from "../../lib/marking/task2";
import { MAX_REPAIRS, VisualRejectedError } from "../../lib/task1/repair";
import { generateTask2 } from "../../lib/task2/generator";
import {
  buildTask2,
  positionRequired,
  TASK2_MIN_WORDS,
  TASK2_REASONS,
  TASK2_TYPES,
  task2Parts,
  validateTask2,
  type Task2Content,
  type Task2Type,
} from "../../lib/task2/spec";

function scripted(replies: unknown[]) {
  const calls: Array<{ systemInstruction: string; prompt: string }> = [];
  const generate = async (options: { systemInstruction: string; prompt: string }) => {
    calls.push({ systemInstruction: options.systemInstruction, prompt: options.prompt });
    return { data: replies[Math.min(calls.length - 1, replies.length - 1)], model: "fake-model" };
  };
  return { calls, generate: generate as never };
}

const empty = { viewA: "", viewB: "", questions: [] as string[] };

const CONTENT: Record<Task2Type, Task2Content> = {
  opinion: {
    topic: "Homework in primary schools",
    statement: "Young children should not be given homework, because their time after school is better spent on play and family life.",
    ...empty,
  },
  discussion: {
    topic: "Paying for higher education",
    statement:
      "Some people believe that university education should be free for every student, while others argue that students should pay for their own degrees.",
    viewA: "university education should be free for every student",
    viewB: "students should pay for their own degrees.",
    questions: [],
  },
  "advantages-disadvantages": {
    topic: "Shopping without cash",
    statement: "In many countries, people now pay for almost everything with cards or phones, and some shops no longer accept cash.",
    ...empty,
  },
  "problem-solution": {
    topic: "Loneliness in large cities",
    statement: "Many people who live in large cities say that they feel lonely, even though they are surrounded by others.",
    viewA: "",
    viewB: "",
    questions: ["What are the main causes of this problem?", "What measures could be taken to reduce it?"],
  },
  "two-part": {
    topic: "Older people returning to study",
    statement: "More and more adults over sixty are enrolling in university courses after they retire from work.",
    viewA: "",
    viewB: "",
    questions: ["Why do you think this is happening?", "Is this a positive or negative development?"],
  },
};

describe("Task 2 types", () => {
  it("are exactly the schema's Task 2 subtypes", () => {
    assert.deepEqual([...TASK2_TYPES], [...TASK2_SUBTYPES]);
  });
});

describe("the question is a fixed template around Gemini's statement", () => {
  for (const type of TASK2_TYPES) {
    it(`${type}: valid content builds a question with the fixed lines and a parts checklist`, () => {
      const { question, problems } = buildTask2(type, CONTENT[type]);
      assert.deepEqual(problems, []);
      const paras = question.questionText.split("\n\n");
      assert.equal(paras[0], "Write about the following topic:");
      assert.equal(paras[1], CONTENT[type].statement);
      assert.equal(paras.at(-2), TASK2_REASONS);
      assert.equal(paras.at(-1), `Write at least ${TASK2_MIN_WORDS} words.`);
      assert.ok(question.answerKey.parts.length >= 1);
      assert.deepEqual(
        question.answerKey.parts.map((p) => p.id),
        question.answerKey.parts.map((_, i) => `q${i + 1}`),
      );
      assert.equal(question.answerKey.positionRequired, positionRequired(type));
    });
  }

  it("the instruction line is code's, never the model's, for opinion, discussion and pros and cons", () => {
    assert.match(buildTask2("opinion", CONTENT.opinion).question.questionText, /To what extent do you agree or disagree\?/);
    assert.match(
      buildTask2("discussion", CONTENT.discussion).question.questionText,
      /Discuss both these views and give your own opinion\./,
    );
    assert.match(
      buildTask2("advantages-disadvantages", CONTENT["advantages-disadvantages"]).question.questionText,
      /Do the advantages of this development outweigh the disadvantages\?/,
    );
  });

  it("problem-solution and two-part questions carry Gemini's two questions, and each is a part", () => {
    for (const type of ["problem-solution", "two-part"] as const) {
      const { question } = buildTask2(type, CONTENT[type]);
      for (const q of CONTENT[type].questions) assert.ok(question.questionText.includes(q));
      assert.deepEqual(
        question.answerKey.parts.map((p) => p.text),
        CONTENT[type].questions.map((q) => `Answer: ${q}`),
      );
    }
  });

  it("parts: one for opinion, three for discussion (both views and your opinion), three for pros and cons", () => {
    assert.equal(task2Parts("opinion", empty).length, 1);
    const discussion = task2Parts("discussion", CONTENT.discussion).map((p) => p.text);
    assert.deepEqual(discussion, [
      "Discuss the view that university education should be free for every student",
      "Discuss the view that students should pay for their own degrees",
      "Give your own opinion",
    ]);
    assert.equal(task2Parts("advantages-disadvantages", empty).length, 3);
  });

  it("a position is required for opinion, discussion and pros and cons only", () => {
    assert.deepEqual(
      TASK2_TYPES.filter((t) => positionRequired(t)),
      ["opinion", "discussion", "advantages-disadvantages"],
    );
  });
});

describe("validation sends the problems back for repair", () => {
  it("rejects a statement that is too short, asks a question, or is not one paragraph", () => {
    const p = validateTask2("opinion", { ...CONTENT.opinion, statement: "Homework is bad?" });
    assert.ok(p.some((x) => /statement must be 12 to 70 words/.test(x)));
    assert.ok(p.some((x) => /must not ask a question/.test(x)));
    const two = validateTask2("opinion", { ...CONTENT.opinion, statement: `${CONTENT.opinion.statement}\nA second paragraph.` });
    assert.ok(two.some((x) => /one paragraph/.test(x)));
  });

  it("rejects markdown and a mention of IELTS", () => {
    const p = validateTask2("opinion", { ...CONTENT.opinion, statement: `**Bold** ${CONTENT.opinion.statement}` });
    assert.ok(p.some((x) => /plain text only/.test(x)));
    const q = validateTask2("opinion", { ...CONTENT.opinion, topic: "An IELTS favourite" });
    assert.ok(q.some((x) => /IELTS/.test(x)));
  });

  it("discussion: each view must be a clause of 3 to 15 words, the view itself, and the two must differ", () => {
    const p = validateTask2("discussion", { ...CONTENT.discussion, viewA: "Some people think fees are fair", viewB: "free" });
    assert.ok(p.some((x) => /viewA must be the view itself/.test(x)));
    assert.ok(p.some((x) => /viewB must be 3 to 15 words/.test(x)));
    const same = validateTask2("discussion", { ...CONTENT.discussion, viewB: CONTENT.discussion.viewA });
    assert.ok(same.some((x) => /two different views/.test(x)));
  });

  it("problem-solution and two-part need exactly two real questions, and a problem's second asks for solutions", () => {
    const one = validateTask2("two-part", { ...CONTENT["two-part"], questions: ["Why is this happening?"] });
    assert.ok(one.some((x) => /exactly 2 questions/.test(x)));
    const noMark = validateTask2("two-part", { ...CONTENT["two-part"], questions: ["Why is this happening", "Is it good?"] });
    assert.ok(noMark.some((x) => /ending with a question mark/.test(x)));
    const noSolution = validateTask2("problem-solution", {
      ...CONTENT["problem-solution"],
      questions: ["What are the causes of this problem?", "Who is most affected by it?"],
    });
    assert.ok(noSolution.some((x) => /solutions or measures/.test(x)));
  });
});

describe("generateTask2 uses the shared repair loop", () => {
  it("repairs an invalid reply: the problems go back to Gemini, then the valid one is used", async () => {
    const bad = { ...CONTENT.discussion, viewB: "" };
    const { calls, generate } = scripted([bad, CONTENT.discussion]);
    const out = await generateTask2({ type: "discussion", topic: null, avoidTopics: ["Old topic"] }, { generate, random: () => 0 });
    assert.equal(out.repairs, 1);
    assert.equal(out.model, "fake-model");
    assert.equal(calls.length, 2);
    assert.match(calls[0].prompt, /Do not reuse these recent topics: Old topic/);
    assert.match(calls[1].prompt, /viewB must be 3 to 15 words/);
    assert.equal(out.answerKey.parts.length, 3);
  });

  it("gives up after MAX_REPAIRS with a rejection the route reports", async () => {
    const { calls, generate } = scripted([{ ...CONTENT.opinion, statement: "Too short." }]);
    await assert.rejects(
      generateTask2({ type: "opinion", topic: "Homework", avoidTopics: [] }, { generate, random: () => 0 }),
      VisualRejectedError,
    );
    assert.equal(calls.length, MAX_REPAIRS + 1);
    assert.match(calls[0].prompt, /Topic requested by the learner: Homework/);
  });
});

// ---------------------------------------------------------------------------
// Marking
// ---------------------------------------------------------------------------

const QUESTION = buildTask2("discussion", CONTENT.discussion).question;
const ESSAY = [
  "Whether university should be free is a contested question. I believe that tuition should be free.",
  "Supporters of free education argue that it widens access for poorer students.",
  "In conclusion, free tuition is the fairer system.",
].join("\n\n");

const criterion = (band: number) => ({ band, evidence: ["free tuition", "widens access"], why_not_next_band: "Ideas need more support." });
const SCORES = {
  task_achievement: criterion(7),
  coherence_cohesion: criterion(7),
  lexical_resource: criterion(6),
  grammatical_range_accuracy: criterion(6),
};

function evidence(over: { position?: boolean; parts?: Array<{ id: string; coverage: "full" | "partial" | "none" }> } = {}) {
  return {
    position: over.position === false ? { present: false, quote: "", summary: "" } : { present: true, quote: "I believe that tuition should be free.", summary: "free tuition" },
    mainIdeas: [{ idea: "wider access", quote: "it widens access for poorer students", developed: false }],
    parts: (over.parts ?? [
      { id: "q1", coverage: "full" },
      { id: "q2", coverage: "full" },
      { id: "q3", coverage: "full" },
    ]).map((p) => ({ ...p, quote: p.coverage === "none" ? "" : "free", comment: "ok" })),
  };
}

const input = {
  question: QUESTION.questionText,
  parts: QUESTION.answerKey.parts,
  positionRequired: QUESTION.answerKey.positionRequired,
  essay: ESSAY,
  timeLimitSec: 2400,
  timeUsedSec: 1800,
};

describe("markTask2: the parts checklist is the ground truth", () => {
  it("sends every part to the evidence pass, and scores with the Task 2 rubric, target-blind", async () => {
    const { calls, generate } = scripted([evidence(), SCORES]);
    const result = await markTask2(input, { generate });
    assert.equal(calls.length, 2);
    for (const p of QUESTION.answerKey.parts) assert.ok(calls[0].prompt.includes(`${p.id}: ${p.text}`));
    assert.match(calls[1].prompt, /Task Response \(task_achievement\)/);
    assert.match(calls[1].prompt, /The main parts of the prompt are appropriately addressed/);
    assert.doesNotMatch(calls[1].prompt, /TARGET/i, "the scoring pass never sees the target band");
    assert.doesNotMatch(calls[1].systemInstruction, /target/i);
    assert.equal(result.rubricVersion, TASK2_RUBRIC_VERSION);
    assert.equal(result.claimCheck.kind, "task2");
    assert.equal(result.claimCheck.codeChecks.minWords, TASK2_MIN_WORDS);
    assert.equal(result.claimCheck.codeChecks.underLength, true);
    assert.deepEqual(result.capsApplied, []);
    assert.equal(result.criteria.task_achievement.band, 7);
    assert.equal(result.taskBand, 6.5); // 26 / 4 = 6.5
  });

  it("caps Task Response at 5 when a part of the question is not answered", async () => {
    const { generate } = scripted([
      evidence({ parts: [{ id: "q1", coverage: "full" }, { id: "q2", coverage: "none" }, { id: "q3", coverage: "partial" }] }),
      SCORES,
    ]);
    const result = await markTask2(input, { generate });
    assert.equal(result.criteria.task_achievement.band, TASK2_TR_CAP);
    assert.equal(result.criteria.task_achievement.modelBand, 7);
    assert.deepEqual(result.capsApplied.map((c) => c.code), ["tr_part_missing"]);
    assert.equal(result.taskBand, 6); // 5 + 7 + 6 + 6 = 24 / 4
  });

  it("a partly answered part does not cap", async () => {
    const { generate } = scripted([
      evidence({ parts: [{ id: "q1", coverage: "partial" }, { id: "q2", coverage: "partial" }, { id: "q3", coverage: "full" }] }),
      SCORES,
    ]);
    const result = await markTask2(input, { generate });
    assert.deepEqual(result.capsApplied, []);
  });

  it("a part the model did not report counts as not answered", async () => {
    const { generate } = scripted([evidence({ parts: [{ id: "q1", coverage: "full" }, { id: "q3", coverage: "full" }] }), SCORES]);
    const result = await markTask2(input, { generate });
    assert.equal(result.claimCheck.parts.find((p) => p.id === "q2")?.coverage, "none");
    assert.equal(result.criteria.task_achievement.band, TASK2_TR_CAP);
  });

  it("caps Task Response at 5 with no position when the question asks for one, and not otherwise", async () => {
    const asked = await markTask2(input, { generate: scripted([evidence({ position: false }), SCORES]).generate });
    assert.deepEqual(asked.capsApplied.map((c) => c.code), ["tr_no_position"]);
    assert.equal(asked.criteria.task_achievement.band, TASK2_TR_CAP);

    const twoPart = buildTask2("two-part", CONTENT["two-part"]).question;
    const notAsked = await markTask2(
      { ...input, question: twoPart.questionText, parts: twoPart.answerKey.parts, positionRequired: false },
      { generate: scripted([{ ...evidence({ position: false }), parts: evidence().parts.slice(0, 2) }, SCORES]).generate },
    );
    assert.deepEqual(notAsked.capsApplied, []);
    assert.equal(notAsked.criteria.task_achievement.band, 7);
  });

  it("a band already at or below 5 is not reported as capped", () => {
    const low = { task_achievement: 4, coherence_cohesion: 5, lexical_resource: 5, grammatical_range_accuracy: 5 };
    const { bands, caps } = applyTask2Caps(low, { partsMissed: ["q2"], positionRequired: true, positionPresent: false });
    assert.equal(bands.task_achievement, 4);
    assert.deepEqual(caps, []);
  });

  it("mergeParts keeps the answer key's order and wording", () => {
    const merged = mergeParts(QUESTION.answerKey.parts, [
      { id: "q3", coverage: "full", quote: "x", comment: "c" },
      { id: " q1 ", coverage: "none", quote: "ignored", comment: "missing" },
    ]);
    assert.deepEqual(merged.map((p) => [p.id, p.coverage, p.quote]), [
      ["q1", "none", ""],
      ["q2", "none", ""],
      ["q3", "full", "x"],
    ]);
    assert.equal(merged[0].text, QUESTION.answerKey.parts[0].text);
  });

  it("the evidence prompt carries the question, the parts and the essay", () => {
    const prompt = task2EvidencePrompt(QUESTION.questionText, QUESTION.answerKey.parts, ESSAY);
    assert.ok(prompt.includes(QUESTION.questionText));
    assert.ok(prompt.includes(ESSAY));
  });
});

describe("Task 2 labels and rubric", () => {
  it("calls the first criterion Task Response, stored under the same key as Task 1", () => {
    assert.equal(criterionLabels("task2").task_achievement, "Task Response");
    assert.equal(criterionLabels("task1").task_achievement, "Task Achievement");
  });

  it("only Task Response differs from the Task 1 rubric", () => {
    assert.notDeepEqual(TASK2_RUBRIC.task_achievement, TASK1_RUBRIC.task_achievement);
    assert.equal(TASK2_RUBRIC.task_achievement.length, 9);
    for (const c of ["coherence_cohesion", "lexical_resource", "grammatical_range_accuracy"] as const) {
      assert.deepEqual(TASK2_RUBRIC[c], TASK1_RUBRIC[c]);
    }
  });
});

describe("coachTask2", () => {
  const CRITERIA: StoredCriteria = {
    task_achievement: { band: 6, modelBand: 6, evidence: ["x"], whyNotNextBand: "y" },
    coherence_cohesion: { band: 6, modelBand: 6, evidence: ["x"], whyNotNextBand: "y" },
    lexical_resource: { band: 6, modelBand: 6, evidence: ["x"], whyNotNextBand: "y" },
    grammatical_range_accuracy: { band: 6, modelBand: 6, evidence: ["x"], whyNotNextBand: "y" },
  };
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const coaching = (modelAnswer: string) => ({
    topFixes: ["a", "b", "c"],
    corrections: [{ original: "free tuition", correction: "tuition-free study", category: "word_choice", reason: "r" }],
    paragraphRewrite: { original: "x", rewritten: "y" },
    vocabulary: [{ phrase: "widen access", meaning: "m", example: "e" }],
    modelAnswer,
  });

  it("asks for the target band and every part of the question", async () => {
    const { calls, generate } = scripted([coaching(words(TASK2_MODEL_ANSWER_MIN_WORDS + 20))]);
    const out = await coachTask2(
      { targetBand: "7.5", question: QUESTION.questionText, parts: QUESTION.answerKey.parts, essay: ESSAY, criteria: CRITERIA },
      { generate },
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0].prompt, /TARGET BAND: 7\.5/);
    for (const p of QUESTION.answerKey.parts) assert.ok(calls[0].prompt.includes(p.text));
    assert.match(calls[0].prompt, /Task Response: 6/);
    assert.equal(out.coaching.corrections.length, 1);
  });

  it("lengthens a model answer under 250 words with one extra call", async () => {
    const { calls, generate } = scripted([coaching(words(120)), { modelAnswer: words(300) }]);
    const out = await coachTask2(
      { targetBand: "7", question: QUESTION.questionText, parts: QUESTION.answerKey.parts, essay: ESSAY, criteria: CRITERIA },
      { generate },
    );
    assert.equal(calls.length, 2);
    assert.match(calls[1].systemInstruction, /well over 250 words/);
    assert.equal(out.coaching.modelAnswer.split(" ").length, 300);
  });
});
