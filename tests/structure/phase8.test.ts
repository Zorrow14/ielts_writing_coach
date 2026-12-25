/**
 * Phase 8 rules that live in the source: the order of checks in the re-mark
 * and delete routes, owner-only deletes, a confirmation before deleting,
 * evaluations that are only ever added (never re-scored), the history pages
 * reading only the caller's data, the allowance shown before the click, and
 * the cascades the delete relies on.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, ...rel.split("/")), "utf8");

/** Comments blanked; strings and SQL templates kept. */
function noComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1: string) => p1 + " ".repeat(m.length - p1.length));
}

/** Comments and string contents blanked, so prose cannot match as code. */
function codeOnly(source: string): string {
  return noComments(source).replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => `"${" ".repeat(Math.max(0, m.length - 2))}"`);
}

describe("re-mark: a new evaluation, paid once", () => {
  const code = codeOnly(read("app/api/attempts/[id]/remark/route.ts"));

  it("session, then the re-analysis claim, then the allowance, then the marking passes", () => {
    const session = code.search(/\brequireUser\(/);
    const claim = code.search(/\bclaimReanalysis\(userId, id\)/);
    const allowance = code.search(/\bconsumeDailyAllowance\(/);
    const gemini = Math.min(code.search(/\bmarkTask1\(/), code.search(/\bmarkTask2\(/));
    assert.ok(session >= 0 && claim > session && allowance > claim && gemini > allowance);
  });

  it("marks the saved final_text against the stored prompt and spec", () => {
    assert.match(code, /essay: attempt\.finalText/);
    assert.match(code, /specs: prompt\.specs/);
    assert.match(code, /parts: prompt\.answerKey\.parts \?\? \[\]/);
    assert.match(code, /keyFeatures: prompt\.answerKey\.keyFeatures \?\? \[\]/);
  });

  it("inserts through saveEvaluation and never marks the answer failed", () => {
    assert.match(code, /saveEvaluation\(userId, id, \{/);
    assert.doesNotMatch(code, /releaseMarking\(userId, \w+, true\)/);
    const catchBlock = code.slice(code.lastIndexOf("catch (error)"));
    assert.match(catchBlock, /releaseMarking\(userId, attemptId, false\)/);
  });

  it("coaching for the new row stays the free /coach step", () => {
    assert.doesNotMatch(code, /coachTask[12]\(/);
  });
});

describe("evaluations are only ever added", () => {
  it("no query anywhere changes an evaluation's scores", () => {
    for (const file of ["lib/db/writing.ts", "lib/db/history.ts", "lib/db/full-tests.ts", "lib/db/progress.ts"]) {
      const source = noComments(read(file));
      for (const m of source.matchAll(/update\(evaluations\)\s*\.set\(\{([\s\S]*?)\}\)/g)) {
        assert.match(m[1], /^\s*coaching:/, `${file} sets something other than coaching on an evaluation`);
      }
      assert.doesNotMatch(source, /update evaluations/i, file);
    }
  });

  it("the attempt page lists every evaluation, read by the caller's userId", () => {
    const page = codeOnly(read("app/history/[attemptId]/page.tsx"));
    assert.match(page, /evaluationsFor\(user\.id, attempt\.id\)/);
    assert.match(page, /getAttempt\(user\.id, attemptId\)/);
    assert.match(page, /getPrompt\(user\.id, attempt\.promptId\)/);
  });
});

describe("delete: owner only, after a confirmation", () => {
  const route = codeOnly(read("app/api/attempts/[id]/route.ts"));
  const del = route.slice(route.indexOf("export async function DELETE"));

  it("session first, then the confirm body, then a delete scoped to the caller", () => {
    const session = del.search(/\bawait requireUser\(/);
    const body = del.search(/\breadBody\(request, log, deleteSchema/);
    const remove = del.search(/\bdeleteAttempt\(userId, id\)/);
    assert.ok(session >= 0 && body > session && remove > body);
    assert.match(route, /const deleteSchema = z\.object\(\{ confirm: z\.literal\(true\) \}\);/);
  });

  it("deleteAttempt filters by id and user_id in one statement", () => {
    const lib = noComments(read("lib/db/history.ts"));
    assert.match(lib, /delete from attempts where id = \$\{attemptId\} and user_id = \$\{userId\} returning id/);
  });

  it("the button opens a modal dialog, and only its Delete sends confirm: true", () => {
    const ui = codeOnly(read("components/DeleteAttempt.tsx"));
    assert.match(ui, /showModal\(\)/);
    assert.match(ui, /<dialog/);
    assert.doesNotMatch(ui, /window\.confirm|\bconfirm\(/);
    assert.match(read("components/DeleteAttempt.tsx"), /JSON\.stringify\(\{ confirm: true \}\)/);
  });

  it("the schema cascades evaluations, mistakes and full tests from attempts", () => {
    const schema = noComments(read("lib/db/schema.ts"));
    for (const [table, col] of [
      ["evaluations", "attemptId"],
      ["mistakes", "attemptId"],
      ["full_tests", "task1AttemptId"],
      ["full_tests", "task2AttemptId"],
    ] as const) {
      const start = schema.indexOf(`pgTable(\n  "${table}"`);
      assert.ok(start >= 0, table);
      const body = schema.slice(start, schema.indexOf("\n);\n", start));
      assert.match(
        body,
        new RegExp(`${col}: uuid\\("[a-z0-9_]+"\\)\\s*\\.notNull\\(\\)\\s*\\.references\\(\\(\\) => attempts\\.id, \\{ onDelete: "cascade" \\}\\)`),
        `${table}.${col}`,
      );
    }
    const vocab = schema.slice(schema.indexOf(`pgTable(\n  "vocab_notebook"`));
    assert.match(vocab, /sourceAttemptId: uuid\("source_attempt_id"\)\.references\(\(\) => attempts\.id, \{\s*onDelete: "set null"/);
  });
});

describe("history pages", () => {
  it("/history lists only the caller's attempts", () => {
    const page = codeOnly(read("app/history/page.tsx"));
    assert.match(page, /const user = await requirePageUser\(\);/);
    assert.match(page, /listHistory\(user\.id, \{ filter, page \}\)/);
  });

  it("every history query filters by the caller, full tests included", () => {
    const lib = noComments(read("lib/db/history.ts"));
    assert.match(lib, /where a\.user_id = \$\{userId\} \$\{where\}/g);
    assert.equal((lib.match(/where a\.user_id = \$\{userId\} \$\{where\}/g) ?? []).length, 2, "the page and the count");
    assert.match(lib, /ft\.user_id = \$\{userId\}/);
    assert.match(lib, /f\.user_id = \$\{userId\}/);
    for (const m of lib.matchAll(/from evaluations ev\s+where ([^\n]+)/g)) {
      assert.match(m[1], /ev\.user_id = \$\{userId\}/);
    }
  });

  it("re-mark and re-coach show the markings left before the click", () => {
    const ui = codeOnly(read("components/Reanalysis.tsx"));
    assert.match(ui, /marksLeft\.left/);
    assert.match(ui, /marksLeft === null/);
    for (const page of ["app/history/[attemptId]/page.tsx", "app/results/[attemptId]/page.tsx"]) {
      const code = codeOnly(read(page));
      assert.match(code, /marksLeftFrom\(user\.role, usage\)/, page);
      assert.match(code, /usageToday\(user\.id\)/, page);
      assert.match(code, /marksLeft=\{marksLeft\}/, page);
    }
  });

  it("the comparison says plainly that AI scores vary, and shows each model and rubric version", () => {
    const page = read("app/history/[attemptId]/page.tsx");
    assert.match(page, /AI scores can vary between runs/);
    assert.match(page, /\{a\.textModel\}/);
    assert.match(page, /\{b\.textModel\}/);
    assert.match(page, /\{a\.rubricVersion\}/);
    assert.match(page, /\{b\.rubricVersion\}/);
    assert.match(page, /diffCorrections\(a\.coaching\.corrections, b\.coaching\.corrections\)/);
  });

  it("each evaluation is labelled with its rubric version, text model and target band", () => {
    const page = read("app/history/[attemptId]/page.tsx");
    assert.match(page, /<dt>Rubric version<\/dt>\s*<dd>\{e\.rubricVersion\}<\/dd>/);
    assert.match(page, /<dt>Text model<\/dt>\s*<dd>\s*\{e\.textModel\}/);
    assert.match(page, /<dt>Target band<\/dt>\s*<dd>\{targetOf\(e\)\}<\/dd>/);
  });
});
