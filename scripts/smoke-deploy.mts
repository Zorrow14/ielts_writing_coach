/**
 * `npm run smoke:deploy -- <url>` - anonymous checks against a deployed URL.
 * (`npm run smoke` is the live Gemini check in scripts/smoke.mts.)
 *
 *   npm run smoke:deploy -- https://<your-deployment>.vercel.app
 *
 * Needs no credentials and reads no environment variables, so there is
 * nothing in it that could leak. It makes four requests:
 *
 *   GET  /api/health        200 and status "ok", with the schema counts
 *   GET  /login             200, plus the security headers
 *   GET  /                  redirects to /login when signed out
 *   POST /api/prompts       401 JSON when signed out. Any non-public /api path
 *                           will do: the proxy refuses it before a route runs,
 *                           so no Gemini call is made.
 *
 * Exit codes: 0 all passed, 1 a check failed, 2 bad usage.
 *
 * The decisions live in lib/smoke.ts, which is unit-tested with fake
 * responses. Runs on Node's native TypeScript support, like db:check.
 */
import {
  formatTable,
  normaliseBaseUrl,
  runSmokeChecks,
  type Fetched,
} from "../lib/smoke.ts";

const TIMEOUT_MS = 15_000;

const parsed = normaliseBaseUrl(process.argv[2]);
if (!parsed) {
  console.error("usage: npm run smoke:deploy -- https://<your-deployment>");
  process.exit(2);
}
const base: URL = parsed;

async function get(path: string, init: RequestInit = {}): Promise<Fetched> {
  try {
    const response = await fetch(new URL(path, base), {
      ...init,
      // Redirects are what some checks assert on, so never follow them.
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, headers, body: await response.text() };
  } catch (error) {
    // The error NAME only: a message can carry a resolved address.
    const name = error instanceof Error ? error.name : "error";
    if (name === "TimeoutError") return { error: `timed out after ${TIMEOUT_MS / 1000}s` };
    // undici reports DNS failures and refused connections as a bare TypeError.
    if (name === "TypeError") return { error: "could not connect" };
    return { error: name };
  }
}

console.log(`\n  Smoke test: ${base.origin}\n`);

const [health, login, home, question] = await Promise.all([
  get("/api/health"),
  get("/login"),
  get("/"),
  get("/api/prompts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskType: "task1" }),
  }),
]);

const results = runSmokeChecks({ health, login, home, question }, base);
console.log(formatTable(results));
console.log("");

process.exit(results.every((r) => r.pass) ? 0 : 1);
