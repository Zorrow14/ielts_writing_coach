# IELTS Writing Coach: build plan

Dec 15, 2026 @Zorrow

## Goal and scope

Build a web app where you write IELTS Academic Writing answers and get an estimated band, criterion-level feedback and fixes, with fresh Task 1 visuals generated on demand. It follows the speaking app's stack and working style, so Claude Code can build it phase by phase.

**In scope**

- Academic Task 1 with generated visuals: line, bar, pie, table, mixed (two visuals), process and map.
- Task 2 essays in all five common question types.
- Timed exam mode (Task 1: 20 min, Task 2: 40 min, full test: 60 min) with a live word count and no spellcheck.
- Band estimate per criterion and overall, annotated essay, corrections, a model answer at your target band.
- Progress charts, a repeated-mistake log, a vocabulary notebook, target bands 7, 7.5, 8 and 9.
- Invite-only multi-user sign-in with a daily usage limit and an admin account without one, following the speaking app.

**Out of scope for now**

- General Training letters.
- Human-calibrated scoring and anything presented as an official IELTS result.
- Photos of handwritten essays, paid plans and image-model illustrations (an optional later phase).

**Targets**

- A Task 1 prompt of any type (chart, table, process or map) appears in about 15 seconds.
- Marking returns in about a minute.
- The numbers in the picture are always the numbers the marker checks your essay against.

## Decisions to confirm

Eight choices shape the build; each row has a default Claude Code will follow unless you change it.

