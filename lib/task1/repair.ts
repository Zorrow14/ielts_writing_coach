/**
 * The repair loop every Task 1 generator shares (plan: "If validation fails,
 * code sends the error back to Gemini for a repair, at most twice, then asks
 * for a new prompt").
 *
 *   ask -> build the spec in code -> validate
 *       -> problems: send them back with the previous reply, at most twice
 *       -> still invalid: VisualRejectedError (the learner asks again)
 *
 * The first request is at a high temperature with a fresh seed, so similar
 * requests do not come back as near-identical visuals; repairs are at a low
 * temperature. `generate` is injectable so tests run without the network.
 */
import type * as z from "zod";
import { generateJson, LOW_TEMPERATURE, type GenerationConfig, type JsonResult } from "../gemini";

/** Raised when a visual is still invalid after the repairs. */
export class VisualRejectedError extends Error {
  constructor(readonly problems: string[]) {
    super(`The generated visual failed validation after repairs: ${problems.slice(0, 3).join(" ")}`);
    this.name = "VisualRejectedError";
  }
}

export const MAX_REPAIRS = 2;
/** No repair starts after this, so the whole request stays inside Vercel's 60 s. */
export const REPAIR_DEADLINE_MS = 35_000;

export type Generate = (options: Parameters<typeof generateJson>[0]) => Promise<JsonResult<unknown>>;
export type RepairDeps = { generate?: Generate; random?: () => number; now?: () => number };

export function repairPrompt(original: string, previous: unknown, problems: string[]): string {
  return [
    original,
    "",
    "Your previous reply was:",
    JSON.stringify(previous),
    "",
    "It failed these checks:",
    ...problems.map((p) => `- ${p}`),
    "",
    "Fix every problem and return the whole corrected JSON.",
  ].join("\n");
}

/** The generated topic and IELTS-style description line, checked the same way for every visual. */
export function checkText(topic: string, description: string): string[] {
  const problems: string[] = [];
  if (topic.trim().length < 3 || topic.length > 60) problems.push("topic must be 3 to 60 characters.");
  const d = description.trim();
  if (d.length < 20 || d.length > 300) problems.push("description must be one sentence of 20 to 300 characters.");
  else if (!/^The\b/.test(d)) problems.push("description must begin with 'The'.");
  return problems;
}

export async function generateWithRepairs<T>(
  options: {
    system: string;
    prompt: string;
    jsonSchema: object;
    validator: z.ZodTypeAny;
    /** For a spec that needs planning, such as a map layout. Left out, the model's default applies. */
    thinking?: GenerationConfig["thinking_level"];
    /** Turns the model's reply into the stored value, and lists what is wrong with it. */
    build: (data: unknown) => { value: T; problems: string[] };
  },
  deps: RepairDeps = {},
): Promise<{ value: T; model: string; repairs: number }> {
  const generate: Generate = deps.generate ?? (generateJson as unknown as Generate);
  const random = deps.random ?? Math.random;
  const now = deps.now ?? Date.now;
  const started = now();

  let request = options.prompt;
  let problems: string[] = [];
  for (let repairs = 0; repairs <= MAX_REPAIRS; repairs += 1) {
    if (repairs > 0 && now() - started > REPAIR_DEADLINE_MS) break;
    const result = await generate({
      systemInstruction: options.system,
      prompt: request,
      jsonSchema: options.jsonSchema,
      validator: options.validator,
      generationConfig: {
        ...(repairs === 0 ? { temperature: 0.9, seed: Math.floor(random() * 2_147_483_647) } : { temperature: LOW_TEMPERATURE }),
        ...(options.thinking ? { thinking_level: options.thinking } : {}),
      },
    });
    const built = options.build(result.data);
    problems = built.problems;
    if (problems.length === 0) return { value: built.value, model: result.model, repairs };
    request = repairPrompt(options.prompt, result.data, problems);
  }
  throw new VisualRejectedError(problems);
}
