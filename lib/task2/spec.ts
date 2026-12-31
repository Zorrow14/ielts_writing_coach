/**
 * Task 2 questions (plan: Phase 4, "Generator for the five essay types with a
 * question-parts checklist").
 *
 * Gemini writes only the content: the statement, and for some types two short
 * view summaries or two direct questions. Code owns everything else:
 *   - the instruction line for opinion, discussion and advantages-disadvantages
 *     ("To what extent do you agree or disagree?"), a fixed template, as in
 *     Task 1;
 *   - the "Give reasons…" and "Write at least 250 words." lines;
 *   - the parts checklist, derived from the type (and the questions), so the
 *     marker and the learner see the same list every time;
 *   - whether a position is required, which drives the Task Response cap.
 *
 * Pure, relative imports only, so the tests run it directly.
 */

export const TASK2_TYPES = [
  "opinion",
  "discussion",
  "advantages-disadvantages",
  "problem-solution",
  "two-part",
] as const;
export type Task2Type = (typeof TASK2_TYPES)[number];

export const TASK2_TYPE_NAME: Readonly<Record<Task2Type, string>> = {
  opinion: "Opinion essay",
  discussion: "Discussion essay",
  "advantages-disadvantages": "Advantages and disadvantages essay",
  "problem-solution": "Problem and solution essay",
  "two-part": "Two-part question essay",
};

export function isTask2Type(value: string): value is Task2Type {
  return (TASK2_TYPES as readonly string[]).includes(value);
}

export const TASK2_MIN_WORDS = 250;
export const TASK2_TIME_LIMIT_SEC = 40 * 60;

/** One part of the question the essay must answer. */
export type Task2Part = { id: string; text: string };

/** What prompts.answer_key holds for Task 2. */
export type Task2AnswerKey = {
  parts: Task2Part[];
  /** True when the question asks for the writer's own view; no clear position then caps Task Response. */
  positionRequired: boolean;
  /** "custom" marks a question the learner pasted and confirmed (lib/task2/custom.ts). */
  origin?: "custom";
};

/** What Gemini writes. Fields a type does not use are empty. */
export type Task2Content = {
  topic: string;
  statement: string;
  viewA: string;
  viewB: string;
  questions: string[];
};

export type Task2Question = {
  type: Task2Type;
  topic: string;
  questionText: string;
  answerKey: Task2AnswerKey;
};

// ---------------------------------------------------------------------------
// The fixed template
// ---------------------------------------------------------------------------

const INSTRUCTION: Readonly<Record<"opinion" | "discussion" | "advantages-disadvantages", string>> = {
  opinion: "To what extent do you agree or disagree?",
  discussion: "Discuss both these views and give your own opinion.",
  "advantages-disadvantages": "Do the advantages of this development outweigh the disadvantages?",
};

export const TASK2_REASONS = "Give reasons for your answer and include any relevant examples from your own knowledge or experience.";

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** A view summary as it reads after "the view that": no final full stop. */
function viewClause(view: string): string {
  return tidy(view).replace(/[.;:,]+$/, "");
}

export function instructionLine(type: Task2Type, questions: string[]): string {
  if (type === "problem-solution" || type === "two-part") return questions.map(tidy).join(" ");
  return INSTRUCTION[type];
}

export function task2QuestionText(type: Task2Type, content: Pick<Task2Content, "statement" | "questions">): string {
  return [
    "Write about the following topic:",
    tidy(content.statement),
    instructionLine(type, content.questions),
    TASK2_REASONS,
    `Write at least ${TASK2_MIN_WORDS} words.`,
  ].join("\n\n");
}

/** The parts checklist: what an examiner expects every response to answer. */
export function task2Parts(type: Task2Type, content: Pick<Task2Content, "viewA" | "viewB" | "questions">): Task2Part[] {
  const texts: string[] = (() => {
    switch (type) {
      case "opinion":
        return ["Say how far you agree or disagree with the statement, and keep that position throughout"];
      case "discussion":
        return [
          `Discuss the view that ${viewClause(content.viewA)}`,
          `Discuss the view that ${viewClause(content.viewB)}`,
          "Give your own opinion",
        ];
      case "advantages-disadvantages":
        return [
          "Explain the advantages of the development",
          "Explain the disadvantages of the development",
          "Say whether the advantages outweigh the disadvantages",
        ];
      case "problem-solution":
      case "two-part":
        return content.questions.map((q) => `Answer: ${tidy(q)}`);
    }
  })();
  return texts.map((text, i) => ({ id: `q${i + 1}`, text }));
}

