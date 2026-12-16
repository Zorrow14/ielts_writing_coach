/**
 * Database schema: IELTS_Writing_Coach_Plan.md, section "Data model".
 *
 * Two halves:
 *  - The auth tables (users, accounts, invites, signup_tokens,
 *    password_reset_tokens, limit_buckets) come over from the speaking app
 *    (../IELTS_Speaking_Coach) unchanged, except that GitHub is not a sign-in
 *    method here and users carry a target band.
 *  - The writing tables (prompts, attempts, evaluations, mistakes,
 *    vocab_notebook, full_tests, usage_events, rate_buckets).
 *
 * Every user-owned table carries `user_id` with ON DELETE CASCADE, even where
 * it could be derived by joining upwards, so every query can filter on it
 * directly. The one shared read is the admin prompt library: `prompts` rows
 * whose user_id is NULL are readable by every signed-in user.
 *
 * Band scores are numeric(2,1) so half bands (6.5) round-trip exactly.
 */
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/** Sign-in methods. `credentials` is email and password. No GitHub (plan). */
export const authProvider = pgEnum("auth_provider", ["google", "credentials"]);

export const userRole = pgEnum("user_role", ["user", "admin"]);

export const taskType = pgEnum("task_type", ["task1", "task2"]);

/**
 * Task 1 visual types and Task 2 essay types, spelled as in the plan. Which
 * subtypes belong to which task is enforced by prompts_subtype_matches_task.
 */
export const TASK1_SUBTYPES = [
  "line",
  "bar",
  "pie",
  "table",
  "mixed",
  "process",
  "map",
] as const;
export const TASK2_SUBTYPES = [
  "opinion",
  "discussion",
  "advantages-disadvantages",
  "problem-solution",
  "two-part",
] as const;
export const promptSubtype = pgEnum("prompt_subtype", [
  ...TASK1_SUBTYPES,
  ...TASK2_SUBTYPES,
]);

export const attemptMode = pgEnum("attempt_mode", ["practice", "exam"]);

/** drafting -> submitted -> marked | failed. */
export const attemptStatus = pgEnum("attempt_status", [
  "drafting",
  "submitted",
  "marked",
  "failed",
]);

/**
 * Specific enough to count: the repeated-mistake view needs to know a writer
 * keeps dropping articles, which "grammar" would never tell it. The marking
 * engine's Zod schema (Phase 2) must use the same list.
 */
export const MISTAKE_CATEGORIES = [
  "article",
  "preposition",
  "countability",
  "agreement",
  "tense",
  "word_form",
  "word_choice",
  "collocation",
  "spelling",
  "punctuation",
  "sentence_structure",
  "cohesion",
  "register",
  "repetition",
  "other",
] as const;
export const mistakeCategory = pgEnum("mistake_category", MISTAKE_CATEGORIES);

/**
 * What a Gemini-backed request was for (plan: usage_events.kind). Mirrors
 * UsageKind in lib/rate-limit.ts.
 */
export const usageKind = pgEnum("usage_kind", ["mark", "visual", "extract"]);

/** Window kinds for the atomic per-user counters in rate_buckets. */
export const rateWindow = pgEnum("rate_window", [
  "day",
  "minute",
  "day_mark",
  "day_visual",
]);

/** Target bands the app coaches towards (plan: 7, 7.5, 8 and 9). */
export const TARGET_BANDS = ["7.0", "7.5", "8.0", "9.0"] as const;

const isHalfBand = (column: AnyPgColumn) =>
  sql`${column} between 0 and 9 and ${column} * 2 = floor(${column} * 2)`;

// ---------------------------------------------------------------------------
// Auth (from the speaking app)
// ---------------------------------------------------------------------------

