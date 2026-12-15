CREATE TYPE "public"."attempt_mode" AS ENUM('practice', 'exam');--> statement-breakpoint
CREATE TYPE "public"."attempt_status" AS ENUM('drafting', 'submitted', 'marked', 'failed');--> statement-breakpoint
CREATE TYPE "public"."auth_provider" AS ENUM('google', 'credentials');--> statement-breakpoint
CREATE TYPE "public"."mistake_category" AS ENUM('article', 'preposition', 'countability', 'agreement', 'tense', 'word_form', 'word_choice', 'collocation', 'spelling', 'punctuation', 'sentence_structure', 'cohesion', 'register', 'repetition', 'other');--> statement-breakpoint
CREATE TYPE "public"."prompt_subtype" AS ENUM('line', 'bar', 'pie', 'table', 'mixed', 'process', 'map', 'opinion', 'discussion', 'advantages-disadvantages', 'problem-solution', 'two-part');--> statement-breakpoint
CREATE TYPE "public"."rate_window" AS ENUM('day', 'minute', 'day_mark', 'day_visual');--> statement-breakpoint
CREATE TYPE "public"."task_type" AS ENUM('task1', 'task2');--> statement-breakpoint
CREATE TYPE "public"."usage_kind" AS ENUM('mark', 'visual', 'extract');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "auth_provider" NOT NULL,
	"provider_account_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"mode" "attempt_mode" DEFAULT 'practice' NOT NULL,
	"target_band" numeric(2, 1) NOT NULL,
	"time_limit_sec" integer,
	"time_used_sec" integer,
	"draft_text" text DEFAULT '' NOT NULL,
	"final_text" text,
	"word_count" integer,
	"status" "attempt_status" DEFAULT 'drafting' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "attempts_target_band_valid" CHECK ("attempts"."target_band" in (7.0, 7.5, 8.0, 9.0)),
	CONSTRAINT "attempts_times_valid" CHECK (("attempts"."time_limit_sec" is null or "attempts"."time_limit_sec" > 0) and ("attempts"."time_used_sec" is null or "attempts"."time_used_sec" >= 0)),
	CONSTRAINT "attempts_final_when_submitted" CHECK ("attempts"."status" = 'drafting' or "attempts"."final_text" is not null)
);
--> statement-breakpoint
CREATE TABLE "evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"rubric_version" text NOT NULL,
	"text_model" text NOT NULL,
	"claim_check" jsonb NOT NULL,
	"criteria" jsonb NOT NULL,
	"task_band" numeric(2, 1) NOT NULL,
	"caps_applied" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"coaching" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evaluations_task_band_valid" CHECK ("evaluations"."task_band" between 0 and 9 and "evaluations"."task_band" * 2 = floor("evaluations"."task_band" * 2))
);
--> statement-breakpoint
CREATE TABLE "invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code_hash" text NOT NULL,
	"created_by" uuid,
	"label" text,
	"max_uses" integer DEFAULT 1 NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invites_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "invites_max_uses_positive" CHECK ("invites"."max_uses" >= 1),
	CONSTRAINT "invites_used_within_max" CHECK ("invites"."used_count" >= 0 and "invites"."used_count" <= "invites"."max_uses"),
	CONSTRAINT "invites_label_length" CHECK ("invites"."label" is null or char_length("invites"."label") <= 60)
);
--> statement-breakpoint
CREATE TABLE "limit_buckets" (
	"scope" text NOT NULL,
	"key_hash" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "limit_buckets_scope_key_hash_window_start_pk" PRIMARY KEY("scope","key_hash","window_start")
);
--> statement-breakpoint
CREATE TABLE "mistakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"category" "mistake_category" NOT NULL,
	"original" text NOT NULL,
	"correction" text NOT NULL,
	"explanation" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_reset_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"task_type" "task_type" NOT NULL,
	"subtype" "prompt_subtype" NOT NULL,
	"topic" text,
	"question_text" text NOT NULL,
	"visual_spec" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answer_key" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"difficulty" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompts_subtype_matches_task" CHECK (("prompts"."task_type" = 'task1' and "prompts"."subtype"::text in ('line', 'bar', 'pie', 'table', 'mixed', 'process', 'map')) or ("prompts"."task_type" = 'task2' and "prompts"."subtype"::text in ('opinion', 'discussion', 'advantages-disadvantages', 'problem-solution', 'two-part'))),
	CONSTRAINT "prompts_difficulty_valid" CHECK ("prompts"."difficulty" is null or "prompts"."difficulty" between 1 and 3)
);
--> statement-breakpoint
CREATE TABLE "rate_buckets" (
	"user_id" uuid NOT NULL,
	"kind" "rate_window" NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_buckets_user_id_kind_bucket_start_pk" PRIMARY KEY("user_id","kind","bucket_start")
);
--> statement-breakpoint
CREATE TABLE "signup_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"email" text NOT NULL,
	"invite_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signup_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "usage_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"disabled_at" timestamp with time zone,
	"password_hash" text,
	"email_verified_at" timestamp with time zone,
	"session_version" integer DEFAULT 0 NOT NULL,
	"notice_seen_at" timestamp with time zone,
	"invite_id" uuid,
	"target_band" numeric(2, 1) DEFAULT '7.0' NOT NULL,
	CONSTRAINT "users_target_band_valid" CHECK ("users"."target_band" in (7.0, 7.5, 8.0, 9.0))
);
--> statement-breakpoint
CREATE TABLE "vocab_notebook" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"phrase" text NOT NULL,
	"meaning" text,
	"example" text,
	"source_attempt_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_buckets" ADD CONSTRAINT "rate_buckets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signup_tokens" ADD CONSTRAINT "signup_tokens_invite_id_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."invites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_invite_id_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."invites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocab_notebook" ADD CONSTRAINT "vocab_notebook_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocab_notebook" ADD CONSTRAINT "vocab_notebook_source_attempt_id_attempts_id_fk" FOREIGN KEY ("source_attempt_id") REFERENCES "public"."attempts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_provider_account_idx" ON "accounts" USING btree ("provider","provider_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_user_provider_idx" ON "accounts" USING btree ("user_id","provider");--> statement-breakpoint
CREATE INDEX "attempts_user_created_idx" ON "attempts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "attempts_user_prompt_idx" ON "attempts" USING btree ("user_id","prompt_id");--> statement-breakpoint
CREATE INDEX "attempts_prompt_idx" ON "attempts" USING btree ("prompt_id");--> statement-breakpoint
CREATE INDEX "evaluations_attempt_created_idx" ON "evaluations" USING btree ("attempt_id","created_at");--> statement-breakpoint
CREATE INDEX "evaluations_user_created_idx" ON "evaluations" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "limit_buckets_scope_window_idx" ON "limit_buckets" USING btree ("scope","window_start");--> statement-breakpoint
CREATE INDEX "mistakes_attempt_idx" ON "mistakes" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "mistakes_user_category_idx" ON "mistakes" USING btree ("user_id","category");--> statement-breakpoint
CREATE INDEX "mistakes_user_created_idx" ON "mistakes" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "password_reset_tokens_user_idx" ON "password_reset_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "prompts_user_created_idx" ON "prompts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "prompts_library_idx" ON "prompts" USING btree ("task_type","subtype") WHERE "prompts"."user_id" is null;--> statement-breakpoint
CREATE INDEX "rate_buckets_started_idx" ON "rate_buckets" USING btree ("bucket_start");--> statement-breakpoint
CREATE INDEX "signup_tokens_expires_idx" ON "signup_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "signup_tokens_email_idx" ON "signup_tokens" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "usage_events_user_created_idx" ON "usage_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_verified_email_idx" ON "users" USING btree (lower("email")) WHERE "users"."email_verified_at" is not null;--> statement-breakpoint
CREATE INDEX "users_email_lower_lookup_idx" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "vocab_user_created_idx" ON "vocab_notebook" USING btree ("user_id","created_at");