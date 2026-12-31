# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

**Phase 8, history and re-analysis: done (25 Dec 2026). Every phase in the plan is now built or cancelled.** Phase 7, the optional image route, was cancelled by the owner (16 Dec 2026): it needs a paid Gemini key, and the app uses free-tier keys only. Built:
- **History.** `/history` lists the user's attempts, newest first: task, date, word count, latest task band and number of evaluations.
  - Filters (`?task=task1|task2|test`) and pages of 20 (`?page=N`) live in the query string. The pure parsing is in `lib/history.ts`, the queries in `lib/db/history.ts` (`listHistory`, `deleteAttempt`).
  - Nav (sidebar, and the More sheet on phones) and the dashboard's "Look back" section link to it.
- **Attempt page.** `/history/[attemptId]` shows the saved `final_text`, the prompt and visual drawn from the stored spec, and every evaluation oldest first (`evaluationsFor`), each labelled with its rubric version, text model and target band.
  - Any two evaluations compare side by side (`?a=&b=`, a plain GET form; default the two newest): bands per criterion, task band, model, rubric, target, and a corrections diff (`diffCorrections`: only in A, only in B, corrected differently, in both). The page says plainly that AI scores vary between runs.
- **Re-mark.** `POST /api/attempts/[id]/remark` takes the attempt's marking lock for a marked answer (`claimReanalysis`), spends one `mark` allowance, runs passes 0 to 2 on the saved `final_text` and inserts a NEW evaluation; the page then runs the free `/coach` for it. A failure releases the lock and leaves the answer marked.
- **Re-coach.** `POST /api/attempts/[id]/retarget` now inserts a new evaluation row (`saveRecoach`) whose scores are copied in SQL from the newest one, with the new coaching (`coaching.recoachOf` names the source). Bands cannot change and old coaching stays on record. It uses the same lock and spends one `mark`. `claimCoaching` no longer claims ready coaching, so evaluations are only ever added.
- **One panel for both.** `components/Reanalysis.tsx` (on the results page and the attempt page) shows the markings left today before the click (`marksLeftFrom`; admins see "no daily limit"). It replaced `RetargetCoaching.tsx`.
- **Copy and delete.** "Start a new attempt from this answer" reuses `RewriteButton`/`createRewrite` (the old attempt is only read).
  - Delete: `components/DeleteAttempt.tsx` opens a native `<dialog>`, and only its Delete sends `DELETE /api/attempts/[id] { confirm: true }`.
  - The existing foreign keys cascade evaluations, mistakes and the full test; vocabulary stays with `source_attempt_id` set to null. Deleting one task of a full test removes the full test and keeps the other task. No migration.
