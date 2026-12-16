/**
 * `npm run live:task2`: the Task 2 generator and marker against the real
 * Gemini model (Phase 4).
 *
 *  1. Makes one question of each of the five essay types through
 *     generateTask2 (the same code /api/prompts/task2 runs: generation,
 *     validation, up to two repairs) and prints the question, the parts
 *     checklist and the repairs used.
 *  2. Marks a planted essay on a fixed discussion question (free university
 *     education): fluent and on topic, but it discusses only the first view
 *     and gives no opinion. Prints the parts coverage, the caps code applied
 *     and the bands. Expect the second view and the opinion "not answered"
 *     and Task Response no higher than 5.
 *
 * Exit code 0 when all five questions pass and the planted essay is capped.
 * Writes nothing to the database and spends no user's allowance, but does
 * spend Gemini quota: about 7 to 15 calls. Needs GEMINI_API_KEY (and
 * optionally GEMINI_TEXT_MODEL) in the environment or .env.local; it never
 * prints them. Not part of `npm test`: the file name has no ".test".
 */
import { markTask2 } from "../../lib/marking/task2";
import { VisualRejectedError } from "../../lib/task1/repair";
import { generateTask2, type GeneratedTask2 } from "../../lib/task2/generator";
import { buildTask2, TASK2_TYPES, type Task2Type } from "../../lib/task2/spec";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: the environment must carry the key.
}

function seconds(started: number): number {
  return Math.round((Date.now() - started) / 100) / 10;
}

async function question(type: Task2Type, avoidTopics: string[]): Promise<GeneratedTask2 | null> {
  const started = Date.now();
  try {
    const q = await generateTask2({ type, topic: null, avoidTopics });
    avoidTopics.push(q.topic);
    console.log(`${type}: PASS (${q.repairs} repair${q.repairs === 1 ? "" : "s"}), ${seconds(started)} s  "${q.topic}" (${q.model})`);
    for (const para of q.questionText.split("\n\n").slice(1, -2)) console.log(`    ${para}`);
    for (const part of q.answerKey.parts) console.log(`    [${part.id}] ${part.text}`);
    console.log(`    position required: ${q.answerKey.positionRequired ? "yes" : "no"}`);
    return q;
  } catch (error) {
    const note =
      error instanceof VisualRejectedError
        ? `rejected after repairs: ${error.problems.slice(0, 3).join(" | ")}`
        : `error: ${error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "unknown"}`;
    console.log(`${type}: FAIL, ${seconds(started)} s  ${note}`);
    return null;
  }
}

/** A fixed discussion question, so the planted essay can be on topic. */
const PLANTED_QUESTION = buildTask2("discussion", {
  topic: "Paying for university",
  statement:
    "Some people believe that university education should be free for every student, while others argue that students should pay for their own degrees.",
  viewA: "university education should be free for every student",
  viewB: "students should pay for their own degrees",
  questions: [],
}).question;

/** Fluent and on topic, but only the first view, and no opinion. */
const PLANTED_ESSAY = [
  "Whether university education should be paid for by the state is a question that many countries are debating. Those who support free tuition put forward several strong arguments.",
  "The first argument concerns fairness. When degrees are free, a talented student from a low-income family can study on the same terms as a wealthy one, so admission depends on ability rather than on the size of a family's bank account. Countries such as Germany, which abolished tuition fees, have seen students from poorer backgrounds enrol in greater numbers.",
  "A second argument is economic. Graduates generally earn more and therefore pay more tax over their working lives, so the state recovers much of the cost of their education. A highly educated workforce also attracts investment from companies that need skilled employees, which benefits the whole economy.",
  "Finally, supporters argue that free tuition protects young people from debt. In systems with high fees, many graduates begin their careers owing large sums, which can delay decisions such as buying a home or starting a family. Removing fees allows them to plan their lives with greater freedom.",
  "In summary, the case for free university education rests on fairness, long-term economic returns and the avoidance of student debt.",
].join("\n\n");

async function main() {
  const avoid: string[] = [];
  const made: Partial<Record<Task2Type, GeneratedTask2>> = {};
  for (const type of TASK2_TYPES) {
    const q = await question(type, avoid);
    if (q) made[type] = q;
  }
  const passed = Object.keys(made).length;
  console.log("");
  console.log(`Questions: ${passed} of ${TASK2_TYPES.length} passed validation within two repairs.`);

  let capped = false;
  console.log("");
  console.log("Marking a planted essay on a fixed discussion question (only the first view, no opinion)…");
  const started = Date.now();
  try {
    const result = await markTask2({
      question: PLANTED_QUESTION.questionText,
      parts: PLANTED_QUESTION.answerKey.parts,
      positionRequired: PLANTED_QUESTION.answerKey.positionRequired,
      essay: PLANTED_ESSAY,
      timeLimitSec: null,
      timeUsedSec: null,
    });
    console.log(`  marked in ${seconds(started)} s with ${result.model}, rubric ${result.rubricVersion}`);
    console.log(`  position: ${result.claimCheck.position.present ? `"${result.claimCheck.position.quote}"` : "none found"}`);
    for (const p of result.claimCheck.parts) console.log(`  [${p.id}] ${p.coverage.toUpperCase()}: ${p.text}`);
    for (const cap of result.capsApplied) console.log(`  cap: ${cap.message}`);
    const c = result.criteria;
    console.log(
      `  Task Response ${c.task_achievement.band} (model gave ${c.task_achievement.modelBand}), CC ${c.coherence_cohesion.band}, LR ${c.lexical_resource.band}, GRA ${c.grammatical_range_accuracy.band}; task band ${result.taskBand} (AI estimate)`,
    );
    capped = c.task_achievement.band <= 5;
  } catch (error) {
    console.log(`  marking failed: ${error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "unknown"}`);
  }

  console.log("");
  console.log(capped ? "Planted essay: Task Response capped at 5 or below, as expected." : "Planted essay: NOT capped.");
  process.exitCode = passed === TASK2_TYPES.length && capped ? 0 : 1;
}

void main();