export function positionRequired(type: Task2Type): boolean {
  return type === "opinion" || type === "discussion" || type === "advantages-disadvantages";
}

// ---------------------------------------------------------------------------
// Validation (the repair loop sends these problems back to Gemini)
// ---------------------------------------------------------------------------

export const STATEMENT_WORDS: readonly [number, number] = [12, 70];
export const VIEW_WORDS: readonly [number, number] = [3, 15];
export const QUESTION_WORDS: readonly [number, number] = [4, 25];

function words(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

const MARKUP = /[*_#`<>[\]{}]/;

export function validateTask2(type: Task2Type, content: Task2Content): string[] {
  const problems: string[] = [];
  const topic = content.topic.trim();
  if (topic.length < 3 || topic.length > 60) problems.push("topic must be 3 to 60 characters.");

  const statement = tidy(content.statement);
  const n = words(statement);
  if (n < STATEMENT_WORDS[0] || n > STATEMENT_WORDS[1]) {
    problems.push(`statement must be ${STATEMENT_WORDS[0]} to ${STATEMENT_WORDS[1]} words (it has ${n}).`);
  }
  if (statement.includes("?")) problems.push("statement must not ask a question; code adds the instruction line.");
  if (!/[.!]$/.test(statement)) problems.push("statement must end with a full stop.");
  if (/\n/.test(content.statement.trim())) problems.push("statement must be one paragraph.");

  const texts = [topic, statement, content.viewA, content.viewB, ...content.questions];
  if (texts.some((t) => MARKUP.test(t))) problems.push("plain text only: no markdown, brackets or symbols.");
  if (texts.some((t) => /\bIELTS\b/i.test(t))) problems.push("do not mention IELTS in the question.");

  if (type === "discussion") {
    for (const [name, view] of [
      ["viewA", content.viewA],
      ["viewB", content.viewB],
    ] as const) {
      const w = words(view);
      if (w < VIEW_WORDS[0] || w > VIEW_WORDS[1]) {
        problems.push(`${name} must be ${VIEW_WORDS[0]} to ${VIEW_WORDS[1]} words (it has ${w}).`);
      }
      if (/^(it|this|that|they|these|those|he|she|we)\b/i.test(view.trim())) {
        problems.push(`${name} must make sense on its own in a checklist: name the subject instead of starting with "${view.trim().split(/\s+/)[0]}".`);
      }
      if (/^(some|other|many)\b/i.test(view.trim())) {
        problems.push(`${name} must be the view itself (it follows "the view that"), not start with "${view.trim().split(/\s+/)[0]}".`);
      }
    }
    if (viewClause(content.viewA).toLowerCase() === viewClause(content.viewB).toLowerCase()) {
      problems.push("viewA and viewB must be two different views.");
    }
  }

  if (type === "problem-solution" || type === "two-part") {
    const qs = content.questions.map(tidy).filter(Boolean);
    if (qs.length !== 2) problems.push(`questions must hold exactly 2 questions (it has ${qs.length}).`);
    for (const q of qs) {
      const w = words(q);
      if (w < QUESTION_WORDS[0] || w > QUESTION_WORDS[1]) {
        problems.push(`each question must be ${QUESTION_WORDS[0]} to ${QUESTION_WORDS[1]} words ("${q}" has ${w}).`);
      }
      if (!q.endsWith("?") || q.slice(0, -1).includes("?")) problems.push(`"${q}" must be one question ending with a question mark.`);
    }
    if (qs.length === 2 && qs[0].toLowerCase() === qs[1].toLowerCase()) problems.push("the two questions must differ.");
    if (type === "problem-solution" && qs.length === 2 && !/\b(solv|solution|measure|tackl|address|reduc|done|prevent|improv)/i.test(qs[1])) {
      problems.push("the second question of a problem and solution essay must ask for solutions or measures.");
    }
  }
  return problems;
}

/** Validated content in, the stored question out. */
export function buildTask2(type: Task2Type, content: Task2Content): { question: Task2Question; problems: string[] } {
  const clean: Task2Content = {
    topic: content.topic.trim(),
    statement: tidy(content.statement),
    viewA: viewClause(content.viewA),
    viewB: viewClause(content.viewB),
    questions: type === "problem-solution" || type === "two-part" ? content.questions.map(tidy).filter(Boolean) : [],
  };
  return {
    question: {
      type,
      topic: clean.topic,
      questionText: task2QuestionText(type, clean),
      answerKey: { parts: task2Parts(type, clean), positionRequired: positionRequired(type) },
    },
    problems: validateTask2(type, content),
  };
}
