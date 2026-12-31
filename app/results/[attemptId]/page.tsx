/**
 * Results (plan: "Pages and user flow", /results/[attemptId]). Server-rendered
 * from the database: the task band and four criteria, then for Task 1 the
 * claim check against the visual (chart figures, a stage list, or a map's
 * computed change list) with the overview and key features, or for Task 2 the
 * position and how fully each part of the question is answered; then the
 * coaching, with a way to coach the same answer at another target band
 * (the scores stay, only pass 3 runs again) or mark it again (Phase 8; both
 * add a new evaluation, listed on /history/[attemptId]). MarkingRunner triggers
 * whichever step is still missing and refreshes this page.
 *
 * Rewrite and compare (Phase 5): "Rewrite this answer" starts a practice
 * attempt on the same prompt, and once a prompt has two or more marked
 * answers, a table compares them criterion by criterion, with the change from
 * the answer before stated as a number.
 *
 * Every score here is labelled an AI estimate.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import MarkingRunner from "@/components/MarkingRunner";
import Reanalysis, { type MarksLeft } from "@/components/Reanalysis";
import RewriteButton from "@/components/RewriteButton";
import Task1Visual from "@/components/Task1Visual";
import Task2Question from "@/components/Task2Question";
import { requirePageUser } from "@/lib/auth/session";
import { fullTestForAttempt } from "@/lib/db/full-tests";
import {
  attemptsOnPrompt,
  getAttempt,
  getPrompt,
  latestEvaluation,
  type EvaluationView,
  type PromptAttempt,
} from "@/lib/db/writing";
import { annotate } from "@/lib/marking/annotate";
import {
  CRITERIA,
  criterionLabels,
  criterionShort,
  formatBand,
  formatDelta,
  type CodeChecks,
} from "@/lib/marking/bands";
import {
  isTask2Check,
  type ClaimVerdict,
  type CoachingOutput,
  type PartCoverage,
  type StoredClaimCheck,
  type StoredTask2Check,
} from "@/lib/marking/shapes";
import { marksLeftFrom } from "@/lib/history";
import { usageToday } from "@/lib/rate-limit";
import { isUuid } from "@/lib/route-helpers";
import { isChart, isMap, isMapList, isMapSingle, isMapSites, visualName, type VisualSpec } from "@/lib/task1/visual";
import { isTask2Type, TASK2_TYPE_NAME } from "@/lib/task2/spec";
import { DATE_TIME_FORMAT } from "@/lib/time";

export const metadata: Metadata = { title: "Results | IELTS Writing Coach" };

/**
 * The stored verdicts are the same for every visual; only the wording
 * differs. For a process or a map, "wrong figure" is a wrong detail (a stage,
 * a feature, a place) and "wrong trend" a wrong order or a change described
 * the wrong way round (lib/marking/task1.ts, EVIDENCE_SYSTEM).
 */
type VerdictWords = Record<ClaimVerdict, { label: string; badge: string }>;

const CHART_VERDICT: VerdictWords = {
  correct: { label: "Correct", badge: "badge badge--success" },
  wrong_figure: { label: "Wrong figure", badge: "badge badge--danger" },
  wrong_trend: { label: "Wrong trend", badge: "badge badge--danger" },
  unsupported: { label: "Not in the data", badge: "badge badge--warning" },
};

const PROCESS_VERDICT: VerdictWords = {
  ...CHART_VERDICT,
  wrong_figure: { label: "Wrong detail", badge: "badge badge--danger" },
  wrong_trend: { label: "Wrong order", badge: "badge badge--danger" },
  unsupported: { label: "Not in the diagram", badge: "badge badge--warning" },
};

const MAP_VERDICT: VerdictWords = {
  ...CHART_VERDICT,
  wrong_figure: { label: "Wrong detail", badge: "badge badge--danger" },
  wrong_trend: { label: "Wrong change", badge: "badge badge--danger" },
  unsupported: { label: "Not on the maps", badge: "badge badge--warning" },
};

