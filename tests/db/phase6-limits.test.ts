/**
 * Phase 6 done-when: "Daily limits hold for a non-admin test user."
 *
 * One non-admin user, against the real counters, for each kind a route
 * spends: `mark` (marking and re-coaching), `visual` (a new Task 1 visual or
 * Task 2 question) and `extract` (reading an uploaded image, bounded by the
 * daily request cap). Each is refused once its cap is used, with nothing
 * spent by the refusal, and an admin with the same counters is not refused.
 * The routes' use of consumeDailyAllowance is pinned by
 * tests/structure/stage4-limits-admin.test.ts; the HTTP 429 is checked end to
 * end against a running server.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { consumeDailyAllowanceAt, dailyCap, type CapResult } from "../../lib/rate-limit";
import { createTracker, skip } from "./helpers";

const t = createTracker();
const gkeys: string[] = [];
after(async () => {
  if (skip) return;
  await t.cleanup();
  for (const k of gkeys) await getDb().execute(sql`delete from limit_buckets where key_hash = ${k}`);
});

const big = 100_000;
/** Yesterday, mid-day: a window no live request uses. */
const base = Math.floor((Date.now() - 86_400_000) / 86_400_000) * 86_400_000 + 12 * 3_600_000;
const dayStart = new Date(Math.floor(base / 86_400_000) * 86_400_000);
/** A new minute for each call, so the burst cap (6 a minute) never decides. */
const minute = (n: number) => new Date(base + n * 60_000 + 30_000);

function caps(role: "user" | "admin", over: { userMarkCap?: number; userVisualCap?: number } = {}) {
  const globalKey = `test-${randomUUID()}`;
  gkeys.push(globalKey);
  return { role, globalKey, userMarkCap: big, userVisualCap: big, globalMarkCap: big, globalRequestCap: big, ...over };
}

const outcome = (r: CapResult) => (r.allowed ? "ok" : r.limit);

async function counters(userId: string): Promise<Record<string, number>> {
  const r = await getDb().execute(sql`
    select kind::text as kind, sum(used)::int as used from rate_buckets
    where user_id = ${userId} and bucket_start >= ${dayStart.toISOString()}::timestamptz
      and bucket_start < ${new Date(dayStart.getTime() + 86_400_000).toISOString()}::timestamptz
    group by kind
  `);
  const out: Record<string, number> = { day: 0, day_mark: 0, day_visual: 0 };
  for (const row of r.rows as Array<{ kind: string; used: number }>) if (row.kind !== "minute") out[row.kind] = row.used;
  return out;
}

async function audit(userId: string): Promise<Record<string, number>> {
  const r = await getDb().execute(sql`
    select kind::text as kind, count(*)::int as n from usage_events where user_id = ${userId} group by kind
  `);
  return Object.fromEntries((r.rows as Array<{ kind: string; n: number }>).map((row) => [row.kind, row.n]));
}

async function fillDay(userId: string, used: number) {
  await getDb().execute(sql`
    insert into rate_buckets (user_id, kind, bucket_start, used)
    values (${userId}, 'day', ${dayStart.toISOString()}::timestamptz, ${used})
    on conflict (user_id, kind, bucket_start) do update set used = excluded.used
  `);
}

describe("Phase 6: daily limits hold for a non-admin user", { skip }, () => {
  it("marking: refused as marks once the per-user cap is used, and the refusal spends no day unit", async () => {
    const user = await t.user({ label: "p6-mark" });
    const opts = caps("user", { userMarkCap: 2 });
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(outcome(await consumeDailyAllowanceAt(minute(i), user, "mark", opts)));
    assert.deepEqual(results, ["ok", "ok", "marks", "marks"]);
    const c = await counters(user);
    assert.equal(c.day_mark, 2);
    assert.equal(c.day, 2, "refused markings refund their day unit");
    assert.equal((await audit(user)).mark, 2, "only allowed requests are audited");
  });

  it("new prompts: refused as visuals once the per-user cap is used; marking is still allowed", async () => {
    const user = await t.user({ label: "p6-visual" });
    const opts = caps("user", { userVisualCap: 3 });
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(outcome(await consumeDailyAllowanceAt(minute(i), user, "visual", opts)));
    assert.deepEqual(results, ["ok", "ok", "ok", "visuals", "visuals"]);
    assert.equal((await counters(user)).day_visual, 3);
    assert.equal(outcome(await consumeDailyAllowanceAt(minute(10), user, "mark", opts)), "ok", "the caps are separate");
  });

  it("image reading: counted as extract, and refused as daily once the day's requests are used", async () => {
    const user = await t.user({ label: "p6-extract" });
    const opts = caps("user");
    assert.equal(outcome(await consumeDailyAllowanceAt(minute(0), user, "extract", opts)), "ok");
    assert.equal((await audit(user)).extract, 1);
    const c = await counters(user);
    assert.equal(c.day, 1);
    assert.equal(c.day_mark + c.day_visual, 0, "an extraction spends neither the marking nor the new-prompt cap");

    await fillDay(user, dailyCap() - 1);
    assert.equal(outcome(await consumeDailyAllowanceAt(minute(1), user, "extract", opts)), "ok", "the last request of the day");
    const refused = await consumeDailyAllowanceAt(minute(2), user, "extract", opts);
    assert.equal(outcome(refused), "daily");
    assert.ok(!refused.allowed && /resets at midnight UTC/.test(refused.message));
    assert.equal((await counters(user)).day, dailyCap(), "the refusal took nothing");
    // The day cap covers every kind: marking and new prompts are refused too.
    assert.equal(outcome(await consumeDailyAllowanceAt(minute(3), user, "mark", opts)), "daily");
    assert.equal(outcome(await consumeDailyAllowanceAt(minute(4), user, "visual", opts)), "daily");
  });

  it("an admin with every counter at its cap is not refused by a daily limit", async () => {
    const admin = await t.user({ label: "p6-admin", role: "admin" });
    await fillDay(admin, dailyCap());
    const opts = caps("admin", { userMarkCap: 0, userVisualCap: 0 });
    for (const [i, kind] of (["mark", "visual", "extract"] as const).entries()) {
      assert.equal(outcome(await consumeDailyAllowanceAt(minute(i), admin, kind, opts)), "ok", kind);
    }
  });
});
