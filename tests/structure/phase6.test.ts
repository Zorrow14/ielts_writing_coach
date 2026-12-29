/**
 * Phase 6 rules that live in the source: an uploaded image is processed and
 * discarded, never stored (CLAUDE.md hard rule), and every chart has a
 * data-table alternative (plan Phase 6, hardening).
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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

/** Comments blanked, strings kept (import paths are strings). */
function noComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length)).replace(/(^|[^:])\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(full)) out.push(relative(ROOT, full).split("\\").join("/"));
  }
  return out;
}

const imports = (source: string) => [...noComments(source).matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);

// ---------------------------------------------------------------------------
// Uploads are never stored
// ---------------------------------------------------------------------------

describe("an uploaded image is processed and discarded", () => {
  const EXTRACT = "app/api/prompts/extract/route.ts";
  const extractRoute = read(EXTRACT);

  it("the reading route touches no table: no db module, no query builder", () => {
    for (const path of imports(extractRoute)) {
      assert.ok(!/^@\/lib\/db(\/|$)/.test(path), `${EXTRACT} imports ${path}`);
    }
    assert.doesNotMatch(codeOnly(extractRoute), /\bgetDb\s*\(|\.insert\s*\(|\.update\s*\(|\bsql`/);
  });

  it("nothing on the upload path writes a file or uses blob storage", () => {
    for (const file of [EXTRACT, "app/api/prompts/upload/route.ts", "lib/task1/extract.ts", "lib/task1/upload.ts", "lib/task1/map-list.ts", "lib/task1/map-single.ts", "components/Task1Upload.tsx", "components/MapListFields.tsx", "components/MapSingleFields.tsx", "components/MapSingleView.tsx"]) {
      const source = read(file);
      for (const path of imports(source)) {
        assert.ok(!/^(node:)?fs(\/promises)?$|@vercel\/blob|^node:os$/.test(path), `${file} imports ${path}`);
      }
      assert.doesNotMatch(codeOnly(source), /\bwriteFile|\bcreateWriteStream|\bput\s*\(/, file);
    }
  });

  it("only the image's size and type reach the request log", () => {
    const code = codeOnly(extractRoute);
    const logCalls = [...code.matchAll(/\blog\.(note|warn|error)\s*\(/g)];
    assert.ok(logCalls.length >= 1, "expected the extraction to be noted");
    for (const call of logCalls) {
      const args = code.slice(call.index, code.indexOf(");", call.index));
      // Field names aside, the only value that may mention the image is its length.
      const values = args.replace(/\b\w+\s*:/g, "").replace(/\bbytes\.length\b/g, "");
      assert.doesNotMatch(values, /\b(bytes|file|form|image)\b/, "an image value in a log call");
    }
  });

  it("the save route takes JSON figures only, never an image or form data", () => {
    const code = codeOnly(read("app/api/prompts/upload/route.ts"));
    assert.doesNotMatch(code, /\bformData\s*\(|\barrayBuffer\s*\(|\bextractVisual\b/);
    assert.match(code, /readBody\(request, log, confirmedDraftSchema/);
  });

  it("the image goes to Gemini with store: false", () => {
    const gemini = codeOnly(read("lib/gemini/index.ts"));
    assert.match(gemini, /store:\s*false/);
    assert.match(gemini, /type:\s*"\s*"\s*as const,\s*data:\s*Buffer\.from\(options\.image\.data\)/);
  });

  it("the browser decodes the photo without a blob: URL and keeps it out of storage", () => {
    const code = codeOnly(read("components/Task1Upload.tsx"));
    assert.match(code, /createImageBitmap\(file\)/);
    assert.doesNotMatch(code, /createObjectURL|localStorage|sessionStorage|indexedDB/);
  });
});

// ---------------------------------------------------------------------------
// Every chart has a data-table alternative
// ---------------------------------------------------------------------------

describe("every chart has a data-table alternative", () => {
  const files = [...walk(join(ROOT, "components")), ...walk(join(ROOT, "app"))];
  const rechartsUsers = files.filter((file) => imports(read(file)).includes("recharts"));

  it("finds the Recharts components, so the guard is not vacuous", () => {
    assert.deepEqual(rechartsUsers.sort(), ["components/ProgressChart.tsx", "components/Task1Visual.tsx"]);
  });

  it("every drawn chart area is hidden from screen readers, which read the table instead", () => {
    for (const file of files) {
      const source = read(file);
      for (const m of source.matchAll(/<div className="chart"([^>]*)>/g)) {
        assert.match(m[1], /aria-hidden="true"/, `${file}: a .chart without aria-hidden`);
      }
    }
  });

  it("a hidden chart cannot take keyboard focus: every Recharts chart turns its accessibility layer off", () => {
    // Recharts 3 makes the chart svg focusable by default; inside aria-hidden
    // that is a focus stop screen-reader users cannot hear (axe: aria-hidden-focus).
    for (const file of rechartsUsers) {
      const roots = [...read(file).matchAll(/<(LineChart|BarChart|PieChart|AreaChart|ComposedChart)\b([^>]*)>/g)];
      assert.ok(roots.length >= 1, file);
      for (const root of roots) assert.match(root[2], /accessibilityLayer=\{false\}/, `${file}: <${root[1]}>`);
      // A pie's slice group has a tab stop of its own.
      for (const pie of read(file).matchAll(/<Pie\b([^>]*)>/g)) assert.match(pie[1], /rootTabIndex=\{-1\}/, `${file}: <Pie>`);
    }
  });

  it("Task1Visual: a table is the table itself; every other chart offers the data table beside it", () => {
    const code = codeOnly(read("components/Task1Visual.tsx"));
    const chartView = code.slice(code.indexOf("export function ChartView"), code.indexOf("export default function Task1Visual"));
    assert.equal([...chartView.matchAll(/<DataTableView spec=\{spec\} \/>/g)].length, 2);
    assert.match(chartView, /<details className="[^"]*">/);
    assert.match(chartView, /aria-describedby=\{descriptionId\}/);
  });

  it("every page that draws a ProgressChart also renders the figures as a table", () => {
    const pages = files.filter((file) => /<ProgressChart\b/.test(read(file)));
    assert.ok(pages.length >= 1, "no page draws a ProgressChart");
    for (const page of pages) {
      const source = read(page);
      const charts = [...source.matchAll(/<ProgressChart\b/g)].length;
      const tables = [...source.matchAll(/<table\b/g)].length;
      assert.ok(tables >= charts, `${page}: ${charts} charts but ${tables} tables`);
    }
  });

  it("an uploaded map's change list is hidden until the answer is handed in", () => {
    const view = codeOnly(read("components/MapListView.tsx"));
    assert.ok(view.indexOf("spec.changes") > view.indexOf("{showChanges ?"), "changes drawn outside the showChanges guard");
    assert.match(codeOnly(read("components/Task1Visual.tsx")), /showChanges = false/);
    for (const file of ["app/write/[attemptId]/page.tsx", "components/FullTestWriter.tsx", "components/Task1Upload.tsx"]) {
      assert.doesNotMatch(codeOnly(read(file)), /showChanges/, file);
    }
    assert.match(read("app/history/[attemptId]/page.tsx"), /showChanges=\{attempt\.status !== "drafting"\}/);
    assert.match(codeOnly(read("app/results/[attemptId]/page.tsx")), /<Task1Visual specs=\{prompt\.specs\} showChanges \/>/);
  });

  it("a single map's comparisons are hidden until the answer is handed in, and no map spec has room for an image", () => {
    const view = codeOnly(read("components/MapSingleView.tsx"));
    assert.ok(view.indexOf("spec.comparisons") > view.indexOf("{showComparisons ?"), "comparisons drawn outside the guard");
    assert.match(codeOnly(read("components/Task1Visual.tsx")), /<MapSingleView key=\{i\} spec=\{spec\} showComparisons=\{showChanges\} \/>/);
    for (const file of ["lib/task1/map-list.ts", "lib/task1/map-single.ts", "components/MapSingleFields.tsx", "components/MapSingleView.tsx"]) {
      assert.doesNotMatch(codeOnly(read(file)), /\b(image|photo|picture|preview|base64|bytes|blob)\b\s*[?:=]/i, file);
      assert.doesNotMatch(codeOnly(read(file)), /<img\b|localStorage|sessionStorage|fetch\(/, file);
    }
  });

  it("a generated map of sites: drawn from its layout, comparisons computed by code and hidden until hand-in, nothing stored but the spec", () => {
    const view = codeOnly(read("components/MapSitesView.tsx"));
    assert.match(view, /sitesLayout\(spec\)/);
    assert.ok(view.indexOf("compareSites(spec)") > view.indexOf("{showComparisons ?"), "comparisons drawn outside the guard");
    assert.match(codeOnly(read("components/Task1Visual.tsx")), /<MapSitesView key=\{i\} spec=\{spec\} index=\{i\} showComparisons=\{showChanges\} \/>/);
    assert.doesNotMatch(codeOnly(read("components/Task1Generator.tsx")), /showChanges/);
    // Gemini is never asked for a comparison: its reply has no field for one.
    const schema = noComments(read("lib/task1/sites-generator.ts"));
    assert.match(schema, /required: \["topic", "use", "setting", "title", "features"\]/);
    assert.doesNotMatch(codeOnly(read("lib/task1/sites-generator.ts")), /compareSites|comparisons/);
    for (const file of ["lib/task1/map-sites.ts", "lib/task1/sites-generator.ts", "components/MapSitesView.tsx"]) {
      assert.doesNotMatch(codeOnly(read(file)), /<img\b|localStorage|sessionStorage|\bfetch\(|\bgetDb\b|writeFile|toDataURL/, file);
      for (const path of imports(read(file))) assert.ok(!/(^|\/)db(\/|$)|@vercel\/blob|^(node:)?fs/.test(path), `${file} imports ${path}`);
    }
  });

  it("process diagrams and maps: the drawing is hidden, a text description is linked", () => {
    for (const file of ["components/ProcessDiagram.tsx", "components/MapView.tsx", "components/MapSitesView.tsx"]) {
      const source = read(file);
      for (const m of source.matchAll(/<svg\b([^>]*)>/g)) {
        assert.match(m[1], /aria-hidden="true"/, `${file}: an svg without aria-hidden`);
      }
      assert.match(source, /aria-describedby=\{descriptionId\}/, file);
      assert.match(source, /<p id=\{descriptionId\} className="visually-hidden">/, file);
    }
  });
});