- **Tests.** `tests/db/phase8.test.ts` (the done-when: second evaluation, re-coach bands unchanged, delete cascade, a second user refused everywhere, shared mark cap for a non-admin), `tests/structure/phase8.test.ts`, and `tests/unit/history.test.ts`. `npm run a11y` now also checks the history pages and the open delete dialog (75 checks, 0 violations; it waits for the dialog's fade-in, or axe measures half-faded colours).
  - An end-to-end run against a production build with real Gemini passed the full flow.

**Custom Task 2 questions: done (31 Dec 2026; an addition, not a phase; no migration).** `/new/task2/custom` (`components/Task2Custom.tsx`), linked from `/new/task2`:
- **Paste, then confirm.** The learner pastes a question (20 to 1,200 characters), then confirms the type, 1 to 8 parts (up to 200 characters each) and "My own view is required". The rules are in `lib/task2/custom.ts`, shared by the form and the save route.
  - "Read my question" calls `POST /api/prompts/task2/read` (`lib/task2/read.ts`): one Gemini call that spends one `extract` allowance and saves nothing. The pasted text goes between markers with a random code and is treated as data. Text that is not a Task 2 question gets a 422.
  - "Fill it in myself" uses no AI and no allowance.
  - Unusual questions map to the nearest of the five types. Never add enum values for them: the parts carry the detail.
- **Saved as pasted.** `POST /api/prompts/task2/custom` stores the text byte for byte, never trimmed and never given the template lines, with `answer_key.origin = "custom"`. `Task2Question exact` shows it with every line break. The title in lists is the start of the question (`customTopic`).
- **Kept away from the generator.** `recentTopics` leaves out custom questions, so pasted text never reaches the question generator's prompt.
- **Marking is unchanged**: it uses the confirmed parts and `positionRequired`. An unanswered part and a missing position are separate caps, so unticking the view while keeping an opinion part still caps at 5 (the form says so).
- **Known limit:** the marker sees the question as pasted, so an instruction to an AI left in it can change that learner's own score. Measured: an essay with no opinion got Task Response 5 with the clean question and 8 with a planted note, 4 times out of 4 each. Marking was left as it is because the owner asked for it to stay unchanged; raise it with them before changing it.
- **Tests.** `tests/unit/task2-custom.test.ts` (with recorded real replies), `tests/db/task2-custom.test.ts`, `tests/structure/task2-custom.test.ts`, and `npm run live:custom` (11 live readings). `npm run a11y` now makes 120 checks.

**Phase 6, your own Task 1 images and hardening: done (16 Dec 2026).** Built:
- **Upload.** `/new/task1/upload` (`components/Task1Upload.tsx`) takes a chart, table, process diagram, pair of maps or single map (maps since 29 Dec 2026).
  - An uploaded pair of maps is kept as words, not as the grid of a generated map, because grid positions read from a photo are unreliable: `kind: "map_list"` (`lib/task1/map-list.ts`), saved with subtype `map`. It holds each map's features (label and place) and the changes, all confirmed in `components/MapListFields.tsx`. `reviewMapList` names features that will count as unchanged, because Gemini often misses one that only grew, shrank or was extended.
  - `components/MapListView.tsx` shows the two lists and never a drawing. The changes appear only after hand-in (`Task1Visual showChanges`).
  - A single map, usually with proposed sites to compare, is `kind: "map_single"` (`lib/task1/map-single.ts`), also saved with subtype `map`: features (label exactly as printed, place, and a `site` tick) and comparison statements, which are the ground truth. It has its own form (`MapSingleFields`), view (`MapSingleView`, comparisons hidden until hand-in) and marker guidance (`MAP_SINGLE_GUIDANCE`), so marking of other visuals is untouched. `draftFrom` tells one map from two; three or more are refused with a 422.
  - Known limits of the reading: it can misjudge which site is nearer the centre, or list a repeated area once. The confirm step is the safeguard.
  - The browser shrinks the photo (canvas, at most 2000 px, JPEG) and posts it once to `POST /api/prompts/extract`.
  - The route reads it in memory, checks the type from its bytes (`sniffImage`), spends one `extract` allowance and calls Gemini with the image inline (`generateJson({ image })`, `store: false`). It writes nothing to the database. The image is never stored or logged.
- **Confirm.** The draft comes back as an editable form: a grid of figures, or the stage list for a process.
  - It is checked live by `validateUpload` (`lib/task1/upload.ts`), which uses the looser `UPLOAD_LIMITS` in `spec.ts`: 1 to 6 lines, 2 to 12 points, zero and negative values allowed (a pie slice still cannot be negative).
  - `POST /api/prompts/upload` saves only the confirmed figures (`confirmedDraftSchema` in `lib/task1/extract.ts`) as the learner's prompt, with code-computed key features and `answer_key.origin = "upload"`. No migration was needed. Writing, marking and coaching are unchanged.
- **Limits.** `extract` has no counter of its own: it is bounded by the day (40), burst and global request caps. No migration.
- **Accessibility.** `npm run a11y` (`tests/a11y/signed-in.a11y.ts`, Playwright plus `@axe-core/playwright`, WCAG 2.2 A and AA) checks every signed-in page at phone, desktop and dark desktop, plus both upload confirm states. 57 checks pass with 0 violations.
  - Run it against a production build: `npm run build`, then `AUTH_TRUST_HOST=true npx next start -p 3100 -H 127.0.0.1`. Not `next dev`, which reloads pages when `.testbuild/` is written.
  - It refuses the production branch and any host but this machine, and deletes its users at the end.
  - The fix it found: Recharts 3 makes charts focusable inside `aria-hidden`, so every chart sets `accessibilityLayer={false}` and every `<Pie>` sets `rootTabIndex={-1}` (structure-tested).
- **Dependencies.** Playwright 1.65.1, plus an npm `overrides` entry pinning `playwright-core` to 1.65.1, so axe uses the same copy and the cached browser.
- **Tests.** `tests/unit/upload.test.ts`, `tests/structure/phase6.test.ts` (uploads never stored; every chart has a data table and no hidden focus stop), and `tests/db/phase6-limits.test.ts` (daily limits for a non-admin user). An end-to-end run against a production build passed the full flow: Gemini read an original bar chart exactly, all 8 claims were judged correct, and 429s held through the routes.

**Phase 5, progress and coaching: done (16 Dec 2026).** Built:
- **Target band.** A setting on `/settings` (7, 7.5, 8, 9; `setTargetBandAction`) that new attempts copy.
- **Re-coaching.** On a results page, a marked answer can be coached again at another target through `POST /api/attempts/[id]/retarget`. Only pass 3 runs: the evaluation's criteria, task band and caps are never touched. The route spends one `mark` allowance; the first coaching through `/coach` stays free.
  - Phase 8 changed how: it now adds a new evaluation row with copied scores instead of replacing the coaching in place (see Phase 8 above). Rows Phase 5 coached in place may still hold `previous`.
  - `saveCoaching` also sets the attempt's target, replaces that answer's mistakes, and adds vocabulary once per phrase in any case. Its mistakes and vocabulary go in through the owned attempt.
- **Rewrite and compare.** `POST /api/attempts { rewriteOf }` (`createRewrite`) makes a practice draft of the answer. Practice-mode write pages show last time's top fixes (`previousOnPrompt`). Results show "Your attempts at this prompt" (`attemptsOnPrompt`) with signed band changes and both essays side by side. Attempts are linked by prompt only, so no column was added.
- **Progress, mistakes, vocabulary.**
  - `/progress`: Recharts charts on one 1–9 axis for Task 1, Task 2 and full-test Writing bands, each with a data table (`lib/db/progress.ts`, `components/ProgressChart.tsx`).
  - `/mistakes`: grouped by category and by the same original and correction, in SQL.
  - `/vocab`: search, add, edit and delete through `/api/vocab` and `/api/vocab/[id]` (`lib/db/vocab.ts`, `components/VocabList.tsx`).
  - Nav and dashboard links to all three.
- **Shared constants.** `TARGET_BANDS` lives in `lib/marking/bands.ts`, which is safe to import in the browser; a test keeps it equal to the schema's copy.
- **Tests.** The done-when test is `tests/unit/target-band.test.ts`, with `tests/db/phase5.test.ts` covering the database side.
- **Not built.** `/library` and vocabulary review mode were left out (owner's choice); `/history` came in Phase 8. No migration: both branches are still at 3/3.

**Phase 4, Task 2 and the full test: done (16 Dec 2026).** Built: a Task 2 question generator for the five essay types (opinion, discussion, advantages-disadvantages, problem-solution, two-part; `lib/task2/`). Gemini writes only the topic, statement, views or questions, through the shared repair loop. The instruction line is a fixed template per type, and code builds the question-parts checklist and whether a position is required (the `answer_key`). `/new/task2` generates a question; the 40-minute editor is the shared `components/WritingEditor.tsx` (renamed from Task1Editor, autosave in `components/useDraft.ts`). Practice shows the "Answer every part" checklist; exam mode hides it. Marking (`lib/marking/task2.ts`) follows the Task 1 pipeline: evidence pass (position, main ideas, coverage of each part), target-blind scoring against `TASK2_RUBRIC` (version `task2-academic-2026-12-16`; the `task_achievement` key holds Task Response), then code caps TR at 5 for an unanswered part or a missing position when one is required. Coaching gives a model answer of at least 250 words. The full test (`/new/test`, `/test/[testId]`, migration `0002_full_tests`, `lib/db/full-tests.ts`) pairs one Task 1 and one Task 2 attempt under one 60-minute clock that the DB computes. "Hand in", or the clock reaching zero, submits both. The results page marks both and shows the Writing band, (T1 + 2 × T2) / 3, via `fullTestWritingBand` (no band if a task was left unwritten). Task 2 questions share the `visual` daily allowance, now worded as "new prompts"; a full test costs 2 prompts and 2 markings. `npm run live:task2` runs the live check (5/5 questions passed, and a planted essay that answers one part of three got TR ≤ 5, on 16 Dec 2026). Both branches are at 3/3; production got 0002 through the Neon connector with the same `__drizzle_migrations` record as dev.

**Phase 3, process diagrams and maps: done (16 Dec 2026).** Built: process specs (5 to 9 stages, linear or cycle, `lib/task1/process.ts`) and map specs (20×14 grid, fixed feature vocabulary, earlier and later state, `lib/task1/map.ts`), both from Gemini with the shared repair loop (`lib/task1/repair.ts`, max 2) and dispatched by `lib/task1/generate.ts`; `lib/task1/visual.ts` is the union type plus ground truth and key features for all visual kinds. Code computes the map change list (added, removed, moved, replaced, plus enlarged, reduced, extended, shortened, rerouted; an overlapping removed+added pair counts as one replacement) and the stage list; the marker gets them as ground truth. SVG renderers `components/ProcessDiagram.tsx` and `components/MapView.tsx` draw only from computed layouts, with text alternatives; map colours are `--map-*` tokens. `/new/task1` has a Regenerate button and shows the visual allowance (the separate `visual` daily limit from Phase 1). `npm run live:visuals` runs the 10-prompt live check (10/10 passed on 16 Dec 2026). No migration in Phase 3 (still 2/2).

**Phase 2, Task 1 charts and marking: done (16 Dec 2026).** Built: generated line, bar, pie, table and mixed charts (`lib/task1/`: spec validation, code-computed key features, a Gemini repair loop of at most 2), rendered with Recharts from the stored spec, each with a data table and screen-reader text. Also: practice and exam writing with a timer and 5 s autosave to Neon, and marking split into `/mark` (code checks, evidence pass with the claim check, target-blind scoring, caps; `lib/marking/task1.ts`) and `/coach` (target-aware fixes, corrections, rewrite, vocabulary, model answer; it fills `mistakes` and `vocab_notebook`). There is also a results page and dashboard history. Migration `0001_marking_claim` adds `attempts.marking_started_at`, a 90 s lock so one attempt is never marked twice at once. Both branches have it (2/2). Production got it through the Neon connector, with the same `__drizzle_migrations` record as dev. Additions beyond the plan: a 2 s pause before the Gemini overload retry, a lengthening call when the model answer is under 150 words, percent-unit normalisation, and a random seed per new chart. A failed marking still spends that day's mark allowance (speaking-app pattern).

**Phase 1, Foundation: done (16 Dec 2026).** Repo: https://github.com/Zorrow14/ielts_writing_coach (public). Every push to `main` deploys to production. Built: the full Drizzle schema (`drizzle/0000_init.sql`), auth, limits, the Gemini wrapper, `npm run smoke`, an empty dashboard, settings, admin, export and deletion. Lint, typecheck, build and all tests pass, DB tests included, against the dev branch. Production is live at https://ieltswritingcoach.vercel.app. The predeploy schema check passed in the Vercel build, and `npm run smoke:deploy` passes all 9 checks. `npm run smoke` passes and prints `model accepted: gemini-3.5-flash-lite`. The owner's account was created with the bootstrap invite (email/password, verified) and promoted to admin, so further invites come from `/admin`. `npm run bootstrap` now refuses on production, because an admin exists.

Infrastructure (16 Dec 2026):

- Neon project `ielts_writing_coach` (`dry-smoke-48598495`, aws-ap-southeast-1, Postgres 18). Branch `main` is production (endpoint `ep-autumn-wave-bihv1qdt`). Branch `dev` (`br-broad-cake-bit1vz3k`, endpoint `ep-plain-glitter-bi9ple9a`) is for local work and Vercel previews. Both are migrated to `0002_full_tests` (3/3).
- Vercel project `ielts-writing-coach` (`prj_oWfWNIEm0rFDiDOEbRUjvfgbNTJ3`, team `team_frptpMbmvJZPEcKk4QyOddKy`), imported from the GitHub repo by the owner, functions in `sin1`. Env vars set: `DATABASE_URL` (production→main, preview→dev), `AUTH_SECRET`, `SIGNUP_MODE=invite`, `GEMINI_TEXT_MODEL`, `APP_BASE_URL` (production). Vercel Authentication stays on its default: it protects previews, not the production URL.
- `.env.local` points at the dev branch. `db:check` does not print the endpoint id: before a write, confirm the target through the Neon connector (or the host in the connection string, without printing it). Keep this section in step with what actually exists, and update the plan when a decision in it changes.

Phase 1 decisions (15 Dec 2026, also recorded in the plan):

- Sign-up uses invite codes plus `SIGNUP_MODE` (closed | invite), not the email allowlist. Google and email/password only; GitHub was removed everywhere.
- Email uses the speaking app's Gmail SMTP vars (`GMAIL_USER`, `GMAIL_APP_PASSWORD`, `APP_BASE_URL`).
- `usage_events` is an audit log. Limits are atomic counters in `lib/rate-limit.ts`: `consumeDailyAllowance(userId, kind)` with kind mark | visual | extract. Per-kind daily caps exist for mark and visual (`USER_DAILY_MARK_CAP`, `USER_DAILY_VISUAL_CAP`). There is a global mark cap, and a combined daily cap plus a burst cap per user.
- `GEMINI_TEXT_MODEL` defaults to `gemini-3.5-flash-lite` in `.env.example`.
- The design system (tokens, CSS layers, contrast and responsive guard tests) is copied from the speaking app.
- `users.target_band` holds the user's default target band; `attempts.target_band` holds the band for each attempt.

## What this app is

Invite-only web app for IELTS **Academic** Writing practice: generated Task 1 visuals, Task 2 prompts, timed writing, AI band estimates with criterion-level feedback, corrections and a target-band model answer. General Training, handwritten-photo input and paid plans are out of scope. The plan is the authoritative spec: read it in full before any phase, and follow its "Decisions to confirm" defaults unless the owner changes them.

## Reference implementation

`../IELTS_Speaking_Coach` (the plan calls it `../ielts_speaking_coach`; that is the same folder) is a working app on the same stack. **Read-only: copy patterns from it, never edit it.** Read its `CLAUDE.md` first. What to take from it:

- Auth: `auth.config.ts` (edge-safe) + `auth.ts` + `lib/auth/` (invite-only sign-up, `session.ts` as the only caller of `auth()`, admin role), `proxy.ts` (Next 16's name for `middleware.ts`) with the public-path list. Writing drops GitHub sign-in: Google and email/password only.
- Limits: `lib/rate-limit.ts` is atomic (`insert ... on conflict do update ... where used < cap`); admins skip daily caps but not the burst cap. Keep the atomic enforcement pattern, and don't count rows after the fact, which can race.
- Gemini: `lib/gemini/` is the single entry point; `lib/schemas.ts` keeps Zod schemas (the real gate) separate from the looser JSON Schemas sent to Gemini.
- Ops: `lib/db-guard.ts` (classified 503s), `lib/schema-state.ts` + `scripts/db-check.mts` + `scripts/predeploy-check.mts` (schema-drift gate in `prebuild`), `/api/health`.
- Tests: Node's built-in `node:test`, compiled with `tsconfig.tests.json` into a gitignored `.testbuild/`, no test-runner dependency. `tests/structure/` reads the source to enforce rules such as "every query filters by user_id" and "every route is authenticated".

Differences from the speaking app: the env var is `GEMINI_TEXT_MODEL`, not `GEMINI_MODEL`. Charts use Recharts (the plan's choice), not Chart.js. `npm run smoke` here means one live Gemini JSON-schema call that prints the accepted model ID (plan Phase 1). The speaking app's deployment check is `npm run smoke:deploy -- <url>` here.

## Commands

```
npm run dev | build | lint | typecheck
npm run test                 # node:test; DB tests skip when DATABASE_URL is unset
npm run db:generate | db:migrate | db:studio | db:check
npm run smoke                # one live Gemini JSON-schema call; prints the model ID the API accepted
npm run live:visuals | live:sites | live:task2 | live:custom   # live Gemini checks: 10 Task 1 visuals; 10 maps of proposed sites; 5 Task 2 types plus a planted essay; 11 pasted Task 2 texts
npm run smoke:deploy -- <url>   # anonymous checks against a deployment
npm run a11y                 # axe on every signed-in page; needs a local production server (see Status, Phase 6)
npm run bootstrap -- invite|promote [--email x] [--apply]   # first admin on an empty DB; dry run without --apply
```

Scripts in `scripts/*.mts` run under Node type stripping, so anything they import from `lib/` may use only package imports plus `import type` for relative files (that is why `lib/gemini/index.ts` imports zod as a type only).

Single test (speaking-app pattern): `npx tsc -p tsconfig.tests.json && node --test .testbuild/tests/unit/<file>.test.js`.

DB tests read `DATABASE_URL` from the environment only, not from `.env.local`. To run everything against the dev branch: `node scripts/clean-testbuild.mjs && npx tsc -p tsconfig.tests.json && node --env-file=.env.local --test ".testbuild/tests/**/*.test.js"`. Don't use `NODE_OPTIONS=--env-file=...` with npm on Windows: it breaks npm itself.

Gate before calling any phase done: `npm run lint && npm run typecheck && npm run test && npm run build`. Before a deploy, run `npm run db:check` against production. Migrate production first, then merge. `db:migrate` writes to whatever `DATABASE_URL` points at, so use a Neon dev branch locally.

## Hard rules

- Never call Gemini from the browser. Keys live in server env vars only (`DATABASE_URL`, `GEMINI_API_KEY`, `GEMINI_TEXT_MODEL`, `AUTH_SECRET`, Auth.js provider vars). `.env.example` holds names only. Never print or commit `.env*`.
- No `localStorage` or `sessionStorage` for app data. Drafts autosave to Neon every few seconds.
- Every user-owned table has `user_id` and every query on it filters by it. The only exception: `prompts` rows with `user_id IS NULL` are the admin-curated library, readable by everyone.
- Uploaded images (Phase 6) are processed and discarded, never stored.
- Every score is labelled an AI estimate, never an official IELTS band.
- Generated prompts are original, never copied from real exam papers.

## Architecture

Stack: Next.js App Router (TypeScript) on Vercel, Neon Postgres + Drizzle (drizzle-kit migrations), Auth.js, Gemini text model via server routes only.

### Task 1 visuals: spec-driven, never image-generated

This is the central design rule. The picture, the stored data and the marker's ground truth must all be the same object.

```
type + topic -> Gemini writes visual_spec + answer_key (JSON)
             -> code validates (repair loop: error sent back to Gemini, max 2, then new prompt)
             -> browser renders from the spec
             -> the marker receives the same spec as ground truth
```

- Line, bar, pie → Recharts; table → HTML table; mixed → two specs on one topic. Validation: array lengths match, values positive, pie sums to about 100, 3 to 6 categories or series.
- Process → SVG numbered boxes and arrows, 5 to 9 stages, labels of 4 words or fewer, linear or cycle. Uploaded processes (`validateProcess(spec, { upload: true })`) keep a real paper's wording: labels up to 15 words, notes up to 200 characters; `processLayout` then makes every box taller to fit, never cutting text.
- Map → SVG grid (e.g. 20×14) with a fixed feature vocabulary (road, building, river, lake, park, trees, farmland, beach, bridge) in an earlier and a later state. Validate: features in bounds, no building overlap, unique labels, 3 to 6 changes. **Code computes the change list** (added, removed, moved, replaced) by diffing the two states. One exception, uploaded maps: the learner confirms the change list (`map_list`) or comparisons (`map_single`) Gemini drafted (owner's decision, 29 Dec 2026).
- Map with sites to compare → "Map: compare locations" in the generator (since 29 Dec 2026): `kind: "map_sites"` (`lib/task1/map-sites.ts`, generator `lib/task1/sites-generator.ts`, drawing `components/MapSitesView.tsx`). One state on the same grid, plus a railway, a centre, housing, a business area and 2 or 3 sites.
  - It is saved with subtype `map`, so there was no migration; the request type `map-sites` exists only in the route and the form (`TASK1_REQUEST_TYPES`, `storedSubtype`). "Any" gives either kind of map equally often.
  - Gemini writes only the spec. Code picks the river's course and numbers the sites, words the question (`sitesDescription`), and computes every comparison (`compareSites`). Sites that differ in fewer than 3 facts are sent back.
  - Close calls are never claimed: gaps under 1.5 cells are "about the same", and a direction near the line between two compass words gives both. "Next to" is within 1 cell, for a site and for the centre alike.
  - `toMapSingle` turns the map and its facts into the lists of an uploaded single map, so both are marked the same way. The comparisons stay hidden until hand-in.
  - This generator alone sets `thinking_level: "low"`. With no thinking and no given river, 2 of 10 maps passed; the last run passed 10 of 10 (`npm run live:sites`).
- **Code computes key features** (highest, lowest, biggest change, crossovers) from the numbers. Gemini only words them. The task instruction text is a fixed template in code, not model output.
- Every visual has a screen-reader text description, and every chart has a data-table alternative.
- An image-model route exists only as optional Phase 7, behind an env flag.

### Marking pipeline

1. **Code checks**: word count (Task 1 ≥150, Task 2 ≥250), paragraphs, time used. Under-length is flagged to the marker; code applies no penalty.
2. **Pass 1, evidence**: Task 1 extracts each factual claim and judges it against the spec (correct / wrong figure / wrong trend / unsupported), plus whether an overview exists (quoted) and which key features are covered. Task 2 extracts position, main ideas and coverage of every part of the question.
3. **Pass 2, scoring, target-blind**: the four criteria (TA/TR, CC, LR, GRA) from a versioned rubric file in the repo. Each criterion returns a band, 2 to 3 quoted evidence items and `why_not_next_band`. Code then applies descriptor caps (TA capped at 5 with no clear overview).
4. **Pass 3, coaching, target-aware** (target band 7, 7.5, 8 or 9): top three fixes, sentence corrections (which feed `mistakes`), a paragraph rewrite, vocabulary (which feeds `vocab_notebook`), and a model answer (Task 1's is written from the spec).

All passes: low temperature, Zod-validated JSON, one retry. Save `rubric_version` and the model name with every evaluation. Bands are computed in code, never by the model: the task band is the mean of 4 criteria; Writing = (T1 + 2×T2) / 3; both are rounded to the nearest half band, with .25 rounding up to .5 and .75 up to the next whole band. Changing the target band must never change criterion bands for the same essay (tested in Phase 5).

### Data model

`prompts` (one has many visuals in the `visual_spec` jsonb array, plus the `answer_key`) ← `attempts` (status: drafting → submitted → marked | failed; holds `draft_text`, `final_text`, mode, `target_band`) ← `evaluations` (append-only; a re-mark inserts a new row). `mistakes` and `vocab_notebook` come from coaching. `usage_events` holds daily limits per `kind`; the admin is exempt. Auth tables and the allowlist come over from the speaking app. Column lists are in the plan's Data model section.

## Working style

- Build one phase at a time (plan section "Phases for Claude Code"). Stop at its "done when" and show how to verify it.
- Keep it simple. Don't add libraries or features outside the plan without asking.
- Commit after each working step.
- Read current Gemini docs before writing model calls. Model names and free-tier limits change; the model ID comes from `GEMINI_TEXT_MODEL`.
