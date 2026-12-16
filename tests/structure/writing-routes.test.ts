/**
 * Phase 2 rules that live in the source, read the way the other structure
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
  for (const file of ["components/Task1Editor.tsx", "components/Task1Generator.tsx", "components/MarkingRunner.tsx"]) {
    it(file, () => {
      const code = codeOnly(read(file));
      assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB/);
    });
  }
});
