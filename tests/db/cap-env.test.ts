/**
 * Pure env parsing for the closable caps. Touches no database, so unlike the
 * rest of tests/db it does not skip when DATABASE_URL is unset.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  burstCap,
  dailyCap,
  globalDailyMarkCap,
  globalDailyRequestCap,
  userDailyMarkCap,
} from "../../lib/rate-limit";

async function withEnv(vars: Record<string, string>, fn: () => Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    process.env[k] = vars[k];
  }
  try {
    await fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

describe("closable caps: env parsing", () => {
  it("0 is accepted for the three new caps; garbage and negatives fall back; the old two keep positive-only", async () => {
    await withEnv(
      { USER_DAILY_MARK_CAP: "0", GLOBAL_DAILY_MARK_CAP: "0", GLOBAL_DAILY_REQUEST_CAP: "0", DAILY_REQUEST_CAP: "0", BURST_REQUEST_CAP: "0" },
      async () => {
        assert.equal(userDailyMarkCap(), 0);
        assert.equal(globalDailyMarkCap(), 0);
        assert.equal(globalDailyRequestCap(), 0);
        assert.equal(dailyCap(), 40, "0 is not valid for the daily cap");
        assert.equal(burstCap(), 6, "0 is not valid for the burst cap");
      },
    );
    for (const bad of ["-1", "abc", "", "1.5", "2x"]) {
      await withEnv(
        { USER_DAILY_MARK_CAP: bad, GLOBAL_DAILY_MARK_CAP: bad, GLOBAL_DAILY_REQUEST_CAP: bad },
        async () => {
          assert.equal(userDailyMarkCap(), 10, bad);
          assert.equal(globalDailyMarkCap(), 60, bad);
          assert.equal(globalDailyRequestCap(), 150, bad);
        },
      );
    }
  });
});
