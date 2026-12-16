CREATE TABLE "full_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"task1_attempt_id" uuid NOT NULL,
	"task2_attempt_id" uuid NOT NULL,
	"time_limit_sec" integer DEFAULT 3600 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "full_tests_time_limit_valid" CHECK ("full_tests"."time_limit_sec" > 0),
	CONSTRAINT "full_tests_two_attempts" CHECK ("full_tests"."task1_attempt_id" <> "full_tests"."task2_attempt_id")
);
--> statement-breakpoint
ALTER TABLE "full_tests" ADD CONSTRAINT "full_tests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "full_tests" ADD CONSTRAINT "full_tests_task1_attempt_id_attempts_id_fk" FOREIGN KEY ("task1_attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "full_tests" ADD CONSTRAINT "full_tests_task2_attempt_id_attempts_id_fk" FOREIGN KEY ("task2_attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "full_tests_user_started_idx" ON "full_tests" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "full_tests_task1_attempt_idx" ON "full_tests" USING btree ("task1_attempt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "full_tests_task2_attempt_idx" ON "full_tests" USING btree ("task2_attempt_id");