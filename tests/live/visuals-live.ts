/**
 * `npm run live:visuals`: the Phase 3 done-when check against the real Gemini
 * model. "Ten prompts (five process, five map) generate and at least eight
 * pass validation within two repairs."
 *
 * Makes the ten prompts one after another through generateTask1 (the same
 * code the /api/prompts route runs: generation, validation, up to two
 * repairs), and prints for each one whether it passed, after how many
 * repairs, how long it took, and for a map the change list computed by code.
 * Exit code 0 when at least 8 of 10 pass, 1 otherwise.
 *
 * It writes nothing to the database and spends no user's allowance, but it
 * does spend Gemini quota: 10 to 30 calls. Needs GEMINI_API_KEY (and
 * optionally GEMINI_TEXT_MODEL) in the environment or .env.local; it never
 * prints them. Not part of `npm test`: the file name has no ".test".
 */
import { generateTask1 } from "../../lib/task1/generate";
import { compareMaps, validateMap } from "../../lib/task1/map";
import { validateProcess } from "../../lib/task1/process";
import { VisualRejectedError } from "../../lib/task1/repair";
import { isMap, isProcess } from "../../lib/task1/visual";

const PER_TYPE = 5;
const MUST_PASS = 8;

try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: the environment must carry the key.
}

type Outcome = { subtype: "process" | "map"; ok: boolean; repairs: number | null; seconds: number; note: string };

async function one(subtype: "process" | "map", avoidTopics: string[]): Promise<Outcome> {
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 100) / 10;
  try {
    const result = await generateTask1({ subtype, topic: null, avoidTopics });
    const spec = result.specs[0];
    // Belt and braces: the stored spec must validate on its own.
    const problems = isProcess(spec) ? validateProcess(spec) : isMap(spec) ? validateMap(spec) : ["not a diagram"];
    if (problems.length > 0) return { subtype, ok: false, repairs: result.repairs, seconds: seconds(), note: problems.join(" ") };
    avoidTopics.push(result.topic);
    const lines = [`"${result.topic}" (${result.model})`];
    if (isProcess(spec)) {
      lines.push(`    ${spec.layout}, ${spec.stages.length} stages: ${spec.stages.map((s) => s.label).join(" -> ")}`);
    }
    if (isMap(spec)) {
      const { changes, unchanged } = compareMaps(spec);
      lines.push(`    ${spec.before.label} -> ${spec.after.label}; ${spec.before.features.length} and ${spec.after.features.length} features`);
      for (const change of changes) lines.push(`    - ${change.text}`);
      lines.push(`    unchanged: ${unchanged.join(", ")}`);
    }
    return { subtype, ok: true, repairs: result.repairs, seconds: seconds(), note: lines.join("\n") };
  } catch (error) {
    const note =
      error instanceof VisualRejectedError
        ? `rejected after repairs: ${error.problems.slice(0, 3).join(" | ")}`
        : `error: ${error instanceof Error ? error.name : "unknown"}: ${error instanceof Error ? error.message.slice(0, 200) : ""}`;
    return { subtype, ok: false, repairs: null, seconds: seconds(), note };
  }
}

async function main() {
  const avoid: string[] = [];
  const outcomes: Outcome[] = [];
  for (const subtype of ["process", "map"] as const) {
    for (let i = 1; i <= PER_TYPE; i += 1) {
      const outcome = await one(subtype, avoid);
      outcomes.push(outcome);
      const status = outcome.ok ? `PASS (${outcome.repairs} repair${outcome.repairs === 1 ? "" : "s"})` : "FAIL";
      console.log(`${subtype} ${i}: ${status}, ${outcome.seconds} s  ${outcome.note}`);
    }
  }
  const passed = outcomes.filter((o) => o.ok).length;
  const repairs = outcomes.filter((o) => o.ok).map((o) => o.repairs ?? 0);
  console.log("");
  console.log(`Passed ${passed} of ${outcomes.length} within two repairs (needs ${MUST_PASS}).`);
  console.log(`Repairs used by the passes: ${repairs.join(", ") || "none"}.`);
  process.exitCode = passed >= MUST_PASS ? 0 : 1;
}

void main();