/**
 * `email` is information, not identity: sign-in resolves through `accounts`.
 * It is unique only among VERIFIED emails (users_verified_email_idx).
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    role: userRole("role").notNull().default("user"),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    passwordHash: text("password_hash"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    /** Bumped to end every session of this user (reset, disable). */
    sessionVersion: integer("session_version").notNull().default(0),
    noticeSeenAt: timestamp("notice_seen_at", { withTimezone: true }),
    /** The invite this account was created with. */
    inviteId: uuid("invite_id").references((): AnyPgColumn => invites.id, {
      onDelete: "set null",
    }),
    /**
     * The band coaching and model answers aim at. Marking never reads it
     * (target-blind scoring); each attempt copies it when it starts.
     */
    targetBand: numeric("target_band", { precision: 2, scale: 1 })
      .notNull()
      .default("7.0"),
  },
  (t) => [
    uniqueIndex("users_verified_email_idx")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.emailVerifiedAt} is not null`),
    index("users_email_lower_lookup_idx").on(sql`lower(${t.email})`),
    check(
      "users_target_band_valid",
      sql`${t.targetBand} in (7.0, 7.5, 8.0, 9.0)`,
    ),
  ],
);

/** One sign-in method of one user. The key is (provider, provider_account_id). */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: authProvider("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("accounts_provider_account_idx").on(
      t.provider,
      t.providerAccountId,
    ),
    uniqueIndex("accounts_user_provider_idx").on(t.userId, t.provider),
  ],
);

/**
 * Invite codes. No user_id: it belongs to the system. Only the SHA-256 of the
 * code is stored.
 */
export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codeHash: text("code_hash").notNull().unique(),
    createdBy: uuid("created_by").references((): AnyPgColumn => users.id, {
      onDelete: "set null",
    }),
    label: text("label"),
    maxUses: integer("max_uses").notNull().default(1),
    usedCount: integer("used_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("invites_max_uses_positive", sql`${t.maxUses} >= 1`),
    check(
      "invites_used_within_max",
      sql`${t.usedCount} >= 0 and ${t.usedCount} <= ${t.maxUses}`,
    ),
    check(
      "invites_label_length",
      sql`${t.label} is null or char_length(${t.label}) <= 60`,
    ),
  ],
);

/**
 * Pending email sign-ups. No user_id: the user does not exist until the email
 * is verified. Only the token's SHA-256 is stored.
 */
export const signupTokens = pgTable(
  "signup_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email").notNull(),
    inviteId: uuid("invite_id")
      .notNull()
      .references(() => invites.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("signup_tokens_expires_idx").on(t.expiresAt),
    index("signup_tokens_email_idx").on(sql`lower(${t.email})`),
  ],
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("password_reset_tokens_user_idx").on(t.userId)],
);

/**
 * Global and pre-sign-in counters. No user_id: keys are keyed hashes, never an
 * email or an IP.
 */
export const limitBuckets = pgTable(
  "limit_buckets",
  {
    scope: text("scope").notNull(),
    keyHash: text("key_hash").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    used: integer("used").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.keyHash, t.windowStart] }),
    index("limit_buckets_scope_window_idx").on(t.scope, t.windowStart),
  ],
);

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * One task prompt. `user_id` NULL means the admin-curated library, readable by
 * everyone; otherwise the prompt belongs to the user who generated it.
 *
 * `visual_spec` holds the whole Task 1 visual as data (chart series, a stage
 * list, or two map layouts): an array, because a mixed prompt has two. It is
 * empty for Task 2. `answer_key` holds the ground truth the marker checks
 * against: facts, key features computed by code, and for Task 2 the parts of
 * the question. Their shapes are Zod schemas from Phase 2 on.
 */
export const prompts = pgTable(
  "prompts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    taskType: taskType("task_type").notNull(),
    subtype: promptSubtype("subtype").notNull(),
    topic: text("topic"),
    questionText: text("question_text").notNull(),
    visualSpec: jsonb("visual_spec").$type<unknown[]>().notNull().default([]),
    answerKey: jsonb("answer_key")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    /** 1 (easier) to 3 (harder); null when not rated. */
    difficulty: smallint("difficulty"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("prompts_user_created_idx").on(t.userId, t.createdAt),
    index("prompts_library_idx")
      .on(t.taskType, t.subtype)
      .where(sql`${t.userId} is null`),
    check(
      "prompts_subtype_matches_task",
      sql`(${t.taskType} = 'task1' and ${t.subtype}::text in (${sql.raw(
        TASK1_SUBTYPES.map((s) => `'${s}'`).join(", "),
      )})) or (${t.taskType} = 'task2' and ${t.subtype}::text in (${sql.raw(
        TASK2_SUBTYPES.map((s) => `'${s}'`).join(", "),
      )}))`,
    ),
    check(
      "prompts_difficulty_valid",
      sql`${t.difficulty} is null or ${t.difficulty} between 1 and 3`,
    ),
  ],
);

/**
 * One go at one prompt. The draft autosaves here every few seconds while
 * writing; `final_text` is frozen on submit. `target_band` is copied from the
 * user's setting when the attempt starts, so changing the setting later does
 * not rewrite history. A "rewrite and compare" is simply a second attempt on
 * the same prompt.
 */
export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * No ON DELETE: deleting a prompt that still has attempts is refused,
     * which protects other users' attempts on a library prompt. Deleting a
     * user still works, because both of its cascades run in one statement.
     */
    promptId: uuid("prompt_id")
      .notNull()
      .references(() => prompts.id),
    mode: attemptMode("mode").notNull().default("practice"),
    targetBand: numeric("target_band", { precision: 2, scale: 1 }).notNull(),
    timeLimitSec: integer("time_limit_sec"),
    timeUsedSec: integer("time_used_sec"),
    draftText: text("draft_text").notNull().default(""),
    finalText: text("final_text"),
    wordCount: integer("word_count"),
    status: attemptStatus("status").notNull().default("drafting"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /**
     * Set while a marking request holds this attempt, so two clicks (or two
     * tabs) cannot both spend a marking. A claim older than the marking
     * timeout is treated as abandoned. Cleared when marking ends.
     */
    markingStartedAt: timestamp("marking_started_at", { withTimezone: true }),
  },
  (t) => [
    index("attempts_user_created_idx").on(t.userId, t.createdAt),
    index("attempts_user_prompt_idx").on(t.userId, t.promptId),
    index("attempts_prompt_idx").on(t.promptId),
    check(
      "attempts_target_band_valid",
      sql`${t.targetBand} in (7.0, 7.5, 8.0, 9.0)`,
    ),
    check(
      "attempts_times_valid",
      sql`(${t.timeLimitSec} is null or ${t.timeLimitSec} > 0) and (${t.timeUsedSec} is null or ${t.timeUsedSec} >= 0)`,
    ),
    check(
      "attempts_final_when_submitted",
      sql`${t.status} = 'drafting' or ${t.finalText} is not null`,
    ),
  ],
);

/**
 * One marking of one attempt. Never overwritten: a re-mark inserts a new row,
 * and the latest row is the current result.
 *
 * `rubric_version` and `text_model` record what produced the scores, so an old
 * band stays interpretable after the rubric or model changes. `task_band` is
 * computed in code from the four criterion bands, never asked of the model.
 */
export const evaluations = pgTable(
  "evaluations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    rubricVersion: text("rubric_version").notNull(),
    textModel: text("text_model").notNull(),
    /** Pass 1: claims against the data (Task 1) or position and coverage (Task 2). */
    claimCheck: jsonb("claim_check").notNull(),
    /** Pass 2: four criteria, each with a band, quoted evidence and why_not_next_band. */
    criteria: jsonb("criteria").notNull(),
    taskBand: numeric("task_band", { precision: 2, scale: 1 }).notNull(),
    /** Descriptor caps code applied, e.g. Task Achievement capped at 5 with no overview. */
    capsApplied: jsonb("caps_applied")
      .$type<Array<{ code: string; message: string }>>()
      .notNull()
      .default([]),
    /** Pass 3: fixes, corrections, rewrite, vocabulary and the model answer. */
    coaching: jsonb("coaching").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("evaluations_attempt_created_idx").on(t.attemptId, t.createdAt),
    index("evaluations_user_created_idx").on(t.userId, t.createdAt),
    check("evaluations_task_band_valid", isHalfBand(t.taskBand)),
  ],
);

/** One specific mistake with its correction. Drives the repeated-mistake view. */
export const mistakes = pgTable(
  "mistakes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    category: mistakeCategory("category").notNull(),
    original: text("original").notNull(),
    correction: text("correction").notNull(),
    explanation: text("explanation"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("mistakes_attempt_idx").on(t.attemptId),
    index("mistakes_user_category_idx").on(t.userId, t.category),
    index("mistakes_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export const vocabNotebook = pgTable(
  "vocab_notebook",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    phrase: text("phrase").notNull(),
    meaning: text("meaning"),
    example: text("example"),
    /** Null when added by hand rather than captured from coaching. */
    sourceAttemptId: uuid("source_attempt_id").references(() => attempts.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("vocab_user_created_idx").on(t.userId, t.createdAt)],
);

/**
 * A full test (Phase 4): one Task 1 and one Task 2 attempt written under one
 * clock. Added 16 Dec 2026; the plan's data model has no grouping, and the
 * owner chose a table over a column on attempts.
 *
 * The clock runs from `started_at` (wall time, as in the exam: closing the tab
 * does not stop it). `submitted_at` is set when both tasks are handed in. The
 * Writing band is not stored: it is computed in code from the two attempts'
 * latest task bands, so a re-mark of either task shows up in it.
 */
export const fullTests = pgTable(
  "full_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    task1AttemptId: uuid("task1_attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    task2AttemptId: uuid("task2_attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    timeLimitSec: integer("time_limit_sec").notNull().default(3600),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    index("full_tests_user_started_idx").on(t.userId, t.startedAt),
    uniqueIndex("full_tests_task1_attempt_idx").on(t.task1AttemptId),
    uniqueIndex("full_tests_task2_attempt_idx").on(t.task2AttemptId),
    check("full_tests_time_limit_valid", sql`${t.timeLimitSec} > 0`),
    check("full_tests_two_attempts", sql`${t.task1AttemptId} <> ${t.task2AttemptId}`),
  ],
);

/**
 * One row per Gemini-backed request, written when quota is claimed, so failed
 * calls count too. An audit log only: limits are ENFORCED by the atomic
 * counters in rate_buckets and limit_buckets, because counting these rows and
 * then inserting could let two parallel requests both through.
 */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: usageKind("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("usage_events_user_created_idx").on(t.userId, t.createdAt)],
);

/**
 * Atomic per-user counters. Incremented with one
 * `insert ... on conflict do update ... where used < cap` statement: the
 * conflicting row is locked, the WHERE is re-evaluated against it, and a
 * request over the limit gets no row back. That makes each cap exact under
 * concurrency (see lib/rate-limit.ts).
 */
export const rateBuckets = pgTable(
  "rate_buckets",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: rateWindow("kind").notNull(),
    /** Start of the window: a UTC day, or a clock minute. */
    bucketStart: timestamp("bucket_start", { withTimezone: true }).notNull(),
    used: integer("used").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.bucketStart] }),
    index("rate_buckets_started_idx").on(t.bucketStart),
  ],
);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  prompts: many(prompts),
  attempts: many(attempts),
  vocab: many(vocabNotebook),
}));

export const promptsRelations = relations(prompts, ({ one, many }) => ({
  user: one(users, { fields: [prompts.userId], references: [users.id] }),
  attempts: many(attempts),
}));

export const attemptsRelations = relations(attempts, ({ one, many }) => ({
  user: one(users, { fields: [attempts.userId], references: [users.id] }),
  prompt: one(prompts, {
    fields: [attempts.promptId],
    references: [prompts.id],
  }),
  evaluations: many(evaluations),
  mistakes: many(mistakes),
}));

export const evaluationsRelations = relations(evaluations, ({ one }) => ({
  attempt: one(attempts, {
    fields: [evaluations.attemptId],
    references: [attempts.id],
  }),
  user: one(users, { fields: [evaluations.userId], references: [users.id] }),
}));

export const mistakesRelations = relations(mistakes, ({ one }) => ({
  attempt: one(attempts, {
    fields: [mistakes.attemptId],
    references: [attempts.id],
  }),
  user: one(users, { fields: [mistakes.userId], references: [users.id] }),
}));

export const vocabNotebookRelations = relations(vocabNotebook, ({ one }) => ({
  user: one(users, { fields: [vocabNotebook.userId], references: [users.id] }),
  sourceAttempt: one(attempts, {
    fields: [vocabNotebook.sourceAttemptId],
    references: [attempts.id],
  }),
}));
