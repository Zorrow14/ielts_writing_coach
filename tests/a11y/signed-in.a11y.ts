/**
 * Phase 6 done-when: "Signed-in pages pass an automated accessibility check."
 *
 *   npm run a11y                      against http://127.0.0.1:3100
 *   A11Y_BASE_URL=http://127.0.0.1:3000 npm run a11y
 *
 * Needs a production server on this machine, on the same DATABASE_URL and
 * AUTH_SECRET (the npm script reads .env.local):
 *
 *   npm run build
 *   AUTH_TRUST_HOST=true npx next start -p 3100 -H 127.0.0.1
 *
 * Not `next dev`: the dev server reloads open pages when the test build
 * writes .testbuild/, and injects its own overlay, which is not the app.
 *
 * It creates a throwaway user with real data (drafts, a
 * marked Task 1 and Task 2, mistakes, vocabulary, a running full test), signs
 * in by minting a session cookie, and runs axe-core (WCAG 2.2 A and AA rules)
 * on every signed-in page at a phone and a desktop width, in the light and the
 * dark theme. The upload confirm step is reached with a fixture draft in place
 * of the Gemini reply, so no AI call is made. Everything it created is deleted
 * at the end, pass or fail.
 *
 * Safety, after the speaking app's scripts/sweep/safety.ts: it refuses to run
 * with VERCEL_ENV set, against any host but this machine, or with a
 * DATABASE_URL that points at the production branch.
 *
 * Not a *.test.ts file, so `npm run test` never runs it.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import { inArray, sql } from "drizzle-orm";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { getDb } from "../../lib/db";
import { createFullTest } from "../../lib/db/full-tests";
import { users } from "../../lib/db/schema";
import { addVocab } from "../../lib/db/vocab";
import {
  claimCoaching,
  claimReanalysis,
  createAttempt,
  insertTask1Prompt,
  insertTask2Prompt,
  saveCoaching,
  saveDraft,
  saveEvaluation,
  saveRecoach,
  submitAttempt,
} from "../../lib/db/writing";
import { codeChecks } from "../../lib/marking/bands";
import type { CoachingOutput, StoredCriteria } from "../../lib/marking/shapes";
import { task1Question } from "../../lib/task1/spec";
import type { UploadDraft } from "../../lib/task1/upload";
import { task1KeyFeatures, type VisualSpec } from "../../lib/task1/visual";
import { customAnswerKey, customTopic } from "../../lib/task2/custom";
import { buildTask2 } from "../../lib/task2/spec";
import { MAP, MAP_LIST, MAP_SINGLE, MAP_SITES, PROCESS_LINEAR, PROCESS_UPLOAD_LONG } from "../unit/task1-diagram-fixtures";
import { BAR, LINE, PIE, TABLE } from "../unit/task1-fixtures";
import { PASTED_TYPES, RECORDED } from "../unit/task2-custom-fixtures";

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

const BASE = (process.env.A11Y_BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
/** The production branch's endpoint (CLAUDE.md, Infrastructure). */
const PRODUCTION_ENDPOINT = "ep-autumn-wave-bihv1qdt";

function refusal(): string | null {
  if (process.env.VERCEL_ENV !== undefined) return "VERCEL_ENV is set; the accessibility check runs on this machine only.";
  let host: string;
  try {
    host = new URL(BASE).hostname;
  } catch {
    return `A11Y_BASE_URL is not a URL.`;
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) return `A11Y_BASE_URL must be this machine, not ${host}.`;
  const db = process.env.DATABASE_URL;
  if (!db) return "DATABASE_URL is not set (the npm script reads it from .env.local).";
  if (db.includes(PRODUCTION_ENDPOINT)) return "DATABASE_URL points at the production branch; use the dev branch.";
  if (!process.env.AUTH_SECRET) return "AUTH_SECRET is not set.";
  return null;
}

