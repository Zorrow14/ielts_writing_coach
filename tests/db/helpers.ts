/**
 * Shared setup for the database tests. Not a test file (no `.test.ts`), so the
 * runner never executes it directly.
 *
 * Everything a test creates is tracked and removed in `cleanup()`: users first
 * (every user FK cascades, so their rows go with them), then the invites made
 * for them (signup tokens cascade from invites).
 */
import { randomUUID } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import {
  attempts,
  evaluations,
  invites,
  mistakes,
  prompts,
  users,
  vocabNotebook,
} from "../../lib/db/schema";

export const HAVE_DB = Boolean(process.env.DATABASE_URL);
export const skip = HAVE_DB ? false : "DATABASE_URL is not set";

export function createTracker() {
  const userIds: string[] = [];
  const inviteIds: string[] = [];
  // A private inviter, so tests that delete or disable users never strand an
  // invite's created_by.
  let inviterId: string | null = null;

  return {
    userIds,
    inviteIds,

    async user(
      opts: {
        label?: string;
        email?: string;
        role?: "user" | "admin";
        verified?: boolean;
        password?: boolean;
      } = {},
    ): Promise<string> {
      const [row] = await getDb()
        .insert(users)
        .values({
          email: opts.email ?? `t-${opts.label ?? "u"}-${randomUUID()}@example.test`,
          role: opts.role ?? "user",
          emailVerifiedAt: opts.verified ? new Date() : null,
          passwordHash: opts.password ? "scrypt$test" : null,
        })
        .returning({ id: users.id });
      if (!row) throw new Error("could not create the test user");
      userIds.push(row.id);
      return row.id;
    },

    /** An invite with a random code hash, made by a private non-admin inviter. */
    async invite(
      opts: { maxUses?: number; expiresInMs?: number; label?: string | null } = {},
    ): Promise<{ id: string; codeHash: string }> {
      const codeHash = `test-${randomUUID()}`;
      if (!inviterId) {
        const [row] = await getDb()
          .insert(users)
          .values({ email: `t-inviter-${randomUUID()}@example.test` })
          .returning({ id: users.id });
        inviterId = row.id;
      }
      // Direct insert, not createInvite: that needs an enabled admin, and a
      // fixture admin would be seen by the last-admin tests in other files,
      // which run in parallel. Admin-gated behaviour is tested in
      // account-admin.test.ts, which owns every admin on the branch.
      const expiresAt = new Date(Date.now() + (opts.expiresInMs ?? 3_600_000));
      const result = await getDb().execute(sql`
        insert into invites (code_hash, created_by, label, max_uses, expires_at)
        values (${codeHash}, ${inviterId}::uuid, ${opts.label ?? null}::text,
                ${opts.maxUses ?? 1}::int, ${expiresAt.toISOString()}::timestamptz)
        returning id
      `);
      const id = String((result.rows[0] as { id: string }).id);
      inviteIds.push(id);
      return { id, codeHash };
    },

    /** Track an id created outside the helpers (e.g. by createUserWithAccount). */
    adopt(userId: string) {
      userIds.push(userId);
    },

    async cleanup() {
      if (!HAVE_DB) return;
      const db = getDb();
      const doomed = inviterId ? [...userIds, inviterId] : userIds;
      if (doomed.length > 0) {
        await db.delete(users).where(inArray(users.id, doomed));
      }
      if (inviteIds.length > 0) {
        await db.delete(invites).where(inArray(invites.id, inviteIds));
      }
    },
  };
}

/**
 * One of the user's own Task 1 prompts with a marked attempt: an attempt, an
 * evaluation, a mistake and a vocabulary entry, all owned by `userId`.
 * Inserted directly: Phase 1 has no query module for these tables yet.
 */
export async function seedAttempt(userId: string) {
  const db = getDb();
  const [prompt] = await db
    .insert(prompts)
    .values({
      userId,
      taskType: "task1",
      subtype: "bar",
      topic: `topic-${randomUUID()}`,
      questionText: "The chart shows test data.",
      visualSpec: [{ kind: "bar", title: "Test", series: [] }],
      answerKey: { keyFeatures: [] },
    })
    .returning({ id: prompts.id });
  const [attempt] = await db
    .insert(attempts)
    .values({
      userId,
      promptId: prompt.id,
      targetBand: "7.0",
      draftText: "A draft.",
      finalText: "A final essay with enough words in it.",
      wordCount: 8,
      status: "marked",
      submittedAt: new Date(),
    })
    .returning({ id: attempts.id });
  const [evaluation] = await db
    .insert(evaluations)
    .values({
      userId,
      attemptId: attempt.id,
      rubricVersion: "test",
      textModel: "test-model",
      claimCheck: { claims: [] },
      criteria: { ta: { band: 6 } },
      taskBand: "6.0",
      coaching: { fixes: [] },
    })
    .returning({ id: evaluations.id });
  await db.insert(mistakes).values({
    userId,
    attemptId: attempt.id,
    category: "article",
    original: "a opportunity",
    correction: "an opportunity",
    explanation: "Use an before a vowel sound.",
  });
  await db.insert(vocabNotebook).values({
    userId,
    phrase: "a marked rise",
    sourceAttemptId: attempt.id,
  });
  return { promptId: prompt.id, attemptId: attempt.id, evaluationId: evaluation.id };
}

/** Row count for one user in one table, by raw name (test-only). */
export async function countFor(table: string, userId: string): Promise<number> {
  const result = await getDb().execute(
    sql.raw(
      `select count(*)::int as n from ${table} where user_id = '${userId.replace(/[^0-9a-f-]/gi, "")}'`,
    ),
  );
  return Number((result.rows[0] as { n: number }).n);
}
