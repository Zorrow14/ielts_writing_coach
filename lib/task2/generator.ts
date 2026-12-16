/**
 * The Task 2 question generator: Gemini writes the statement (and the two
 * views or two questions some types need), code checks it and builds the
 * question text and the parts checklist (lib/task2/spec.ts). The repair loop
 * is Task 1's (lib/task1/repair.ts): problems go back to Gemini at most twice.
 */
import * as z from "zod";
import { generateWithRepairs, type RepairDeps } from "../task1/repair";
import { buildTask2, TASK2_TYPE_NAME, type Task2Question, type Task2Type } from "./spec";

/** Broad areas, picked at random when the learner gives no topic, so questions vary. */
export const TASK2_AREAS = [
  "education and schools",
  "universities and lifelong learning",
  "work and careers",
  "technology and daily life",
  "the internet and social media",
  "health and lifestyle",
  "the environment and climate",
  "cities, housing and urban life",
  "transport and travel",
  "crime and justice",
  "government spending and public services",
  "families and children",
  "ageing populations",
  "culture, the arts and heritage",
  "sport and leisure",
  "food and farming",
  "tourism",
  "science and research",
  "the media and advertising",
  "globalisation and languages",
  "money, shopping and consumers",
  "animals and wildlife",
] as const;

const TYPE_RULES: Readonly<Record<Task2Type, string>> = {
  opinion:
    "statement: one or two sentences making a clear, debatable claim that a reader could agree or disagree with. viewA and viewB: empty strings. questions: an empty list. Code adds 'To what extent do you agree or disagree?'.",
  discussion:
    "statement: one or two sentences presenting two opposing views, for example 'Some people believe that …, while others argue that ….'. viewA and viewB: each view on its own as a short clause of 3 to 15 words that reads after 'the view that' (lower-case start, no full stop), naming its subject so it makes sense alone (never starting with 'it', 'this' or 'they'). questions: an empty list. Code adds 'Discuss both these views and give your own opinion.'.",
  "advantages-disadvantages":
    "statement: one or two sentences describing a current trend or development (something that is happening more and more). viewA and viewB: empty strings. questions: an empty list. Code adds 'Do the advantages of this development outweigh the disadvantages?'.",
  "problem-solution":
    "statement: one or two sentences describing a social, economic or environmental problem. questions: exactly two questions, the first about its causes or effects, the second asking what measures or solutions could address it. viewA and viewB: empty strings.",
  "two-part":
    "statement: one or two sentences describing a situation or trend. questions: exactly two different direct questions about it (for example why it is happening, and whether it is a positive or negative development). viewA and viewB: empty strings.",
};

export const TASK2_SYSTEM = [
  "You write original IELTS Academic Writing Task 2 essay questions.",
  "Never copy or closely paraphrase a question from a real IELTS paper, a past exam or a published practice book; invent a new angle.",
  "The question must suit an adult general reader: no specialist knowledge, no named real people, companies or recent news events.",
  "Formal, neutral wording. Plain text only, no markdown.",
  "topic: a short label of 2 to 6 words for the question (for example 'Remote work and cities').",
  "statement: 12 to 70 words, ending with a full stop, never a question; code adds the instruction line, the 'Give reasons' line and the word count.",
  "Reply with JSON only.",
].join("\n");

export const task2Output = z.object({
  topic: z.string(),
  statement: z.string(),
  viewA: z.string(),
  viewB: z.string(),
  questions: z.array(z.string()).max(4),
});

export const task2JsonSchema = {
  type: "object",
  properties: {
    topic: { type: "string" },
    statement: { type: "string", description: "12 to 70 words, ending with a full stop." },
    viewA: { type: "string", description: "Discussion essays only; otherwise an empty string." },
    viewB: { type: "string", description: "Discussion essays only; otherwise an empty string." },
    questions: {
      type: "array",
      items: { type: "string" },
      description: "Problem and solution or two-part essays: exactly two questions. Otherwise empty.",
    },
  },
  required: ["topic", "statement", "viewA", "viewB", "questions"],
} as const;

export function task2Prompt(options: { type: Task2Type; topic: string | null; area: string; avoidTopics: string[] }): string {
  return [
    `Write one ${TASK2_TYPE_NAME[options.type].toLowerCase()} question.`,
    `Rules for this type: ${TYPE_RULES[options.type]}`,
    options.topic ? `Topic requested by the learner: ${options.topic}` : `Choose a specific issue within: ${options.area}.`,
    ...(options.avoidTopics.length > 0 ? [`Do not reuse these recent topics: ${options.avoidTopics.join("; ")}.`] : []),
  ].join("\n");
}

export type GeneratedTask2 = Task2Question & { model: string; repairs: number };

export async function generateTask2(
  options: { type: Task2Type; topic: string | null; avoidTopics: string[] },
  deps: RepairDeps = {},
): Promise<GeneratedTask2> {
  const random = deps.random ?? Math.random;
  const area = TASK2_AREAS[Math.floor(random() * TASK2_AREAS.length)];
  const { value, model, repairs } = await generateWithRepairs(
    {
      system: TASK2_SYSTEM,
      prompt: task2Prompt({ ...options, area }),
      jsonSchema: task2JsonSchema,
      validator: task2Output,
      build: (reply) => {
        const built = buildTask2(options.type, reply as z.infer<typeof task2Output>);
        return { value: built.question, problems: built.problems };
      },
    },
    { ...deps, random },
  );
  return { ...value, model, repairs };
}