const refused = refusal();
if (refused) {
  console.error(`a11y: refusing to run. ${refused}`);
  process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Seed data
// ---------------------------------------------------------------------------

const createdUsers: string[] = [];

async function seedUser(role: "user" | "admin"): Promise<string> {
  const [row] = await getDb()
    .insert(users)
    .values({ email: `a11y-${role}-${randomUUID()}@example.test`, role, emailVerifiedAt: new Date() })
    .returning({ id: users.id });
  createdUsers.push(row.id);
  return row.id;
}

const LIMITS = { task1: 1200, task2: 2400 };

const ESSAY_T1 =
  "The bar chart compares weekly hours of sport by age group, and the pie charts show how electricity was generated in Rivania in 2005 and 2025.\n\nOverall, younger people did more sport, and renewable sources grew sharply while coal fell.\n\nMen aged 16 to 24 did the most sport, at 6.5 hours a week, and the figure fell with age to 2.4 hours for men over 65. Women followed the same pattern.\n\nCoal fell from 48% to 18% of electricity, while wind rose from 6% to 26% and solar from 2% to 17%.";

const ESSAY_T2 =
  "Some people believe young children should not be given homework. I partly agree.\n\nPlay matters for young children, because it builds social skills.\n\nHowever, a little homework teaches routine.\n\nIn conclusion, homework should be short and occasional.";

function criteria(ta: number, cc: number, lr: number, gra: number): StoredCriteria {
  const c = (band: number) => ({
    band,
    modelBand: band,
    evidence: ["“Overall, younger people did more sport”"],
    whyNotNextBand: "Some comparisons are listed rather than grouped.",
  });
  return { task_achievement: c(ta), coherence_cohesion: c(cc), lexical_resource: c(lr), grammatical_range_accuracy: c(gra) };
}

function coaching(): CoachingOutput {
  return {
    topFixes: ["Group the figures by trend.", "Add one comparison per paragraph.", "Vary the verbs of change."],
    corrections: [
      { original: "a homework", correction: "homework", category: "countability", reason: "Homework is uncountable." },
      { original: "more higher", correction: "higher", category: "word_form", reason: "Use one comparative." },
    ],
    paragraphRewrite: { original: "Coal fell from 48% to 18%.", rewritten: "Coal's share fell steeply, from 48% to 18%." },
    vocabulary: [
      { phrase: "a sharp rise", meaning: "a fast increase", example: "Wind power saw a sharp rise." },
      { phrase: "account for", meaning: "make up", example: "Coal accounted for 48%." },
    ],
    modelAnswer: "The bar chart shows weekly hours of sport by age group, and the pie charts compare electricity sources in 2005 and 2025.",
  };
}

async function task1Prompt(userId: string, subtype: Parameters<typeof insertTask1Prompt>[1]["subtype"], specs: VisualSpec[], topic: string) {
  return insertTask1Prompt(userId, {
    subtype,
    topic,
    questionText: task1Question(`The ${specs.length > 1 ? "visuals" : "visual"} below show ${topic.toLowerCase()}.`),
    specs,
    answerKey: { keyFeatures: task1KeyFeatures(specs) },
  });
}

async function task2Prompt(userId: string) {
  const q = buildTask2("opinion", {
    topic: "Homework",
    statement: "Young children should not be given homework, because their time after school is better spent on play and family life.",
    viewA: "",
    viewB: "",
    questions: [],
  }).question;
  return insertTask2Prompt(userId, { subtype: "opinion", topic: q.topic, questionText: q.questionText, answerKey: q.answerKey });
}

/** The learner's own question, with the reading a real reply gave. */
const CUSTOM = { text: PASTED_TYPES[1].text, reply: RECORDED.discussion };

async function customPrompt(userId: string) {
  return insertTask2Prompt(userId, {
    subtype: "discussion",
    topic: customTopic(CUSTOM.text, "discussion"),
    questionText: CUSTOM.text,
    answerKey: customAnswerKey(CUSTOM.reply),
  });
}

async function drafting(userId: string, promptId: string, text: string): Promise<string> {
  const attemptId = await createAttempt(userId, { promptId, mode: "practice", timeLimits: LIMITS });
  assert.ok(attemptId);
  await saveDraft(userId, attemptId, { draftText: text, timeUsedSec: 240 });
  return attemptId;
}

async function markedWithCoaching(userId: string, promptId: string, text: string, minWords: number, band: number) {
  const attemptId = await drafting(userId, promptId, text);
  const wordCount = text.split(/\s+/).length;
  assert.equal(await submitAttempt(userId, attemptId, { finalText: text, wordCount, timeUsedSec: 900 }), "submitted");
  const evaluationId = await saveEvaluation(userId, attemptId, {
    rubricVersion: "a11y-fixture",
    textModel: "fixture",
    claimCheck: {
      codeChecks: codeChecks({ text, minWords, timeLimitSec: LIMITS.task1, timeUsedSec: 900 }),
      claims: [],
      overview: { present: true, quote: "Overall, younger people did more sport" },
      keyFeatures: [],
    },
    criteria: criteria(band, band, band + 0.5, band),
    taskBand: band,
    capsApplied: [],
  });
  assert.ok(evaluationId);
  assert.ok(await claimCoaching(userId, evaluationId));
  await saveCoaching(userId, { evaluationId, attemptId, targetBand: "7.0", model: "fixture", coaching: coaching() });
  return { attemptId, evaluationId };
}

/**
 * Phase 8: a re-mark (new scores, coached) and a re-coach at 9 (same scores),
 * so the attempt page shows three evaluations, the compare form and the diff.
 */
async function reanalysed(userId: string, attemptId: string, text: string) {
  assert.ok(await claimReanalysis(userId, attemptId));
  const remark = await saveEvaluation(userId, attemptId, {
    rubricVersion: "a11y-fixture-2",
    textModel: "fixture",
    claimCheck: {
      codeChecks: codeChecks({ text, minWords: 150, timeLimitSec: LIMITS.task1, timeUsedSec: 900 }),
      claims: [],
      overview: { present: true, quote: "Overall, younger people did more sport" },
      keyFeatures: [],
    },
    criteria: criteria(6.5, 6, 6.5, 6),
    taskBand: 6.5,
    capsApplied: [],
  });
  assert.ok(remark);
  assert.ok(await claimCoaching(userId, remark));
  await saveCoaching(userId, { evaluationId: remark, attemptId, targetBand: "7.0", model: "fixture", coaching: coaching() });
  assert.ok(await claimReanalysis(userId, attemptId));
  assert.ok(
    await saveRecoach(userId, { sourceEvaluationId: remark, attemptId, targetBand: "9.0", model: "fixture", coaching: coaching() }),
  );
}

type Seeded = { user: string; admin: string; pages: string[]; deleteDialogPage: string };

async function seed(): Promise<Seeded> {
  const user = await seedUser("user");
  const admin = await seedUser("admin");

  const mixed = await task1Prompt(user, "mixed", [BAR, PIE], "Sport and electricity");
  const lineTable = await task1Prompt(user, "mixed", [LINE, TABLE], "Water use");
  const process = await task1Prompt(user, "process", [PROCESS_LINEAR], "A production process");
  const map = await task1Prompt(user, "map", [MAP], "Changes to a town");
  const longProcess = await task1Prompt(user, "process", [PROCESS_UPLOAD_LONG], "Instant coffee");
  const mapList = await task1Prompt(user, "map", [MAP_LIST], "Harlow Bay");
  const mapSingle = await task1Prompt(user, "map", [MAP_SINGLE], "Two school sites");
  const mapSites = await task1Prompt(user, "map", [MAP_SITES], "School sites in Ferndale");
  const essay = await task2Prompt(user);

  const t1Marked = (await markedWithCoaching(user, mixed, ESSAY_T1, 150, 6)).attemptId;
  const t2Marked = (await markedWithCoaching(user, essay, ESSAY_T2, 250, 6.5)).attemptId;
  await reanalysed(user, t1Marked, ESSAY_T1);
  const t1Draft = await drafting(user, lineTable, "The graph shows water use in three cities.");
  const processDraft = await drafting(user, process, "The diagram shows how the product is made.");
  const mapDraft = await drafting(user, map, "The maps show how the town changed.");
  const longProcessDraft = await drafting(user, longProcess, "The diagram shows how instant coffee is made.");
  const mapListDraft = await drafting(user, mapList, "The maps show how the village changed.");
  const mapListMarked = (await markedWithCoaching(user, mapList, ESSAY_T1, 150, 6)).attemptId;
  const mapSingleDraft = await drafting(user, mapSingle, "The map shows two sites for a school.");
  const mapSingleMarked = (await markedWithCoaching(user, mapSingle, ESSAY_T1, 150, 6)).attemptId;
  const mapSitesDraft = await drafting(user, mapSites, "The map shows two sites for a school.");
  const mapSitesMarked = (await markedWithCoaching(user, mapSites, ESSAY_T1, 150, 6)).attemptId;
  const t2Draft = await drafting(user, essay, "Some people think homework is unnecessary.");
  const customDraft = await drafting(user, await customPrompt(user), "Some people want car-free city centres.");
  await addVocab(user, { phrase: "level off", meaning: "stop rising or falling", example: "Sales levelled off in 2010." });

  const testId = await createFullTest(user, { task1PromptId: lineTable, task2PromptId: essay });
  assert.ok(testId);

  return {
    user,
    admin,
    deleteDialogPage: `/history/${t2Marked}`,
    pages: [
      "/",
      "/new/task1",
      "/new/task1/upload",
      "/new/task2",
      "/new/task2/custom",
      "/new/test",
      `/write/${t1Draft}`,
      `/write/${processDraft}`,
      `/write/${mapDraft}`,
      `/write/${longProcessDraft}`,
      `/write/${mapListDraft}`,
      `/results/${mapListMarked}`,
      `/write/${mapSingleDraft}`,
      `/results/${mapSingleMarked}`,
      `/write/${mapSitesDraft}`,
      `/results/${mapSitesMarked}`,
      `/write/${t2Draft}`,
      `/write/${customDraft}`,
      `/history/${customDraft}`,
      `/results/${t1Marked}`,
      `/results/${t2Marked}`,
      `/test/${testId}`,
      "/history",
      "/history?task=test",
      `/history/${t1Marked}`,
      `/history/${t2Marked}`,
      `/history/${t1Draft}`,
      "/progress",
      "/mistakes",
      "/vocab",
      "/settings",
    ],
  };
}

async function cleanup() {
  if (createdUsers.length === 0) return;
  // Every user-owned row cascades from users.
  await getDb().delete(users).where(inArray(users.id, createdUsers));
  const left = await getDb().execute(sql`select count(*)::int as n from users where email like 'a11y-%@example.test'`);
  console.log(`a11y: cleaned up; ${(left.rows[0] as { n: number }).n} a11y users left on this branch.`);
}

// ---------------------------------------------------------------------------
// Session: the cookie Auth.js would set at sign-in (lib/auth/token-state.ts)
// ---------------------------------------------------------------------------

const COOKIE = "authjs.session-token";

async function sessionCookie(userId: string, role: "user" | "admin"): Promise<string> {
  const { encode } = await import("next-auth/jwt");
  const r = await getDb().execute(sql`select session_version from users where id = ${userId}`);
  const sv = Number((r.rows[0] as { session_version: number }).session_version);
  return encode({
    token: { sub: userId, appUserId: userId, sv, state: "ok", role },
    secret: process.env.AUTH_SECRET as string,
    salt: COOKIE,
  });
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844, theme: "light" },
  { name: "desktop", width: 1280, height: 900, theme: "light" },
  { name: "desktop-dark", width: 1280, height: 900, theme: "dark" },
] as const;