const MAP_SINGLE_VERDICT: VerdictWords = {
  ...MAP_VERDICT,
  wrong_trend: { label: "Wrong comparison", badge: "badge badge--danger" },
  unsupported: { label: "Not on the map", badge: "badge badge--warning" },
};

function verdictWords(specs: VisualSpec[]): VerdictWords {
  if (specs.every(isChart)) return CHART_VERDICT;
  if (specs.some((s) => isMapSingle(s) || isMapSites(s))) return MAP_SINGLE_VERDICT;
  return specs.some((s) => isMap(s) || isMapList(s)) ? MAP_VERDICT : PROCESS_VERDICT;
}

/** "figure and trend", "stage", "feature and change": what the claim check looked at. */
function claimsAbout(specs: VisualSpec[]): string {
  if (specs.every(isChart)) return "Every figure and trend in your answer, checked against the chart's data.";
  if (specs.some(isMapSites)) {
    return "Every place, connection and comparison in your answer, checked against the facts computed from the map.";
  }
  if (specs.some(isMapSingle)) {
    return "Every place, connection and comparison in your answer, checked against the lists you confirmed for your map.";
  }
  if (specs.some(isMapList)) {
    return "Every feature, place and change in your answer, checked against the lists you confirmed for your maps.";
  }
  if (specs.some(isMap)) {
    return "Every feature, place and change in your answer, checked against the maps and the change list computed from them.";
  }
  return "Every stage and step in your answer, checked against the diagram's stage list.";
}

