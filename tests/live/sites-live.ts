/**
 * `npm run live:sites`: maps of proposed sites against the real Gemini model.
 * "Ten generated prompts are produced and at least eight pass validation
 * within two repairs."
 *
 * Makes ten through generateTask1 (the code the /api/prompts route runs), a
 * few at a time, and prints for each the map and the facts computed by code.
 * Give a file name to save the valid specs as JSON, to check facts against
 * the drawings by hand. Exit code 0 when at least 8 of 10 pass.
 *
 * It writes nothing to the database and spends no user's allowance, but it
 * does spend Gemini quota: 10 to 30 calls. Needs GEMINI_API_KEY in the
 * environment or .env.local; it never prints it. Not part of `npm test`.
 */
import { writeFileSync } from "node:fs";
import { GeminiCallError } from "../../lib/gemini";
import { generateTask1 } from "../../lib/task1/generate";
import { compareSites, sitesLayout, validateSites, type MapSitesSpec } from "../../lib/task1/map-sites";
import { boxesOverlap } from "../../lib/task1/map";
import { VisualRejectedError } from "../../lib/task1/repair";

const TOTAL = 10;
const AT_ONCE = 2;
const MUST_PASS = 8;

try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: the environment must carry the key.
}

type Outcome = { ok: boolean; note: string; spec?: MapSitesSpec; question?: string };

async function one(avoidTopics: string[]): Promise<Outcome> {
  for (let attempt = 1; ; attempt += 1) {
    const started = Date.now();
    try {
      const made = await generateTask1({ subtype: "map-sites", topic: null, avoidTopics });
      const spec = made.specs[0] as MapSitesSpec;
      const problems = validateSites(spec);
      if (problems.length > 0) return { ok: false, note: problems.join(" ") };
      avoidTopics.push(made.topic);
      const { labels } = sitesLayout(spec);
      const clashes = labels.flatMap((a, i) => labels.slice(i + 1).filter((b) => boxesOverlap(a.box, b.box)).map((b) => `${a.text}/${b.text}`));
      return {
        ok: true,
        spec,
        question: made.description,
        note: [
          `${made.repairs} repairs, ${Math.round((Date.now() - started) / 1000)} s  "${made.topic}"${clashes.length > 0 ? `  LABELS TOUCH: ${clashes.join(", ")}` : ""}`,
          `    ${made.description}`,
          ...compareSites(spec).map((fact) => `    - ${fact}`),
        ].join("\n"),
      };
    } catch (error) {
      // A busy or rate-limited API says nothing about the generator: wait and ask again.
      if (error instanceof GeminiCallError && attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        continue;
      }
      const note =
        error instanceof VisualRejectedError
          ? `rejected after repairs: ${error.problems.slice(0, 4).join(" | ")}`
          : `error: ${error instanceof Error ? `${error.name}: ${error.message.slice(0, 160)}` : "unknown"}`;
      return { ok: false, note };
    }
  }
}

async function main() {
  const avoid: string[] = [];
  const outcomes: Outcome[] = [];
  for (let i = 0; i < TOTAL; i += AT_ONCE) {
    const batch = await Promise.all(Array.from({ length: Math.min(AT_ONCE, TOTAL - i) }, () => one(avoid)));
    for (const outcome of batch) {
      outcomes.push(outcome);
      console.log(`map ${outcomes.length}: ${outcome.ok ? "PASS" : "FAIL"} ${outcome.note}`);
    }
  }
  const passed = outcomes.filter((o) => o.ok);
  const file = process.argv[2];
  if (file) writeFileSync(file, JSON.stringify(passed.map(({ spec, question }) => ({ spec, question })), null, 2));
  console.log(`\nPassed ${passed.length} of ${TOTAL} within two repairs (needs ${MUST_PASS}).`);
  process.exitCode = passed.length >= MUST_PASS ? 0 : 1;
}

void main();
