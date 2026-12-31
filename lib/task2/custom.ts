/**
 * The learner's own Task 2 question: the rules the confirm form and the save
 * route share.
 *
 * The question text is stored exactly as pasted. Nothing here trims, tidies
 * or adds to it, and the generated questions' template lines
 * (lib/task2/spec.ts) are never appended. What the learner confirms beside it
 * (the type, the parts, whether their own view is required) becomes the
 * answer key, which marking reads as it does for a generated question.
 *
 * Pure, relative imports only: it runs in the browser, on the server and in
 * the tests.
 */
import { isTask2Type, TASK2_TYPE_NAME, type Task2AnswerKey, type Task2Type } from "./spec";

/** Written into the prompt's answer_key, so a custom question can be told apart without a new column. */
export const CUSTOM_ORIGIN = "custom" as const;

/** Characters in the pasted question. Surrounding blank space does not count towards the minimum. */
export const CUSTOM_TEXT_CHARS: readonly [number, number] = [20, 1200];
export const CUSTOM_MAX_PARTS = 8;
/** Characters in one part. */
export const CUSTOM_PART_CHARS: readonly [number, number] = [3, 200];

/** What the form holds and the save route receives. `subtype` is "" until a type is chosen. */
export type CustomDraft = {
  questionText: string;
  subtype: string;
  parts: string[];
  positionRequired: boolean;
};

/** Postgres text and jsonb cannot hold it. */
const NUL = "\u0000";

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function questionTextProblems(text: string): string[] {
  const problems: string[] = [];
  if (text.trim().length < CUSTOM_TEXT_CHARS[0]) {
    problems.push(`Paste the whole question: at least ${CUSTOM_TEXT_CHARS[0]} characters.`);
  }
  if (text.length > CUSTOM_TEXT_CHARS[1]) {
    problems.push(`The question must be ${CUSTOM_TEXT_CHARS[1]} characters or fewer (it has ${text.length}).`);
  }
  if (text.includes(NUL)) problems.push("The question holds a character that cannot be saved. Paste it as plain text.");
  return problems;
}

export function partsProblems(parts: readonly string[]): string[] {
  const problems: string[] = [];
  if (parts.length === 0) problems.push("Add at least one part: something the essay must answer.");
  if (parts.length > CUSTOM_MAX_PARTS) problems.push(`Use at most ${CUSTOM_MAX_PARTS} parts (there are ${parts.length}).`);
  const seen = new Map<string, number>();
  parts.forEach((part, i) => {
    const text = tidy(part);
    if (text.length < CUSTOM_PART_CHARS[0]) {
      problems.push(text === "" ? `Part ${i + 1} is empty. Fill it in or remove it.` : `Part ${i + 1} is too short.`);
      return;
    }
    if (text.length > CUSTOM_PART_CHARS[1]) {
      problems.push(`Part ${i + 1} must be ${CUSTOM_PART_CHARS[1]} characters or fewer (it has ${text.length}).`);
    }
    if (text.includes(NUL)) problems.push(`Part ${i + 1} holds a character that cannot be saved.`);
    const key = text.toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) problems.push(`Part ${i + 1} is the same as part ${first}.`);
    else seen.set(key, i + 1);
  });
  return problems;
}

export function validateCustom(draft: CustomDraft): string[] {
  return [
    ...questionTextProblems(draft.questionText),
    ...(isTask2Type(draft.subtype) ? [] : ["Choose the essay type."]),
    ...partsProblems(draft.parts),
  ];
}

/** The confirmed parts as marking reads them: ids by code, in the learner's order. */
export function customAnswerKey(draft: Pick<CustomDraft, "parts" | "positionRequired">): Task2AnswerKey {
  return {
    parts: draft.parts.map((text, i) => ({ id: `q${i + 1}`, text: tidy(text) })),
    positionRequired: draft.positionRequired,
    origin: CUSTOM_ORIGIN,
  };
}

/** Exam-paper lines that say nothing about the topic. */
const BOILERPLATE = [
  /\b(?:IELTS\s+)?(?:academic\s+)?writing\s+task\s*2\b[:.]?/gi,
  /\byou should spend about \d+ minutes on this task\.?/gi,
  /\bwrite about the following topic\b[:.]?/gi,
  /\bgive reasons for your answer\b[^.]*\.?/gi,
  /\bwrite at least \d+ words\.?/gi,
];
const TOPIC_CHARS = 60;

/** A short title for the lists: the start of the question itself, cut at a word. */
export function customTopic(questionText: string, type: Task2Type): string {
  const text = tidy(BOILERPLATE.reduce((t, line) => t.replace(line, " "), questionText));
  if (text.length < 3) return TASK2_TYPE_NAME[type];
  if (text.length <= TOPIC_CHARS) return text;
  const cut = text.slice(0, TOPIC_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 20 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, "")}…`;
}