function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function minutes(seconds: number | null): string {
  if (seconds === null) return "not recorded";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m} min ${String(s).padStart(2, "0")} s`;
}

type TaskKey = "task1" | "task2";
const TASK_LABEL: Record<TaskKey, string> = { task1: "Task 1", task2: "Task 2" };

function Scores({ evaluation, task }: { evaluation: EvaluationView; task: TaskKey }) {
  const { criteria, capsApplied } = evaluation;
  const labels = criterionLabels(task);
  return (
    <>
      <section className="card result__hero" aria-labelledby="band-title">
        <h2 id="band-title" className="result__label">
          {TASK_LABEL[task]} band
        </h2>
        <p className="result__band">{formatBand(evaluation.taskBand)}</p>
        <p className="estimate-note">AI estimate, not an official IELTS band</p>
        <p className="muted">The mean of the four criteria, rounded to the nearest half band.</p>
      </section>

      {capsApplied.length > 0 ? (
        <div className="alert alert--soft" role="note">
          <ul className="bullets bullets--tight">
            {capsApplied.map((cap) => (
              <li key={cap.code}>{cap.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <section aria-labelledby="criteria-title">
        <h2 id="criteria-title">The four criteria</h2>
        <ul className="criteria-grid" role="list">
          {CRITERIA.map((c) => {
            const item = criteria[c];
            return (
              <li key={c} className="card criterion">
                <div className="criterion__head">
                  <h3>{labels[c]}</h3>
                  <span className="criterion__band">{formatBand(item.band)}</span>
                </div>
                {item.modelBand !== item.band ? (
                  <p className="muted">Capped from {formatBand(item.modelBand)}.</p>
                ) : null}
                <ul className="evidence-list" aria-label="Evidence from your answer">
                  {item.evidence.map((quote, i) => (
                    <li key={i}>&ldquo;{quote}&rdquo;</li>
                  ))}
                </ul>
                <p className="criterion__why">
                  <strong>{item.band >= 9 ? "Why band 9: " : `Why not ${item.band + 1}: `}</strong>
                  {item.whyNotNextBand}
                </p>
              </li>
            );
          })}
        </ul>
        <p className="estimate-note">All bands are AI estimates, not official IELTS bands.</p>
      </section>
    </>
  );
}

function LengthAndTime({ codeChecks }: { codeChecks: CodeChecks }) {
  return (
      <section className="card" aria-labelledby="checks-title">
        <h2 id="checks-title">Length and time</h2>
        <dl className="settings-facts">
          <div className="settings-facts__row">
            <dt>Words</dt>
            <dd>
              {codeChecks.words}
              {codeChecks.underLength ? (
                <>
                  {" "}
                  <span className="badge badge--warning">Under {codeChecks.minWords}</span>
                </>
              ) : null}
            </dd>
          </div>
          <div className="settings-facts__row">
            <dt>Paragraphs</dt>
            <dd>{codeChecks.paragraphs}</dd>
          </div>
          <div className="settings-facts__row">
            <dt>Time used</dt>
            <dd>
              {minutes(codeChecks.timeUsedSec)}
              {codeChecks.overTime ? (
                <>
                  {" "}
                  <span className="badge badge--warning">Over time</span>
                </>
              ) : null}
            </dd>
          </div>
        </dl>
      </section>
  );
}

function ClaimCheck({ check, specs }: { check: StoredClaimCheck; specs: VisualSpec[] }) {
  const VERDICT = verdictWords(specs);
  const { codeChecks, claims, overview, keyFeatures } = check;
  const wrong = claims.filter((c) => c.verdict !== "correct").length;
  return (
    <>
      <LengthAndTime codeChecks={codeChecks} />

      <section className="card" aria-labelledby="claims-title">
        <h2 id="claims-title">Claim check</h2>
        <p className="muted">
          {claimsAbout(specs)} {claims.length} claims, {wrong} not matching.
        </p>
        {claims.length > 0 ? (
          <div className="table-scroll" role="region" tabIndex={0} aria-label="Claims checked against the data">
            <table className="data-table claims-table">
              <thead>
                <tr>
                  <th scope="col">Your claim</th>
                  <th scope="col">Verdict</th>
                  <th scope="col">What the data shows</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((claim, i) => (
                  <tr key={i}>
                    <th scope="row">&ldquo;{claim.quote}&rdquo;</th>
                    <td>
                      <span className={VERDICT[claim.verdict].badge}>{VERDICT[claim.verdict].label}</span>
                    </td>
                    <td>{claim.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No claims about the visual were found.</p>
        )}
      </section>

      <section className="card" aria-labelledby="overview-title">
        <h2 id="overview-title">Overview and key features</h2>
        {overview.present ? (
          <p>
            <span className="badge badge--success">Overview found</span> &ldquo;{overview.quote}&rdquo;
          </p>
        ) : (
          <p>
            <span className="badge badge--danger">No clear overview</span> Add two sentences that sum up the main
            trends, differences, stages or changes without details. Without one, Task Achievement is capped at 5.
          </p>
        )}
        <ul className="feature-list" role="list">
          {keyFeatures.map((f) => (
            <li key={f.id} className="feature-list__item">
              <span className={f.covered ? "badge badge--success" : "badge"}>{f.covered ? "Covered" : "Missed"}</span>
              <span>
                {f.text}
                {f.covered && f.quote ? <span className="muted"> &ldquo;{f.quote}&rdquo;</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

const COVERAGE: Record<PartCoverage, { label: string; badge: string }> = {
  full: { label: "Answered", badge: "badge badge--success" },
  partial: { label: "Partly answered", badge: "badge badge--warning" },
  none: { label: "Not answered", badge: "badge badge--danger" },
};

function QuestionCoverage({ check }: { check: StoredTask2Check }) {
  const { codeChecks, position, positionRequired, mainIdeas, parts } = check;
  const missed = parts.filter((p) => p.coverage === "none").length;
  return (
    <>
      <LengthAndTime codeChecks={codeChecks} />

      <section className="card" aria-labelledby="coverage-title">
        <h2 id="coverage-title">Question coverage</h2>
        <p className="muted">
          Every part of the question, checked against your essay. {parts.length} parts, {missed} not answered.
          {missed > 0 ? " A part left unanswered caps Task Response at 5." : ""}
        </p>
        <div className="table-scroll" role="region" tabIndex={0} aria-label="Parts of the question and how your essay answers them">
          <table className="data-table claims-table">
            <thead>
              <tr>
                <th scope="col">Part of the question</th>
                <th scope="col">Verdict</th>
                <th scope="col">Where you answer it</th>
              </tr>
            </thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.id}>
                  <th scope="row">{p.text}</th>
                  <td>
                    <span className={COVERAGE[p.coverage].badge}>{COVERAGE[p.coverage].label}</span>
                  </td>
                  <td>
                    {p.quote ? <>&ldquo;{p.quote}&rdquo; </> : null}
                    {p.comment ? <span className="muted">{p.comment}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" aria-labelledby="position-title">
        <h2 id="position-title">Position and main ideas</h2>
        {position.present ? (
          <p>
            <span className="badge badge--success">Position found</span> {position.summary ? <>{position.summary}: </> : null}
            &ldquo;{position.quote}&rdquo;
          </p>
        ) : positionRequired ? (
          <p>
            <span className="badge badge--danger">No clear position</span> The question asks for your view. State it in
            the introduction and keep to it. Without one, Task Response is capped at 5.
          </p>
        ) : (
          <p>
            <span className="badge">No position stated</span> This question does not ask for one directly.
          </p>
        )}
        {mainIdeas.length > 0 ? (
          <ul className="feature-list" role="list">
            {mainIdeas.map((m, i) => (
              <li key={i} className="feature-list__item">
                <span className={m.developed ? "badge badge--success" : "badge"}>{m.developed ? "Developed" : "Stated only"}</span>
                <span>
                  {m.idea}
                  {m.quote ? <span className="muted"> &ldquo;{m.quote}&rdquo;</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No main ideas were found.</p>
        )}
      </section>
    </>
  );
}

function Coaching({
  essay,
  coaching,
  targetBand,
  task,
}: {
  essay: string;
  coaching: CoachingOutput;
  targetBand: string;
  task: TaskKey;
}) {
  const pieces = annotate(essay, coaching.corrections);
  return (
    <>
      <section className="card card--priority" aria-labelledby="fixes-title">
        <h2 id="fixes-title">Top fixes for band {targetBand}</h2>
        <ol className="bullets bullets--ranked">
          {coaching.topFixes.map((fix, i) => (
            <li key={i}>{fix}</li>
          ))}
        </ol>
      </section>

      <section className="card" aria-labelledby="essay-title">
        <h2 id="essay-title">Your answer, corrected</h2>
        <div className="essay essay--annotated">
          {pieces.map((piece, i) =>
            piece.note ? (
              <mark key={i} className="annot">
                {piece.text}
                <span className="visually-hidden"> (correction {(piece.index ?? 0) + 1})</span>
                <sup className="annot__num" aria-hidden="true">
                  {(piece.index ?? 0) + 1}
                </sup>
              </mark>
            ) : (
              <span key={i}>{piece.text}</span>
            ),
          )}
        </div>
        {coaching.corrections.length > 0 ? (
          <ol className="mistakes corrections">
            {coaching.corrections.map((c, i) => (
              <li key={i}>
                <span className="tag">{c.category.replace(/_/g, " ")}</span>
                <p>
                  <s>{c.original}</s> → <strong>{c.correction}</strong>
                </p>
                {c.reason ? <p className="muted">{c.reason}</p> : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">No sentence-level corrections.</p>
        )}
      </section>

      {coaching.paragraphRewrite.rewritten ? (
        <section className="card" aria-labelledby="rewrite-title">
          <h2 id="rewrite-title">One paragraph, rewritten</h2>
          <div className="rewrite">
            <div className="panel">
              <h3 className="eyebrow">Yours</h3>
              <p>{coaching.paragraphRewrite.original}</p>
            </div>
            <div className="panel">
              <h3 className="eyebrow">At band {targetBand}</h3>
              <p>{coaching.paragraphRewrite.rewritten}</p>
            </div>
          </div>
        </section>
      ) : null}

      {coaching.vocabulary.length > 0 ? (
        <section className="card" aria-labelledby="vocab-title">
          <h2 id="vocab-title">Vocabulary for this task</h2>
          <ul className="vocab-list">
            {coaching.vocabulary.map((v, i) => (
              <li key={i}>
                <span className="vocab-list__phrase">{v.phrase}</span> <span className="muted">{v.meaning}</span>
                {v.example ? <p className="vocab-list__example">{v.example}</p> : null}
              </li>
            ))}
          </ul>
          <p className="muted">Saved to your vocabulary notebook.</p>
        </section>
      ) : null}

      <section className="card" aria-labelledby="model-title">
        <h2 id="model-title">Model answer</h2>
        <details className="disclosure">
          <summary>
            {task === "task2"
              ? `Show a band ${targetBand} answer to the same question`
              : `Show a band ${targetBand} answer written from the same data`}
          </summary>
          <div className="essay">
            {paragraphs(coaching.modelAnswer).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </details>
      </section>
    </>
  );
}

function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return null;
  const d = now - before;
  const cls = d > 0 ? "delta delta--up" : d < 0 ? "delta delta--down" : "delta";
  return (
    <span className={cls}>
      {" "}
      {formatDelta(d)}
      <span className="visually-hidden"> from the answer before</span>
    </span>
  );
}

/**
 * Every marked answer to this prompt, oldest first, with each band's change
 * from the answer before. Then this answer and the one before it, side by
 * side. Nothing here calls Gemini: both were marked when they were written.
 */
function PromptAttempts({
  attempts,
  currentId,
  task,
}: {
  attempts: PromptAttempt[];
  currentId: string;
  task: TaskKey;
}) {
  const short = criterionShort(task);
  const labels = criterionLabels(task);
  const index = attempts.findIndex((a) => a.id === currentId);
  const other = index > 0 ? attempts[index - 1] : attempts[1];
  const current = attempts[index];
  const pair = current && other ? (index > 0 ? [other, current] : [current, other]) : null;
  return (
    <section className="card" aria-labelledby="compare-title">
      <h2 id="compare-title">Your attempts at this prompt</h2>
      <p className="muted">
        {attempts.length} marked answers, oldest first. Each band shows its change from the answer before. A change of
        half a band is within the noise of an AI estimate.
      </p>
      <div className="table-scroll" role="region" tabIndex={0} aria-label="Bands for each attempt at this prompt">
        <table className="data-table compare-table">
          <thead>
            <tr>
              <th scope="col">Answer</th>
              <th scope="col">Words</th>
              {CRITERIA.map((c) => (
                <th key={c} scope="col">
                  <abbr title={labels[c]}>{short[c]}</abbr>
                </th>
              ))}
              <th scope="col">Task band</th>
            </tr>
          </thead>
          <tbody>
            {attempts.map((a, i) => {
              const before = i > 0 ? attempts[i - 1] : undefined;
              const when = DATE_TIME_FORMAT.format(a.submittedAt ?? a.createdAt);
              return (
                <tr key={a.id} aria-current={a.id === currentId ? "true" : undefined}>
                  <th scope="row">
                    {a.id === currentId ? (
                      <>
                        {when} <span className="badge badge--accent">This answer</span>
                      </>
                    ) : (
                      <Link href={`/results/${a.id}`}>{when}</Link>
                    )}
                  </th>
                  <td>{a.wordCount ?? "–"}</td>
                  {CRITERIA.map((c) => (
                    <td key={c}>
                      {formatBand(a.bands[c])}
                      <Delta now={a.bands[c]} before={before?.bands[c]} />
                    </td>
                  ))}
                  <td>
                    <strong>{formatBand(a.taskBand)}</strong>
                    <Delta now={a.taskBand} before={before?.taskBand} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="estimate-note">All bands are AI estimates, not official IELTS bands.</p>
      {pair ? (
        <details className="disclosure">
          <summary>Show this answer and the one before it side by side</summary>
          <div className="rewrite">
            {pair.map((a) => (
              <div key={a.id} className="panel">
                <h3 className="eyebrow">
                  {a.id === currentId ? "This answer" : "The other answer"} ·{" "}
                  {DATE_TIME_FORMAT.format(a.submittedAt ?? a.createdAt)} · band {formatBand(a.taskBand)}
                </h3>
                <div className="essay">
                  {paragraphs(a.finalText).map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

export default async function ResultsPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await requirePageUser();
  const { attemptId } = await params;
  if (!isUuid(attemptId)) notFound();

  const attempt = await getAttempt(user.id, attemptId);
  if (!attempt) notFound();
  if (attempt.status === "drafting") redirect(`/write/${attempt.id}`);
  const [prompt, evaluation, test, onPrompt, usage] = await Promise.all([
    getPrompt(user.id, attempt.promptId),
    latestEvaluation(user.id, attempt.id),
    fullTestForAttempt(user.id, attempt.id),
    attemptsOnPrompt(user.id, attempt.promptId),
    user.role === "admin" ? Promise.resolve(null) : usageToday(user.id),
  ]);
  const marksLeft: MarksLeft = marksLeftFrom(user.role, usage);
  if (!prompt) notFound();
  const essay = attempt.finalText ?? "";
  const task: TaskKey = prompt.taskType;
  const kindName =
    task === "task2" ? (isTask2Type(prompt.subtype) ? TASK2_TYPE_NAME[prompt.subtype] : "Essay") : visualName(prompt.specs);
  const check = evaluation?.claimCheck;

  return (
    <main className="shell result">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link>
          {test ? (
            <>
              {" "}
              · <Link href={`/test/${test.id}/results`}>Full test</Link>
            </>
          ) : null}{" "}
          · {TASK_LABEL[task]} · {kindName} · {test ? "Full test" : attempt.mode === "exam" ? "Exam mode" : "Practice"} ·
          target {formatBand(Number(attempt.targetBand))}
        </p>
        <h1>{prompt.topic ?? `${TASK_LABEL[task]} result`}</h1>
      </header>

      {evaluation && check ? (
        <>
          <Scores evaluation={evaluation} task={task} />
          {isTask2Check(check) ? <QuestionCoverage check={check} /> : <ClaimCheck check={check} specs={prompt.specs} />}
          {evaluation.coaching.status === "ready" ? (
            <>
              <Coaching
                essay={essay}
                coaching={evaluation.coaching}
                targetBand={formatBand(Number(evaluation.coaching.targetBand))}
                task={task}
              />
              <Reanalysis
                attemptId={attempt.id}
                currentTarget={evaluation.coaching.targetBand}
                canRemark={attempt.status === "marked"}
                marksLeft={marksLeft}
              />
            </>
          ) : (
            <MarkingRunner attemptId={attempt.id} step="coach" task={task} />
          )}
          <p className="muted result__meta">
            Marked with {evaluation.textModel}, rubric {evaluation.rubricVersion}.{" "}
            <Link href={`/history/${attempt.id}`}>Every evaluation of this answer</Link>
          </p>
          {onPrompt.length >= 2 ? <PromptAttempts attempts={onPrompt} currentId={attempt.id} task={task} /> : null}
        </>
      ) : (
        <MarkingRunner attemptId={attempt.id} step="mark" task={task} auto={attempt.status !== "failed"} />
      )}

      <details className="disclosure card">
        <summary>Show the task and your answer</summary>
        {task === "task2" ? (
          <Task2Question
            questionText={prompt.questionText}
            parts={prompt.answerKey.parts ?? []}
            showParts
            exact={prompt.answerKey.origin === "custom"}
          />
        ) : (
          <>
            <div className="t1-question">
              {prompt.questionText.split(/\n\s*\n/).map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
            <Task1Visual specs={prompt.specs} showChanges />
          </>
        )}
        <h2 className="result__label">Your answer</h2>
        <div className="essay">
          {paragraphs(essay).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      </details>

      <div className="button-row">
        {attempt.finalText !== null ? <RewriteButton attemptId={attempt.id} /> : null}
        <Link
          href={test ? "/new/test" : task === "task2" ? "/new/task2" : "/new/task1"}
          className={attempt.finalText !== null ? "button button--quiet" : "button"}
        >
          {test ? "New full test" : `New ${TASK_LABEL[task]}`}
        </Link>
        <Link href="/" className="button button--ghost">
          Dashboard
        </Link>
      </div>
    </main>
  );
}