/** WCAG 2.0, 2.1 and 2.2, levels A and AA. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

type Finding = { where: string; rule: string; impact: string; help: string; nodes: string[] };

async function audit(page: Page, where: string): Promise<Finding[]> {
  // A dev server may reload a page right after compiling it for the first
  // time; axe then loses its frame. Wait for the reload and try again.
  let results: Awaited<ReturnType<AxeBuilder["analyze"]>> | undefined;
  for (let attempt = 1; !results; attempt += 1) {
    try {
      results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    } catch (error) {
      if (attempt >= 3 || !/context was destroyed|navigation/i.test(String(error))) throw error;
      await page.waitForLoadState("load");
      await page.waitForTimeout(1500);
    }
  }
  return results.violations.map((v) => ({
    where,
    rule: v.id,
    impact: v.impact ?? "unknown",
    help: v.help,
    nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(" ")}${n.failureSummary ? ` :: ${n.failureSummary.split("\n").slice(1).join(" ").trim()}` : ""}`),
  }));
}

async function visit(page: Page, path: string) {
  const response = await page.goto(`${BASE}${path}`, { waitUntil: "load" });
  assert.ok(response && response.status() < 400, `${path} answered ${response?.status()}`);
  const landed = new URL(page.url()).pathname;
  assert.equal(landed, path.split("?")[0], `${path} redirected to ${landed}: the session was not accepted`);
  // Recharts measures its container after the first paint.
  await page.waitForTimeout(700);
}

/**
 * A small bar chart drawn by the browser itself, as PNG bytes: a real image
 * for the upload form to decode. The reply to it is the fixture below.
 */
