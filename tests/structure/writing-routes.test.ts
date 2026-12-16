/**
 * Phase 2, 3, 4 and 5 rules that live in the source, read the way the other structure
 * tests read it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, ...rel.split("/")), "utf8");

/** Comments and string contents blanked, so prose cannot match as code. */
function codeOnly(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m) => " ".repeat(m.length))
    .replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => `"${" ".repeat(Math.max(0, m.length - 2))}"`);
}

describe("Task1Visual draws only what the spec adapters return", () => {
  const code = codeOnly(read("components/Task1Visual.tsx"));

  it("every Recharts data prop comes from categoryRows or pieSlices", () => {
    const props = [...code.matchAll(/\bdata=\{([^}]*)\}/g)].map((m) => m[1].trim());
    assert.ok(props.length >= 3, `expected the line, bar and pie data props, found ${props.length}`);
    for (const prop of props) {
      assert.match(prop, /^(categoryRows\(spec\)|pieSlices\(spec, pie\))$/, `unexpected data source: ${prop}`);
    }
  });

  it("the table and the data-table alternative come from dataTable", () => {
    assert.match(code, /const table = dataTable\(spec\);/);
  });

  it("series values are read through positional keys, never by series name", () => {
    assert.doesNotMatch(code, /dataKey=\{s\.name\}/);
    assert.match(code, /dataKey=\{seriesKey\(i\)\}/);
  });
});

