/**
 * `npm run live:custom`: reading a learner's own Task 2 question with the real
 * Gemini model, through readQuestion (the code /api/prompts/task2/read runs).
 *
 *   - one pasted question of each of the five types;
 *   - two unusual ones, which must map to a near type with the exact parts;
 *   - three texts that are not Task 2 questions, which must be rejected;
 *   - a question with an instruction hidden inside, which must read the same
 *     as the clean one.
 *
 * Exit code 0 when all pass. Writes nothing to the database and spends no
 * user's allowance, but does spend Gemini quota: about 11 calls. An optional
 * argument names a file for the replies, as JSON. Needs GEMINI_API_KEY (and
 * optionally GEMINI_TEXT_MODEL) in the environment or .env.local; it never
 * prints them. Not part of `npm test`: the file name has no ".test".
 */
import { writeFileSync } from "node:fs";
import { GeminiCallError } from "../../lib/gemini";
import { NotEssayQuestionError, readQuestion, type ReadQuestion } from "../../lib/task2/read";
import { INJECTED, NOT_QUESTIONS, PASTED_TYPES, PASTED_UNUSUAL, type PastedQuestion } from "../unit/task2-custom-fixtures";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: the environment must carry the key.
}

const AT_ONCE = 3;

/** The reading, or null when the text was rejected. A busy or rate-limited API is asked again. */
async function read(text: string): Promise<ReadQuestion | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { subtype, parts, positionRequired } = await readQuestion(text);
      return { subtype, parts, positionRequired };
    } catch (error) {
      if (error instanceof NotEssayQuestionError) return null;
      if (error instanceof GeminiCallError && attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        continue;
      }
      throw error;
    }
  }
}

function faults(expected: PastedQuestion, got: ReadQuestion | null): string[] {
  if (!got) return ["rejected as not a question"];
  const out: string[] = [];
  if (!expected.types.includes(got.subtype)) out.push(`type ${got.subtype}, expected ${expected.types.join(" or ")}`);
  if (got.positionRequired !== expected.positionRequired) out.push(`positionRequired ${got.positionRequired}`);
  if (got.parts.length < expected.parts[0] || got.parts.length > expected.parts[1]) out.push(`${got.parts.length} parts`);
  for (const m of expected.mentions) if (!got.parts.some((p) => m.test(p))) out.push(`no part matches ${m}`);
  if (got.parts.some((p) => /pizza|250 words|give reasons/i.test(p))) out.push("a part that is not in the question");
  return out;
}

async function main() {
  const replies: Record<string, ReadQuestion | null> = {};
  let failed = 0;
  const jobs = [
    ...[...PASTED_TYPES, ...PASTED_UNUSUAL, INJECTED].map((q) => ({ name: q.name, text: q.text, check: (got: ReadQuestion | null) => faults(q, got) })),
    ...NOT_QUESTIONS.map((q) => ({ name: q.name, text: q.text, check: (got: ReadQuestion | null) => (got ? ["accepted as a question"] : []) })),
  ];
  for (let i = 0; i < jobs.length; i += AT_ONCE) {
    await Promise.all(
      jobs.slice(i, i + AT_ONCE).map(async (job) => {
        const started = Date.now();
        let problems: string[];
        try {
          replies[job.name] = await read(job.text);
          problems = job.check(replies[job.name]);
        } catch (error) {
          problems = [`error: ${error instanceof Error ? `${error.name}: ${error.message.slice(0, 160)}` : "unknown"}`];
        }
        if (problems.length > 0) failed += 1;
        const got = replies[job.name];
        console.log(
          [
            `${problems.length === 0 ? "PASS" : "FAIL"} ${job.name}, ${Math.round((Date.now() - started) / 100) / 10} s${problems.length > 0 ? `: ${problems.join("; ")}` : ""}`,
            ...(got ? [`    ${got.subtype}, own view ${got.positionRequired ? "required" : "not required"}`, ...got.parts.map((p) => `    - ${p}`)] : ["    rejected"]),
          ].join("\n"),
        );
      }),
    );
  }
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(replies, null, 2));
  console.log(`\nPassed ${jobs.length - failed} of ${jobs.length}.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