| Decision | Recommended default | Why, and the alternative |
| --- | --- | --- |
| App shape | Separate repo and Vercel project, copying the speaking app's auth, usage-limit, target-band and mistake-log patterns | Leaves the speaking app's schema and deploys alone. Costs a second sign-in setup. Alternative: a Writing module inside the speaking repo, sharing users and the allowlist. |
| Line, bar, pie and table visuals | Gemini returns the numbers as JSON; the browser draws the chart | An image model can misdraw digits, axes and legends. Code cannot, and the marker then checks your essay against the exact data. |
| Process and map visuals | Gemini returns a JSON spec; the browser draws it: numbered boxes and arrows for a process, a grid map with a legend for the before and after | Uses only the text model, so no image billing, and the marker gets an exact stage list or change list. The drawings are plainer than real exam illustrations. |
| Image model | None by default; an optional image route stays behind an env flag for a later phase | Image output has [no free tier](https://ai.google.dev/gemini-api/docs/pricing), so it needs billing on the key. Google's [image generation guide](https://ai.google.dev/gemini-api/docs/image-generation) lists the current models if you add it. |
| Billing | None needed for the core app | Only image output lacks a free tier on the pricing page. Free text-model limits are Google's to change and I haven't checked the current numbers, so look in Google AI Studio. |
| Build order | Task 1 visuals first, then Task 2 | Task 1 is the riskiest part and what you asked for most. Task 2 reuses the same editor and marking engine. If the exam is close, Task 2 is a small phase and can move up. |
| Prompt library | Prompts belong to the user who generated them, plus a small admin-curated library everyone can read | Reuse saves generation calls and lets you redo a good prompt. |
| Stored data | Essays, drafts, feedback and visual specs in Neon; uploaded images never stored | Same rule as the speaking app: keep what progress tracking needs, nothing more. No file storage is needed because every visual is drawn from its spec. |

## Stack and architecture

The stack is the speaking app's: Next.js (App Router, TypeScript) on Vercel, Neon Postgres with Drizzle, Auth.js, and Gemini called only from server routes. Keep the speaking repo (`Zorrow14/ielts_speaking_coach`) cloned beside the new one so Claude Code can read the exact implementations instead of rebuilding them. Some of these patterns (multi-provider sign-in, the admin limit exemption, multiple target bands) may not be finished there yet, so Claude Code checks that repo first and builds whatever is missing.

| Patterns from the speaking app | New for Writing |
| --- | --- |
| Invite-only sign-in (Google, email and password; no GitHub) with single-use invite codes and `SIGNUP_MODE` (decided 15 Dec 2026, replacing the email allowlist) | Writing editor: plain textarea, live word count, timer, autosave of drafts to Neon every few seconds |
| Daily usage limit with the admin exemption | Spec-to-chart renderer (Recharts for line, bar and pie; an HTML table for tables) |
| Target bands 7, 7.5, 8 and 9: marking is target-blind, coaching and model answers are target-aware | Process and map renderers (numbered flow diagram, grid map with legend) and spec validation in code |
| Gemini wrapper with JSON-schema validation and one retry on invalid output | Two-pass marking: claim check first, then criterion scores |
| Mistake log and vocabulary notebook tables | Annotated-essay viewer with corrections inline |
| Predeploy schema-drift gate, responsive layout rules | Daily limits counted separately for marking and for visual generation |

**Hard rules (same as the speaking app, adapted)**

- Gemini is never called from the browser; keys live in server env vars only.
- No `localStorage` or `sessionStorage` for app data. Drafts autosave to Neon.
- Every user-owned table has `user_id` and every query on it filters by it. The one exception is the admin-curated prompt library, readable by everyone.
- Uploaded images are processed and discarded, never stored.
- Every score is labelled an AI estimate, never an official IELTS band.
- Secrets are never printed or committed; `.env.example` holds variable names only.

**Env vars:** `DATABASE_URL`, `GEMINI_API_KEY`, `GEMINI_TEXT_MODEL`, `AUTH_SECRET`, plus the Auth.js provider variables. An optional image route would add `GEMINI_IMAGE_MODEL` and a blob storage token.

## Task 1 visual generation

Code draws every Task 1 visual from a JSON spec that Gemini's text model writes and code validates, so no image model and no paid billing are needed. A picture that disagrees with its data would make the marker grade your essay against wrong facts; drawing from the spec rules that out.

```text
Request (type + topic)
  -> Gemini writes spec + answer key
  -> Code check: spec valid?
       yes -> Browser draws visual from spec   (chart, table, process, map: same route)
       no  -> send the error back to Gemini, max 2 times, then ask for a new prompt
```

Every visual type takes the same route: Gemini writes a spec, code validates it with up to two repair attempts, and the browser draws it.

| Visual | How it is made | Ground truth the marker uses |
| --- | --- | --- |
| Line, bar, pie | Gemini returns a JSON spec (title, unit, categories, series values); the browser draws it | The spec's numbers |
| Table | Same spec, drawn as an HTML table | The spec's numbers |
| Mixed (two visuals) | Two specs on one topic with consistent figures | Both specs |
| Process | Gemini writes a stage list (five to nine stages, linear or cycle); the browser draws numbered boxes and arrows | The stage list |
| Map | Gemini writes two layouts of one area on a grid (roads, buildings, river, park); the browser draws both with a legend, and code works out the change list by comparing them | The change list, computed by code from the two layouts |

**Generator rules for data visuals**

- Original topics only, never copied from real exam papers.
- Three to six categories or series, realistic units and time spans, uneven values, one clear overall trend and one or two exceptions.
- Code validates each spec: array lengths match, values are positive, pie slices sum to about 100.
- Key features in the answer key (highest, lowest, biggest change, crossover points) are computed from the numbers by code. Gemini only words them.
- The task instruction ("Summarise the information by selecting and reporting the main features, and make comparisons where relevant", then "Write at least 150 words") is a fixed template in code, not model output.

**Rules for process and map visuals**

- Process spec: five to nine stages, each with a label of up to four words and an optional one-line detail, laid out as a line or a cycle. Code checks the count and label length. An uploaded process keeps the paper's full wording (labels up to 15 words, longer notes), and its boxes are drawn taller to fit (owner's decision, 28 Dec 2026).
- Map spec: one grid (for example 20 by 14 cells), a fixed set of feature types (road, building, river, lake, park, trees, farmland, beach, bridge), and an earlier and a later state, each feature with a label and a position. Code checks that every feature is inside the grid, buildings do not overlap, labels are unique, and there are three to six changes.
- The change list (added, removed, moved, replaced) is computed by code by comparing the two states. Gemini only words the key features.
- An uploaded pair of maps is kept as words instead: the features of each map with their places, and a change list that Gemini drafts and the learner confirms. It is shown as lists, not drawn, and the changes stay hidden until the answer is handed in (owner's decision, 29 Dec 2026).
- An uploaded single map (for example, two proposed sites for a school) is kept the same way: its features and sites with their places, and comparison statements that Gemini drafts and the learner confirms (owner's decision, 29 Dec 2026).
- A generated single map ("Map: compare locations") shows 2 or 3 proposed sites on the same grid, with a railway, a centre, housing and a business area added to the feature types. Gemini writes only the spec; the question is a fixed template, and code computes every comparison between the sites. Sites that differ in fewer than three computed facts are rejected (owner's decision, 29 Dec 2026).
- If validation fails, code sends the error back to Gemini for a repair, at most twice, then asks for a new prompt.
- Symbols are fixed (rectangles, lines, polygons, circles) with a legend, and every visual has a text description for screen readers.

## Marking engine

Marking uses IELTS's four Writing criteria: Task Achievement (Task 1) or Task Response (Task 2), Coherence and Cohesion, Lexical Resource, and Grammatical Range and Accuracy ([IELTS Academic Writing](https://ielts.org/take-a-test/test-types/ielts-academic-test/ielts-academic-format-writing)). Task 1 needs at least 150 words, Task 2 at least 250, and [Task 2 counts twice as much as Task 1](https://cambridgeenglish.org/exams-and-tests/ielts/test-format/) in the Writing score. The app implements that as Writing band = (Task 1 + 2 × Task 2) / 3, rounded to the nearest half band (.25 up to .5, .75 up to the next whole band). Each task band is the mean of its four criterion bands, rounded the same way.

The marker works in three Gemini passes plus code checks, so a wrong number in your essay is caught by comparison with the data, not by the model's impression.

1. **Code checks.** Word count, paragraph count, time used against the limit. Under-length is flagged and passed to the marker; the code hard-codes no penalty.
2. **Pass 1, evidence (Task 1).** Gemini extracts every factual claim in the essay and judges each against the stored data spec: correct, wrong figure, wrong trend, or unsupported. It also reports whether a clear overview exists (with the quote) and which entries of the answer key's key features the essay covers or misses. For Task 2 this pass lists the position taken, the main ideas, and whether every part of the question is answered.
3. **Pass 2, scoring, target-blind.** Gemini scores the four criteria from the official public band descriptors, stored in the repo as a versioned rubric file written compactly per band. Each criterion returns a band, two or three quoted pieces of evidence, and a `why_not_next_band` line, which counters generous scoring. Code then applies descriptor-based caps, for example Task Achievement is capped at 5 when pass 1 finds no clear overview, because the band 5 descriptor describes recounting detail with no clear overview ([official descriptors, May 2023](https://ielts.org/cdn/ielts-downloadable-assets/ielts-guidance-and-support/ielts-guides/ielts-writing-band-descriptors.pdf)).
4. **Pass 3, coaching, target-aware.** Using your target band (7, 7.5, 8 or 9), Gemini returns the three highest-value fixes, sentence-level corrections (original, correction, error category, one-line reason), a paragraph rewrite, vocabulary upgrades for the notebook, and a model answer at the target band. For Task 1 the model answer is written from the data spec, so its figures are right.

**Settings for all passes:** low temperature, JSON validated against a Zod schema, one retry on invalid output, rubric version and model name saved with every evaluation so old scores stay interpretable.

**Later option:** score twice and keep the lower band when the two runs differ by a full band. It doubles marking cost, so it ships only if scores look unstable.

## Data model

One prompt can have several visuals, one attempt belongs to one prompt, and one attempt gets one evaluation (a re-mark adds a new row). Auth tables and invite codes come over from the speaking app (the email allowlist was dropped for invite codes, 15 Dec 2026). `users` gains `target_band` (7, 7.5, 8 or 9; default 7).

| Table | Key columns | Notes |
| --- | --- | --- |
| `prompts` | `user_id` (null = admin library), `task_type`, `subtype`, `topic`, `question_text`, `visual_spec` (jsonb array), `answer_key` (jsonb), `difficulty` | `subtype` is line, bar, pie, table, mixed, process or map for Task 1, and opinion, discussion, advantages-disadvantages, problem-solution or two-part for Task 2. `visual_spec` holds the whole visual: chart data, a stage list, or two map layouts. `answer_key` holds the ground-truth facts, the key features an examiner expects, and for Task 2 the parts of the question. |
| `attempts` | `user_id`, `prompt_id`, `mode` (practice or exam), `target_band`, `time_limit_sec`, `time_used_sec`, `draft_text`, `final_text`, `word_count`, `status` | `status` runs drafting, submitted, marked, failed. The draft is saved every few seconds while writing. |
| `evaluations` | `user_id`, `attempt_id`, `rubric_version`, `text_model`, `claim_check` (jsonb), `criteria` (jsonb: four bands with evidence and `why_not_next_band`), `task_band`, `caps_applied`, `coaching` (jsonb) | Never overwritten; a re-mark inserts a new row. |
| `mistakes` | `user_id`, `attempt_id`, `category`, `original`, `correction`, `explanation` | Feeds the repeated-mistake view, grouped by `category`. |
| `vocab_notebook` | `user_id`, `phrase`, `meaning`, `example`, `source_attempt_id` | Filled from pass 3 vocabulary upgrades. |
| `usage_events` | `user_id`, `kind` (mark, visual, extract), `created_at` | Audit log only (decided 15 Dec 2026). Daily limits per `kind` are enforced by atomic counters in `rate_buckets` and `limit_buckets`, because counting rows after the fact can race. The admin is exempt from the daily caps, not from the per-minute burst cap. |

## Pages and user flow

The main flow is: pick a task, get a prompt, write under the timer, submit, read the result, then rewrite or move on.

| Page | What it does |
| --- | --- |
| `/` dashboard | Latest bands per criterion, today's usage against the daily limit, buttons for New Task 1, New Task 2 and Full test. |
| `/new/task1` | Pick a visual type or choose random, optionally enter a topic. Shows the generated visual and the question line before you start. A "regenerate" button replaces a bad visual. |
| `/new/task2` | Pick an essay type or random, optionally enter a topic. "Use my own question" (`/new/task2/custom`) takes a pasted question instead: the learner confirms its type and parts, by AI reading or by hand, and it is kept exactly as pasted (owner's decision, 31 Dec 2026). |
| `/write/[attemptId]` | Split screen: visual and question on the left, editor on the right, with timer, word count and autosave. Exam mode hides hints and spellcheck. Submit marks the attempt. |
| `/results/[attemptId]` | Overall task band and four criterion cards with evidence. Annotated essay with inline corrections. For Task 1: data-accuracy table from the claim check, and key features covered versus missed. Target-band model answer behind a toggle. A "rewrite and compare" button starts a second attempt on the same prompt. |
| `/history` | All attempts with task type, band and word count. |
| `/progress` | Band per criterion over time, split by Task 1 and Task 2. |
| `/mistakes`, `/vocab` | Repeated mistakes by category; vocabulary notebook. |
| `/library` | Saved prompts to redo, plus the admin-curated library. |
| `/settings` | Target band and sign-in details. |

Every page works on a phone, but writing a full essay is meant for a keyboard. The editor warns once if the screen is narrow and touch-only.

## Phases for Claude Code

Six phases, built one at a time, plus an optional seventh. Claude Code stops at each "done when", shows how to verify it, and runs lint, typecheck, tests and build before calling a phase finished.

| Phase | Build | Done when |
| --- | --- | --- |
| 1. Foundation | New repo and `CLAUDE.md`. Next.js, Neon, Drizzle schema for every table above, Auth.js with the allowlist and usage-limit helper copied from the speaking app, Gemini wrapper with Zod validation, Vercel deploy. A `npm run smoke` script that makes one text call with a JSON schema. | A signed-in user sees an empty dashboard on the Vercel URL. `npm run smoke` passes and prints the model ID the API accepted. Lint, typecheck, build and the schema-drift gate pass. |
| 2. Task 1 charts, end to end | Prompt generator (Gemini returns `visual_spec`, question line and `answer_key`; code validates series lengths, units and that pie slices sum to about 100). Renderers for line, bar, pie, table and mixed. Editor with timer, word count and autosave. Marking passes 0 to 3 for Task 1. Results page. | For each of the five chart types you can generate, write 150+ words, submit and get a result. A deliberately wrong figure in your essay appears as wrong in the claim-check table. A unit test confirms each rendered chart's data equals its stored spec. |
| 3. Process and map visuals | Process spec (stage list, linear or cycle) and map spec (grid, fixed feature types, earlier and later state) from Gemini. Code validation with up to two repair attempts. SVG renderers for both. Change list computed by code. Regenerate button and a separate daily limit for visual generation. | Ten prompts (five process, five map) generate and at least eight pass validation within two repairs. You check two maps' change lists against the drawings by hand. Marking works with the stage list or change list as ground truth. Renderer tests cover bounds and overlaps. |
| 4. Task 2 and full test | Generator for the five essay types with a question-parts checklist. Task 2 editor (40 minutes) and marking. Full test mode with a 60-minute clock and the combined Writing band. | A full test returns Task 1, Task 2 and an overall Writing band by (T1 + 2 × T2) / 3. Unit tests cover the rounding at .25 and .75. |
| 5. Progress and coaching | Progress charts, mistake log, vocabulary notebook, target-band setting (7, 7.5, 8, 9), rewrite-and-compare. | Changing the target band changes the coaching and model answer but not the criterion bands for the same essay (tested). |
| 6. Your own Task 1 images and hardening | Upload a chart or diagram photo; Gemini extracts a data spec; you confirm or correct it in a table; marking runs as usual. Uploads are never stored. Rate limits, data-table alternative for every chart, responsive and accessibility pass. | Upload, confirm and mark works. Signed-in pages pass an automated accessibility check. Daily limits hold for a non-admin test user. |
| 7. Optional image route | Image-model adapter behind an env flag: generate, vision check against the spec, store in Vercel Blob. Needs billing on the Gemini key. | With the flag on, five process images pass a vision check within two attempts. With it off, nothing else changes. |
| 8. History and re-analysis | `/history` lists the user's attempts, newest first (task type, date, word count, latest task band, number of evaluations), with Task 1 / Task 2 / full test filters and pagination; every query filters by `user_id`. An attempt page shows the saved `final_text`, its prompt and visual (rendered from the stored spec), and every evaluation in date order, each labelled with `rubric_version`, text model and target band. Re-mark re-runs passes 0 to 3 on the saved `final_text` against the stored prompt and spec and inserts a new `evaluations` row, never overwriting an old one. Re-coach keeps the criterion bands and re-runs only pass 3 for another target band, at lower cost. Any two evaluations can be compared side by side (bands per criterion, task band, a diff of the corrections), with a plain note that AI scores vary between runs and the model and `rubric_version` of each. Both actions spend the per-user `mark` allowance (admin exempt) and show the remaining count before the click. A past attempt can seed a new draft (text copied; the old attempt is never edited). The owner can delete an attempt and its evaluations after a confirmation, with a cascading delete. No `localStorage`, no Gemini from the browser, no stored uploads. | A test user can open a past attempt, re-mark it and see a second evaluation next to the first, re-coach it for another target band without any criterion band changing (tested), and delete it. A second user cannot see or act on the first user's attempts (tested). Daily limits hold for a non-admin test user. |

## Risks and honest limits

Band scores will be estimates, and nothing here can be checked against human examiners yet.

| Risk | What goes wrong | Mitigation |
| --- | --- | --- |
| Uncalibrated scoring | AI markers tend to score generously, and nothing here is compared with examiner marks. A band 7 versus 7.5 call is within noise. | Label every score an estimate. Force quoted evidence and `why_not_next_band` per criterion. Treat differences under half a band as noise. When you have essays with real examiner scores, add them as a calibration set. |
| Odd-looking maps and diagrams | Gemini places features badly: overlapping buildings, a road through a lake, a strange layout. The drawings are also plainer than real exam visuals. | Code validation of bounds, overlaps and label counts with up to two repairs, fixed symbols and a legend, a regenerate button, and real exam-style practice through the Phase 6 upload feature. |
| Model and limit churn | Google changes model names and free-tier limits without much notice, so a model ID or a daily allowance can stop working. | Model ID in an env var, one adapter module for Gemini calls, and `npm run smoke` before each deploy. |
| Free-tier limits | A long practice day can hit the free text-model limits. Marking and generation both spend tokens, and I haven't checked the current numbers. | Per-user daily limits counted separately for marking and visual generation, library reuse so repeats cost nothing, and a Gemini call per visual only when you ask for a new prompt. Billing and the image route are optional later choices. |
| Charts too tidy | Generated data looks cleaner than real exam visuals, so practice feels easier. | The generator prompt requires realistic units, three to six categories or series, uneven values and one clear overall trend, plus at least one comparison worth making. |
| Originality and privacy | Copying real exam questions into the library is a copyright problem, and essays are personal. | The generator writes original prompts only. Essays are visible only to their owner, with a delete-attempt button. Uploaded images are never stored. |

## CLAUDE.md and first Claude Code prompt

**Setup before Claude Code starts**

1. Create a GitHub repo `ielts_writing_coach` and clone it. Clone `ielts_speaking_coach` next to it as a read-only reference.
2. Save this plan in the new repo root as `IELTS_Writing_Coach_Plan.md` and add the `CLAUDE.md` below.
3. Create a new Neon project, a Vercel project, and a Gemini API key (paid billing is not required).
4. Open Claude Code in the new repo and paste the first prompt.

**CLAUDE.md**

```markdown
# IELTS Writing Coach

Invite-only web app for IELTS Academic Writing practice: generated Task 1 visuals, Task 2 prompts, timed writing, AI band estimates and feedback. Full plan: `IELTS_Writing_Coach_Plan.md` (read it before any phase). Reference for auth, usage limits, target bands, Gemini wrapper and schema-drift gate: `../ielts_speaking_coach` (read-only: copy patterns, never edit it).

## Stack
- Next.js (App Router, TypeScript) on Vercel
- Neon Postgres, Drizzle ORM and drizzle-kit migrations
- Auth.js (Google and email and password only; no GitHub OAuth), email allowlist
- Gemini API, server-side only. The model comes from env var GEMINI_TEXT_MODEL

## Hard rules
- Never call Gemini from the browser. Keys live in server env vars only.
- No localStorage or sessionStorage for app data. Drafts autosave to Neon.
- Every user-owned table has user_id and every query on it filters by it. Only the admin prompt library (prompts.user_id is null) is readable by all.
- Never store uploaded images. Never print or commit .env files; keep .env.example with names only.
- Label every score as an AI estimate, never an official IELTS band.

## Task 1 visuals (most important design rule)
- No Task 1 visual is drawn by an image model. Gemini's text model returns a JSON visual_spec (chart data, a stage list, or two map layouts on a grid), code validates it, the browser renders it, and the marker receives the same spec as ground truth.
- Process spec: five to nine stages. Map spec: a grid with fixed feature types and an earlier and a later state; code computes the change list by comparing them. If validation fails, send the error back to Gemini, at most twice.
- Every chart has a data-table alternative.

## Marking rules
- Four criteria per task. Writing band = (Task 1 + 2 x Task 2) / 3, rounded to the nearest half band.
- Passes: code checks, evidence (claim check), scoring (target-blind), coaching (target-aware). JSON validated with Zod, one retry, low temperature.
- Each criterion returns a band, quoted evidence and why_not_next_band. Save rubric_version and model name with every evaluation.
- Task Achievement is capped at 5 when there is no clear overview.

## Working style
- Build one phase at a time (plan section Phases for Claude Code). Stop at its done-when and show how to verify it.
- Keep it simple. Do not add libraries or features outside the plan without asking.
- Run lint, typecheck, tests and build before calling a phase done. Commit after each working step.
- Read current Gemini docs before writing model calls; model names and free-tier limits change.

## Current phase
Phase 1: Foundation.
```

**First prompt for Claude Code**

```text
Read CLAUDE.md and IELTS_Writing_Coach_Plan.md in full. Then read ../ielts_speaking_coach (its CLAUDE.md, auth setup, usage-limit code, Gemini wrapper, target-band logic and predeploy schema-drift gate). Do not write code yet. Reply with a short list of what you will copy as-is, what you will adapt, and what you will build new, plus any question about the plan. Wait for my OK.

After my OK, do Phase 1 only: scaffold the app, write the full Drizzle schema from the Data model section, wire Auth.js with the allowlist, add the usage-limit helper and the Gemini wrapper, and write npm run smoke (one JSON-schema text call; check current Gemini docs for the exact call). Deploy to Vercel. Stop at the Phase 1 done-when and show me how to verify it.
```

**Sources:** [IELTS Academic Writing format](https://ielts.org/take-a-test/test-types/ielts-academic-test/ielts-academic-format-writing), [IELTS test format and Task 2 weighting](https://cambridgeenglish.org/exams-and-tests/ielts/test-format/), [IELTS Writing band descriptors, May 2023](https://ielts.org/cdn/ielts-downloadable-assets/ielts-guidance-and-support/ielts-guides/ielts-writing-band-descriptors.pdf), [Gemini image generation guide](https://ai.google.dev/gemini-api/docs/image-generation) and [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing), as read on 15 Dec 2026 (the Google pages were served as stored copies, so confirm models and prices in the Phase 1 smoke test).