describe("Phase 3: process diagrams and maps are drawn and marked from the stored spec", () => {
  it("Task1Visual hands a process to ProcessDiagram and a map to MapView", () => {
    const code = codeOnly(read("components/Task1Visual.tsx"));
    assert.match(code, /isProcess\(spec\) \?\s*\(\s*<ProcessDiagram key=\{i\} spec=\{spec\}/);
    assert.match(code, /isMap\(spec\) \?\s*\(\s*<MapView key=\{i\} spec=\{spec\}/);
  });

  it("ProcessDiagram takes every position from processLayout (tested for bounds and overlaps)", () => {
    const code = codeOnly(read("components/ProcessDiagram.tsx"));
    assert.match(code, /processLayout\(spec, 2\)/);
    assert.match(code, /processLayout\(spec, 1\)/);
    // Coordinates in the drawing are read from the layout, never typed in.
    for (const m of code.matchAll(/\b(x|y|cx|cy|width|height)=\{([^}]*)\}/g)) {
      assert.match(m[2], /\b(box|layout|p)\./, `a coordinate not from the layout: ${m[0]}`);
    }
  });

  it("MapView takes every shape and label from mapLayout, and its change list from compareMaps", () => {
    const code = codeOnly(read("components/MapView.tsx"));
    assert.match(code, /mapLayout\(spec, state\)/);
    assert.match(code, /compareMaps\(spec\)/);
    // Shapes, labels, the north arrow and the frame: positions from the layout
    // (shape., label., compass., cx = the compass centre) or the map's corner.
    const drawing = code.slice(code.indexOf("function Shape"), code.indexOf("function Swatch"));
    const coordinates = [...drawing.matchAll(/\b(x|y|cx|cy|rx|ry|r)=\{([^}]*)\}/g)];
    assert.ok(coordinates.length >= 10, "the scan found the drawing's coordinates");
    for (const m of coordinates) {
      assert.match(m[2].trim(), /\b(shape|label|compass|cx|width|height)\b|^0(\.5)?$/, `a position not from the layout: ${m[0]}`);
    }
  });

  it("the prompts route stores what generateTask1 made, with the key features computed by code", () => {
    const code = codeOnly(read("app/api/prompts/route.ts"));
    assert.match(code, /z\.enum\(\[\.\.\.TASK1_VISUAL_SUBTYPES/);
    assert.match(code, /await generateTask1\(/);
    assert.match(code, /keyFeatures: task1KeyFeatures\(generated\.specs\)/);
    assert.match(code, /specs: generated\.specs,/);
  });

  it("marking and coaching get the stored specs, the same object the page draws", () => {
    assert.match(codeOnly(read("app/api/attempts/[id]/mark/route.ts")), /specs: prompt\.specs,/);
    assert.match(codeOnly(read("app/api/attempts/[id]/coach/route.ts")), /specs: prompt\.specs,/);
    assert.match(codeOnly(read("app/write/[attemptId]/page.tsx")), /<Task1Visual specs=\{prompt\.specs\} \/>/);
    const marking = codeOnly(read("lib/marking/task1.ts"));
    assert.match(marking, /groundTruthText\(specs\)/);
    assert.match(marking, /groundTruthText\(options\.specs\)/);
  });
});

describe("the marking routes spend each allowance once", () => {
  it("mark: the attempt claim comes before the allowance, the allowance before Gemini", () => {
    const code = codeOnly(read("app/api/attempts/[id]/mark/route.ts"));
    const claim = code.search(/\bclaimMarking\(/);
    const allowance = code.search(/\bconsumeDailyAllowance\(/);
    const gemini = code.search(/\bmarkTask1\(/);
    assert.ok(claim >= 0 && allowance > claim && gemini > allowance);
  });

  it("mark: every failure after the claim releases it", () => {
    const code = codeOnly(read("app/api/attempts/[id]/mark/route.ts"));
    const catchBlock = code.slice(code.lastIndexOf("catch (error)"));
    assert.match(catchBlock, /releaseMarking\(userId, attemptId, true\)/);
  });

  it("coach: claims no allowance, and calls Gemini only after winning the coaching claim", () => {
    const code = codeOnly(read("app/api/attempts/[id]/coach/route.ts"));
    assert.doesNotMatch(code, /consumeDailyAllowance/);
    const claim = code.search(/\bclaimCoaching\(/);
    const gemini = code.search(/\bcoachTask1\(/);
    assert.ok(claim >= 0 && gemini > claim);
  });
});

describe("lib/db/writing.ts scopes every statement to the caller", () => {
  const source = codeOnly(read("lib/db/writing.ts"));
  const fns = [...source.matchAll(/export async function (\w+)\(/g)];

  it("found the queries", () => assert.ok(fns.length >= 10));

  for (const [i, fn] of fns.entries()) {
    it(`${fn[1]}() uses its userId in the query`, () => {
      const end = i + 1 < fns.length ? fns[i + 1].index : source.length;
      const body = source.slice(fn.index, end);
      const uses = (body.match(/\buserId\b/g) ?? []).length;
      assert.ok(uses >= 2, `${fn[1]} takes userId but does not filter by it`);
    });
  }
});

describe("drafts are saved to the database, not the browser", () => {
  for (const file of ["components/WritingEditor.tsx", "components/useDraft.ts", "components/Task1Generator.tsx", "components/Task2Generator.tsx", "components/FullTestStarter.tsx", "components/FullTestWriter.tsx", "components/FinishTest.tsx", "components/MarkingRunner.tsx", "components/RewriteButton.tsx", "components/RetargetCoaching.tsx", "components/VocabList.tsx", "components/ProgressChart.tsx", "components/Task1Upload.tsx"]) {
    it(file, () => {
      const code = codeOnly(read(file));
      assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB/);
    });
  }
});

describe("lib/db/full-tests.ts scopes every statement to the caller", () => {
  const source = codeOnly(read("lib/db/full-tests.ts"));
  const fns = [...source.matchAll(/export async function (\w+)\(/g)];

  it("found the queries", () => assert.ok(fns.length >= 4));

  for (const [i, fn] of fns.entries()) {
    it(`${fn[1]}() uses its userId in the query`, () => {
      const end = i + 1 < fns.length ? fns[i + 1].index : source.length;
      const body = source.slice(fn.index, end);
      const uses = (body.match(/\buserId\b/g) ?? []).length;
      assert.ok(uses >= 2, `${fn[1]} takes userId but does not filter by it`);
    });
  }

  it("createFullTest only uses prompts the caller may see, of the right task", () => {
    const body = source.slice(source.indexOf("export async function createFullTest"));
    assert.match(body, /task_type = 'task1' and \(user_id = \$\{userId\} or user_id is null\)/);
    assert.match(body, /task_type = 'task2' and \(user_id = \$\{userId\} or user_id is null\)/);
  });
});

describe("Phase 4: Task 2 and the full test", () => {
  it("the mark route sends a Task 2 prompt to markTask2 with its parts checklist, after the claim and the allowance", () => {
    const code = read("app/api/attempts/[id]/mark/route.ts");
    assert.match(code, /prompt\.taskType === "task2"\s*\?\s*await markTask2\(\{/);
    assert.match(code, /parts: prompt\.answerKey\.parts \?\? \[\]/);
    assert.match(code, /positionRequired: prompt\.answerKey\.positionRequired \?\? false/);
    const claim = code.search(/\bclaimMarking\(/);
    const allowance = code.search(/\bconsumeDailyAllowance\(/);
    const gemini = code.search(/\bmarkTask2\(/);
    assert.ok(claim >= 0 && allowance > claim && gemini > allowance);
  });

  it("the coach route sends a Task 2 prompt to coachTask2, after winning the coaching claim", () => {
    const code = codeOnly(read("app/api/attempts/[id]/coach/route.ts"));
    const claim = code.search(/\bclaimCoaching\(/);
    const gemini = code.search(/\bcoachTask2\(/);
    assert.ok(claim >= 0 && gemini > claim);
  });

  it("scoring stays target-blind: markTask2 takes no target band", () => {
    const code = codeOnly(read("lib/marking/task2.ts"));
    const start = code.indexOf("export async function markTask2");
    const end = code.indexOf("export const TASK2_MODEL_ANSWER_MIN_WORDS");
    assert.ok(start >= 0 && end > start);
    assert.doesNotMatch(code.slice(start, end), /targetBand/);
  });

  it("the Task 2 question route generates only after the allowance is spent", () => {
    const code = codeOnly(read("app/api/prompts/task2/route.ts"));
    const allowance = code.search(/\bconsumeDailyAllowance\(/);
    const gemini = code.search(/\bgenerateTask2\(/);
    assert.ok(allowance >= 0 && gemini > allowance);
  });

  it("starting and handing in a full test call no model and spend no allowance", () => {
    for (const file of ["app/api/tests/route.ts", "app/api/tests/[id]/submit/route.ts"]) {
      const code = codeOnly(read(file));
      assert.doesNotMatch(code, /consumeDailyAllowance|generateJson|generateTask|markTask|coachTask/, file);
    }
  });

  it("the Writing band is computed in code from the two task bands, by writingBand", () => {
    const lib = codeOnly(read("lib/full-test.ts"));
    assert.match(lib, /return writingBand\(task1Band, task2Band\);/);
    const page = codeOnly(read("app/test/[testId]/results/page.tsx"));
    assert.match(page, /fullTestWritingBand\(eval1\?\.taskBand \?\? null, eval2\?\.taskBand \?\? null\)/);
  });

  it("a full-test attempt is written on the full test's screen, under its clock", () => {
    const page = codeOnly(read("app/write/[attemptId]/page.tsx"));
    assert.match(page, /if \(test\) redirect\(`\/test\/\$\{test\.id\}`\);/);
  });

  it("the full test is written under exam conditions: no spellcheck, no checklist", () => {
    const code = codeOnly(read("components/FullTestWriter.tsx"));
    assert.match(code, /spellCheck=\{false\}/);
    assert.match(code, /showParts=\{false\}/);
  });

  it("exam mode hides the Task 2 checklist on the single-task screen", () => {
    const code = read("app/write/[attemptId]/page.tsx");
    assert.match(code, /showParts=\{attempt\.mode !== "exam"\}/);
  });
});

for (const file of ["lib/db/progress.ts", "lib/db/vocab.ts"]) {
  describe(`${file} scopes every statement to the caller`, () => {
    const source = codeOnly(read(file));
    const fns = [...source.matchAll(/export async function (\w+)\(/g)];

    it("found the queries", () => assert.ok(fns.length >= 4));

    for (const [i, fn] of fns.entries()) {
      it(`${fn[1]}() uses its userId in the query`, () => {
        const end = i + 1 < fns.length ? fns[i + 1].index : source.length;
        const body = source.slice(fn.index, end);
        const uses = (body.match(/\buserId\b/g) ?? []).length;
        assert.ok(uses >= 2, `${fn[1]} takes userId but does not filter by it`);
      });
    }
  });
}

describe("Phase 5: a new target band changes the coaching, never the scores", () => {
  const retarget = codeOnly(read("app/api/attempts/[id]/retarget/route.ts"));

  it("retarget: session, then the coaching claim, then the allowance, then Gemini", () => {
    const session = retarget.search(/\brequireUser\(/);
    const claim = retarget.search(/\bclaimCoaching\(userId, evaluation\.id, targetBand\)/);
    const allowance = retarget.search(/\bconsumeDailyAllowance\(/);
    const gemini = Math.min(retarget.search(/\bcoachTask1\(/), retarget.search(/\bcoachTask2\(/));
    assert.ok(session >= 0 && claim > session && allowance > claim && gemini > allowance);
  });

  it("retarget never marks: no marking pass, no new evaluation, no marking claim", () => {
    assert.doesNotMatch(retarget, /\bmarkTask[12]\(|\bsaveEvaluation\(|\bclaimMarking\(|\bgenerateJson\(/);
  });

  it("retarget: every failure after the claim releases it (which restores the previous coaching)", () => {
    const catchBlock = retarget.slice(retarget.lastIndexOf("catch (error)"));
    assert.match(catchBlock, /releaseCoaching\(userId, evaluationId\)/);
    const releases = (retarget.match(/\breleaseCoaching\(/g) ?? []).length;
    assert.ok(releases >= 3, "the allowance refusal, the missing prompt and the catch each release");
  });

  it("retarget coaches at the requested band, and the attempt's target follows it", () => {
    assert.match(retarget, /coachTask2\(\{\s*targetBand,/);
    assert.match(retarget, /coachTask1\(\{\s*targetBand,/);
    assert.match(retarget, /saveCoaching\(userId, \{ evaluationId: evaluation\.id, attemptId: id, targetBand, model, coaching \}\)/);
  });

  it("saveCoaching writes the coaching, the attempt's target, mistakes and vocabulary, never the scores", () => {
    const source = codeOnly(read("lib/db/writing.ts"));
    const start = source.indexOf("export async function saveCoaching");
    const body = source.slice(start, source.indexOf("\n}\n", start));
    assert.ok(body.includes("await db.batch(statements)"), "the slice covers the whole function");
    assert.doesNotMatch(body, /criteria|taskBand:|task_band|capsApplied|claimCheck/);
    assert.match(body, /\.set\(\{ coaching: ready \}\)/);
    assert.match(body, /\.set\(\{ targetBand: input\.targetBand/);
    assert.match(body, /db\.delete\(mistakes\)\.where\(and\(eq\(mistakes\.attemptId, input\.attemptId\), eq\(mistakes\.userId, userId\)\)\)/);
  });

  it("the marking passes never see a target band", () => {
    for (const file of ["lib/marking/task1.ts", "lib/marking/task2.ts"]) {
      const source = codeOnly(read(file));
      const mark = source.indexOf("export async function mark");
      const coachSection = source.indexOf("COACHING_SYSTEM");
      assert.ok(mark >= 0 && coachSection > 0, file);
      const markBody = source.slice(mark, source.indexOf("\n}\n", mark));
      assert.doesNotMatch(markBody, /targetBand|TARGET/i, `${file}: the mark function must not mention the target`);
    }
  });
});

describe("Phase 5: rewrite and compare, progress, mistakes, vocabulary", () => {
  it("a rewrite copies only the caller's own submitted answer", () => {
    const source = codeOnly(read("lib/db/writing.ts"));
    const body = source.slice(source.indexOf("export async function createRewrite"));
    assert.match(body, /join attempts s on s\.id = \$\{input\.sourceAttemptId\} and s\.user_id = u\.id and s\.final_text is not null/);
    assert.match(body, /'practice'::attempt_mode/);
  });

  it("the vocab routes carry no Gemini call and no allowance", () => {
    for (const file of ["app/api/vocab/route.ts", "app/api/vocab/[id]/route.ts"]) {
      const code = codeOnly(read(file));
      assert.doesNotMatch(code, /consumeDailyAllowance|generateJson|markTask|coachTask/, file);
    }
  });

  it("every progress chart has a table of the same numbers beside it", () => {
    const page = read("app/progress/page.tsx");
    const charts = (page.match(/<ProgressChart /g) ?? []).length;
    const tables = (page.match(/<table className="data-table/g) ?? []).length;
    assert.ok(charts >= 2 && tables >= charts, `${charts} charts, ${tables} tables`);
    assert.match(read("components/ProgressChart.tsx"), /className="chart" aria-hidden="true"/);
  });

  it("the Writing band on the progress page comes from fullTestWritingBand", () => {
    assert.match(codeOnly(read("lib/db/progress.ts")), /fullTestWritingBand\(task1, task2\)/);
  });
});