async function testPicture(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 160;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, 240, 160);
    c.fillStyle = "#335c99";
    [60, 110, 80, 140].forEach((h, i) => c.fillRect(20 + i * 55, 150 - h, 35, h));
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

const UPLOAD_DRAFTS: Array<{ name: string; draft: UploadDraft }> = [
  { name: "charts", draft: { description: "The charts below show weekly hours of sport and sources of electricity.", specs: [BAR, PIE] } },
  { name: "process", draft: { description: "The diagram below shows how a product is made.", specs: [PROCESS_LINEAR] } },
  {
    name: "process with long labels",
    draft: { description: "The diagram below shows how instant coffee is produced.", specs: [PROCESS_UPLOAD_LONG] },
  },
  { name: "maps", draft: { description: "The maps below show changes to the village of Harlow Bay.", specs: [MAP_LIST] } },
  { name: "single map", draft: { description: "The map shows a city where two locations are proposed for a school.", specs: [MAP_SINGLE] } },
];

async function uploadConfirm(page: Page, draft: UploadDraft) {
  await page.route("**/api/prompts/extract", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ draft, usage: { used: 1, cap: 40 } }) }),
  );
  await visit(page, "/new/task1/upload");
  await page.setInputFiles("#upload-image", { name: "chart.png", mimeType: "image/png", buffer: await testPicture(page) });
  await page.getByRole("button", { name: "Read the image" }).click();
  const checked = page.getByRole("heading", { name: "Check what was read" });
  const failed = page.locator(".alert[role=alert]");
  await checked.or(failed).first().waitFor({ timeout: 15_000 });
  if (await failed.isVisible()) throw new Error(`the upload page showed: ${await failed.innerText()}`);
  await page.waitForTimeout(700);
  await page.unroute("**/api/prompts/extract");
}

