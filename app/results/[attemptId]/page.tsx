/**
 * Results (plan: "Pages and user flow", /results/[attemptId]). Server-rendered
 * from the database: the task band and four criteria, the claim check against
 * the visual (chart figures, a stage list, or a map's computed change list),
 * the overview and key features, then the coaching. MarkingRunner
 * triggers whichever step is still missing and refreshes this page.
 *
 * Every score here is labelled an AI estimate.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import MarkingRunner from "@/components/MarkingRunner";
import Task1Visual from "@/components/Task1Visual";
import { requirePageUser } from "@/lib/auth/session";
import { getAttempt, getPrompt, latestEvaluation, type EvaluationView } from "@/lib/db/writing";
import { annotate } from "@/lib/marking/annotate";
import { CRITERIA, CRITERION_LABEL, formatBand } from "@/lib/marking/bands";
import type { ClaimVerdict, CoachingOutput } from "@/lib/marking/shapes";
import { isUuid } from "@/lib/route-helpers";
import { isChart, visualName, type VisualSpec } from "@/lib/task1/visual";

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

function verdictWords(specs: VisualSpec[]): VerdictWords {
  if (specs.every(isChart)) return CHART_VERDICT;
  return specs.some((s) => s.kind === "map") ? MAP_VERDICT : PROCESS_VERDICT;
}

/** "figure and trend", "stage", "feature and change": what the claim check looked at. */
function claimsAbout(specs: VisualSpec[]): string {
  if (specs.every(isChart)) return "Every figure and trend in your answer, checked against the chart's data.";
  if (specs.some((s) => s.kind === "map")) {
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

function Scores({ evaluation }: { evaluation: EvaluationView }) {
  const { criteria, capsApplied } = evaluation;
  return (
    <>
      <section className="card result__hero" aria-labelledby="band-title">
        <h2 id="band-title" className="result__label">
          Task 1 band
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
                  <h3>{CRITERION_LABEL[c]}</h3>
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

function ClaimCheck({ evaluation, specs }: { evaluation: EvaluationView; specs: VisualSpec[] }) {
  const VERDICT = verdictWords(specs);
  const { codeChecks, claims, overview, keyFeatures } = evaluation.claimCheck;
  const wrong = claims.filter((c) => c.verdict !== "correct").length;
  return (
    <>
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

function Coaching({ essay, coaching, targetBand }: { essay: string; coaching: CoachingOutput; targetBand: string }) {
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
          <summary>Show a band {targetBand} answer written from the same data</summary>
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

export default async function ResultsPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await requirePageUser();
  const { attemptId } = await params;
  if (!isUuid(attemptId)) notFound();

  const attempt = await getAttempt(user.id, attemptId);
  if (!attempt) notFound();
  if (attempt.status === "drafting") redirect(`/write/${attempt.id}`);
  const [prompt, evaluation] = await Promise.all([
    getPrompt(user.id, attempt.promptId),
    latestEvaluation(user.id, attempt.id),
  ]);
  if (!prompt) notFound();
  const essay = attempt.finalText ?? "";

  return (
    <main className="shell result">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link> · Task 1 · {visualName(prompt.specs)} ·{" "}
          {attempt.mode === "exam" ? "Exam mode" : "Practice"} · target {attempt.targetBand}
        </p>
        <h1>{prompt.topic ?? "Task 1 result"}</h1>
      </header>

      {evaluation ? (
        <>
          <Scores evaluation={evaluation} />
          <ClaimCheck evaluation={evaluation} specs={prompt.specs} />
          {evaluation.coaching.status === "ready" ? (
            <Coaching essay={essay} coaching={evaluation.coaching} targetBand={evaluation.coaching.targetBand} />
          ) : (
            <MarkingRunner attemptId={attempt.id} step="coach" />
          )}
          <p className="muted result__meta">
            Marked with {evaluation.textModel}, rubric {evaluation.rubricVersion}.
          </p>
        </>
      ) : (
        <MarkingRunner attemptId={attempt.id} step="mark" auto={attempt.status !== "failed"} />
      )}

      <details className="disclosure card">
        <summary>Show the task and your answer</summary>
        <div className="t1-question">
          {prompt.questionText.split(/\n\s*\n/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
        <Task1Visual specs={prompt.specs} />
        <h2 className="result__label">Your answer</h2>
        <div className="essay">
          {paragraphs(essay).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      </details>

      <div className="button-row">
        <Link href="/new/task1" className="button">
          New Task 1
        </Link>
        <Link href="/" className="button button--ghost">
          Dashboard
        </Link>
      </div>
    </main>
  );
}
