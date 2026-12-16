/**
 * The vocabulary notebook (Phase 5): list, add, edit, delete.
 *
 * Every statement carries user_id in its WHERE clause, the update and the
 * delete included, so another user's id simply matches nothing (404). That is
 * the ownership check; there is no separate "is this mine" query to forget
 * (pattern from the speaking app's lib/db/vocab.ts). The speaking app's
 * review mode is left out: the plan asks for a notebook only.
 *
 * Coaching fills the notebook too (lib/db/writing.ts, saveCoaching), and a
 * phrase is kept once per user whatever its case, here and there alike.
 */
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "./index";
import { vocabNotebook } from "./schema";

/** How many entries the notebook page lists at once. */
export const VOCAB_LIMIT = 300;

export type VocabEntry = {
  id: string;
  phrase: string;
  meaning: string | null;
  example: string | null;
  /** The answer whose coaching suggested it; null when added by hand (or that answer was deleted). */
  sourceAttemptId: string | null;
  sourceTopic: string | null;
  createdAt: Date;
};

export type VocabInput = { phrase: string; meaning: string | null; example: string | null };

/** `%` and `_` are wildcards in LIKE; a search for "50%" should find "50%". */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The notebook, newest first, optionally only entries whose phrase or meaning contains `query`. */
export async function listVocab(userId: string, options: { query?: string } = {}): Promise<VocabEntry[]> {
  const query = options.query?.trim() || null;
  const pattern = query ? likePattern(query) : null;
  const result = await getDb().execute(sql`
    select v.id, v.phrase, v.meaning, v.example, v.source_attempt_id, v.created_at, p.topic
    from vocab_notebook v
    left join attempts a on a.id = v.source_attempt_id and a.user_id = ${userId}
    left join prompts p on p.id = a.prompt_id and (p.user_id = ${userId} or p.user_id is null)
    where v.user_id = ${userId}
      and (${pattern}::text is null or v.phrase ilike ${pattern} or v.meaning ilike ${pattern})
    order by v.created_at desc, v.phrase
    limit ${VOCAB_LIMIT}
  `);
  return (result.rows as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    phrase: r.phrase as string,
    meaning: (r.meaning as string | null) ?? null,
    example: (r.example as string | null) ?? null,
    sourceAttemptId: (r.source_attempt_id as string | null) ?? null,
    sourceTopic: (r.topic as string | null) ?? null,
    createdAt: new Date(r.created_at as string),
  }));
}

/** How many entries the notebook holds. */
export async function countVocab(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(vocabNotebook)
    .where(eq(vocabNotebook.userId, userId));
  return row?.n ?? 0;
}

/** Adds an entry by hand. Null when the notebook already holds that phrase (any case). */
export async function addVocab(userId: string, input: VocabInput): Promise<string | null> {
  const result = await getDb().execute(sql`
    insert into vocab_notebook (user_id, phrase, meaning, example)
    select ${userId}::uuid, ${input.phrase}::text, ${input.meaning}::text, ${input.example}::text
    where not exists (
      select 1 from vocab_notebook n
      where n.user_id = ${userId} and lower(n.phrase) = lower(${input.phrase})
    )
    returning id
  `);
  const row = result.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
}

/**
 * Edits an entry. "missing" when it is not the user's; "duplicate" when the
 * new phrase is another entry's.
 */
export async function updateVocab(
  userId: string,
  id: string,
  input: VocabInput,
): Promise<"updated" | "missing" | "duplicate"> {
  const result = await getDb().execute(sql`
    update vocab_notebook v
    set phrase = ${input.phrase}::text, meaning = ${input.meaning}::text, example = ${input.example}::text
    where v.id = ${id} and v.user_id = ${userId}
      and not exists (
        select 1 from vocab_notebook n
        where n.user_id = ${userId} and n.id <> ${id} and lower(n.phrase) = lower(${input.phrase})
      )
    returning v.id
  `);
  if (result.rows.length > 0) return "updated";
  const [exists] = await getDb()
    .select({ id: vocabNotebook.id })
    .from(vocabNotebook)
    .where(and(eq(vocabNotebook.id, id), eq(vocabNotebook.userId, userId)))
    .limit(1);
  return exists ? "duplicate" : "missing";
}

/** Deletes an entry. False when it is not the user's. */
export async function deleteVocab(userId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(vocabNotebook)
    .where(and(eq(vocabNotebook.id, id), eq(vocabNotebook.userId, userId)))
    .returning({ id: vocabNotebook.id });
  return rows.length > 0;
}