/** The confirm form for a pasted question: read by a fixture reply, or by hand with its problems listed. */
async function customConfirm(page: Page, how: "read" | "by hand") {
  await page.route("**/api/prompts/task2/read", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...CUSTOM.reply, usage: { used: 1, cap: 40 } }) }),
  );
  await visit(page, "/new/task2/custom");
  await page.getByLabel("Your question").fill(CUSTOM.text);
  await page.getByRole("button", { name: how === "read" ? "Read my question" : "Fill it in myself" }).click();
  await page.getByRole("heading", { name: how === "read" ? "Check what was read" : "Say what it asks" }).waitFor({ timeout: 15_000 });
  await page.unroute("**/api/prompts/task2/read");
}

describe("signed-in pages pass axe (WCAG 2.2 A and AA)", { skip: refused ?? false }, () => {
  let browser: Browser;
  let seeded: Seeded;
  const findings: Finding[] = [];
  let audited = 0;

  before(async () => {
    seeded = await seed();
    browser = await chromium.launch();
  });

  after(async () => {
    await browser?.close();
    await cleanup();
  });

  async function contextFor(userId: string, role: "user" | "admin", viewport: (typeof VIEWPORTS)[number]): Promise<BrowserContext> {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const { hostname } = new URL(BASE);
    await context.addCookies([
      { name: COOKIE, value: await sessionCookie(userId, role), domain: hostname, path: "/", httpOnly: true, sameSite: "Lax" },
      { name: "theme", value: viewport.theme, domain: hostname, path: "/", sameSite: "Lax" },
    ]);
    return context;
  }

  for (const viewport of VIEWPORTS) {
    it(`every signed-in page, ${viewport.name}`, async () => {
      const context = await contextFor(seeded.user, "user", viewport);
      const page = await context.newPage();
      try {
        for (const path of seeded.pages) {
          await visit(page, path);
          findings.push(...(await audit(page, `${viewport.name} ${path}`)));
          audited += 1;
        }
        // The delete confirmation, open (Phase 8). Escape closes it; nothing is deleted.
        await visit(page, seeded.deleteDialogPage);
        await page.getByRole("button", { name: "Delete this attempt" }).click();
        await page.getByRole("dialog", { name: "Delete this attempt?" }).waitFor();
        // The dialog fades in; axe would measure the half-faded colours.
        await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
        findings.push(...(await audit(page, `${viewport.name} ${seeded.deleteDialogPage} (delete dialog)`)));
        audited += 1;
        await page.keyboard.press("Escape");
        for (const { name, draft } of UPLOAD_DRAFTS) {
          await uploadConfirm(page, draft);
          findings.push(...(await audit(page, `${viewport.name} /new/task1/upload (confirm ${name})`)));
          audited += 1;
        }
        for (const how of ["read", "by hand"] as const) {
          await customConfirm(page, how);
          findings.push(...(await audit(page, `${viewport.name} /new/task2/custom (confirm, ${how})`)));
          audited += 1;
        }
      } finally {
        await context.close();
      }

      const admin = await contextFor(seeded.admin, "admin", viewport);
      const adminPage = await admin.newPage();
      try {
        await visit(adminPage, "/admin");
        findings.push(...(await audit(adminPage, `${viewport.name} /admin`)));
        audited += 1;
      } finally {
        await admin.close();
      }
    });
  }

  it("found no violations", () => {
    console.log(`a11y: ${audited} page checks at ${BASE}.`);
    for (const f of findings) {
      console.log(`\n[${f.impact}] ${f.rule} on ${f.where}: ${f.help}`);
      for (const node of f.nodes) console.log(`    ${node}`);
    }
    assert.ok(audited >= VIEWPORTS.length * 40, `only ${audited} page checks ran`);
    assert.equal(findings.length, 0, `${findings.length} accessibility violations (listed above)`);
  });
});
