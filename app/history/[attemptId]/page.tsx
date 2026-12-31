/**
 * One attempt (Phase 8): the saved answer (final_text), its prompt and visual
 * rendered from the stored spec, and every evaluation in date order, each
 * labelled with its rubric version, text model and target band.
 *
 * Any two evaluations compare side by side (bands per criterion, task band,
 * and a diff of the corrections); `?a=` and `?b=` pick them through a plain
 * GET form, so nothing is kept in the browser. Re-mark and re-coach
 * (components/Reanalysis.tsx) show today's markings left before the click.
 * "Start a new attempt from this answer" copies the text into a new draft and
 * leaves this attempt as it is. Delete asks first (components/DeleteAttempt).
 *
 * Everything here is read with the caller's userId: another user's attempt is
 * a 404, the same as a missing one.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import DeleteAttempt from "@/components/DeleteAttempt";
import MarkingRunner from "@/components/MarkingRunner";
import Reanalysis, { type MarksLeft } from "@/components/Reanalysis";
import RewriteButton from "@/components/RewriteButton";
import Task1Visual from "@/components/Task1Visual";
import Task2Question from "@/components/Task2Question";
import { requirePageUser } from "@/lib/auth/session";
import { fullTestForAttempt } from "@/lib/db/full-tests";
import { evaluationsFor, getAttempt, getPrompt, type EvaluationView } from "@/lib/db/writing";
import { diffCorrections, kindName, marksLeftFrom, pickComparison } from "@/lib/history";
import { CRITERIA, criterionLabels, criterionShort, formatBand, formatDelta } from "@/lib/marking/bands";
import type { CoachingOutput } from "@/lib/marking/shapes";
import { usageToday } from "@/lib/rate-limit";
import { isUuid } from "@/lib/route-helpers";
import { DATE_TIME_FORMAT } from "@/lib/time";

export const metadata: Metadata = { title: "Attempt | IELTS Writing Coach" };

type TaskKey = "task1" | "task2";
type Correction = CoachingOutput["corrections"][number];

function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** The target band an evaluation's coaching was written for, or why there is none yet. */
function targetOf(e: EvaluationView): string {
  if (e.coaching.status === "ready") return `band ${formatBand(Number(e.coaching.targetBand))}`;
  return e.coaching.status === "running" ? "feedback being written" : "feedback not written yet";
}

/** "Evaluation 2 (re-coach of 1)": the number of the evaluation a re-coach copied its scores from. */
function kindOf(e: EvaluationView, numberOf: Map<string, number>): string {
  if (e.coaching.status === "ready" && e.coaching.recoachOf) {
    const from = numberOf.get(e.coaching.recoachOf);
    return from ? `Re-coach of evaluation ${from}, same scores` : "Re-coach, same scores";
  }
  return "Marking";
}

function Delta({ a, b }: { a: number; b: number }) {
  const d = b - a;
  const cls = d > 0 ? "delta delta--up" : d < 0 ? "delta delta--down" : "delta";
  return <span className={cls}>{d === 0 ? "no change" : formatDelta(d)}</span>;
}

function CorrectionText({ c }: { c: Correction }) {
  return (
    <>
      <span className="tag">{c.category.replace(/_/g, " ")}</span> <s>{c.original}</s> → <strong>{c.correction}</strong>
    </>
  );
}

function Comparison({
  a,
  b,
  numberOf,
  task,
  evaluations,
}: {
  a: EvaluationView;
  b: EvaluationView;
  numberOf: Map<string, number>;
  task: TaskKey;
  evaluations: EvaluationView[];
}) {
  const labels = criterionLabels(task);
  const na = numberOf.get(a.id) ?? 0;
  const nb = numberOf.get(b.id) ?? 0;
  const ready = a.coaching.status === "ready" && b.coaching.status === "ready";
  const diff =
    a.coaching.status === "ready" && b.coaching.status === "ready"
      ? diffCorrections(a.coaching.corrections, b.coaching.corrections)
      : null;
  return (
    <section className="card" aria-labelledby="compare-title">
      <h2 id="compare-title">
        Compare evaluation {na} and evaluation {nb}
      </h2>
      <p className="notice" role="note">
        AI scores can vary between runs of the same answer, even with the same model and rubric. A change of half a band
        is within that noise. The model and rubric version of each evaluation are shown below.
      </p>

      {evaluations.length > 2 ? (
        <form method="get" className="compare-form" aria-label="Choose two evaluations to compare">
          <div className="field">
            <label className="field__label" htmlFor="compare-a">
              First
            </label>
            <select id="compare-a" name="a" className="input" defaultValue={a.id}>
              {evaluations.map((e) => (
                <option key={e.id} value={e.id}>
                  Evaluation {numberOf.get(e.id)} · {DATE_TIME_FORMAT.format(e.createdAt)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="compare-b">
              Second
            </label>
            <select id="compare-b" name="b" className="input" defaultValue={b.id}>
              {evaluations.map((e) => (
                <option key={e.id} value={e.id}>
                  Evaluation {numberOf.get(e.id)} · {DATE_TIME_FORMAT.format(e.createdAt)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="button button--quiet">
            Compare
          </button>
        </form>
      ) : null}

      <div className="table-scroll" role="region" tabIndex={0} aria-label="Two evaluations side by side">
        <table className="data-table compare-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Item</span>
              </th>
              <th scope="col">Evaluation {na}</th>
              <th scope="col">Evaluation {nb}</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            {CRITERIA.map((c) => (
              <tr key={c}>
                <th scope="row">{labels[c]}</th>
                <td>{formatBand(a.criteria[c].band)}</td>
                <td>{formatBand(b.criteria[c].band)}</td>
                <td>
                  <Delta a={a.criteria[c].band} b={b.criteria[c].band} />
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row">Task band</th>
              <td>
                <strong>{formatBand(a.taskBand)}</strong>
              </td>
              <td>
                <strong>{formatBand(b.taskBand)}</strong>
              </td>
              <td>
                <Delta a={a.taskBand} b={b.taskBand} />
              </td>
            </tr>
            <tr>
              <th scope="row">Date</th>
              <td>{DATE_TIME_FORMAT.format(a.createdAt)}</td>
              <td>{DATE_TIME_FORMAT.format(b.createdAt)}</td>
              <td />
            </tr>
            <tr>
              <th scope="row">Kind</th>
              <td>{kindOf(a, numberOf)}</td>
              <td>{kindOf(b, numberOf)}</td>
              <td />
            </tr>
            <tr>
              <th scope="row">Text model</th>
              <td>{a.textModel}</td>
              <td>{b.textModel}</td>
              <td />
            </tr>
            <tr>
              <th scope="row">Rubric version</th>
              <td>{a.rubricVersion}</td>
              <td>{b.rubricVersion}</td>
              <td />
            </tr>
            <tr>
              <th scope="row">Target band</th>
              <td>{targetOf(a)}</td>
              <td>{targetOf(b)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="estimate-note">All bands are AI estimates, not official IELTS bands.</p>

      <h3>Corrections</h3>
      {!ready || !diff ? (
        <p className="muted">The corrections compare once both evaluations have their feedback.</p>
      ) : (
        <div className="correction-diff">
          <div>
            <h4>Only in evaluation {na} ({diff.onlyA.length})</h4>
            {diff.onlyA.length > 0 ? (
              <ul className="bullets">
                {diff.onlyA.map((c, i) => (
                  <li key={i}>
                    <CorrectionText c={c} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">None.</p>
            )}
          </div>
          <div>
            <h4>Only in evaluation {nb} ({diff.onlyB.length})</h4>
            {diff.onlyB.length > 0 ? (
              <ul className="bullets">
                {diff.onlyB.map((c, i) => (
                  <li key={i}>
                    <CorrectionText c={c} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">None.</p>
            )}
          </div>
          <div>
            <h4>Corrected differently ({diff.changed.length})</h4>
            {diff.changed.length > 0 ? (
              <ul className="bullets">
                {diff.changed.map((pair, i) => (
                  <li key={i}>
                    <s>{pair.a.original}</s>: evaluation {na} says <strong>{pair.a.correction}</strong>, evaluation {nb}{" "}
                    says <strong>{pair.b.correction}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">None.</p>
            )}
          </div>
          <div>
            <h4>In both ({diff.same.length})</h4>
            {diff.same.length > 0 ? (
              <ul className="bullets">
                {diff.same.map((c, i) => (
                  <li key={i}>
                    <CorrectionText c={c} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">None.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default async function AttemptPage({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser();
  const { attemptId } = await params;
  if (!isUuid(attemptId)) notFound();

  const attempt = await getAttempt(user.id, attemptId);
  if (!attempt) notFound();
  const [prompt, evaluations, test, usage, query] = await Promise.all([
    getPrompt(user.id, attempt.promptId),
    evaluationsFor(user.id, attempt.id),
    fullTestForAttempt(user.id, attempt.id),
    user.role === "admin" ? Promise.resolve(null) : usageToday(user.id),
    searchParams,
  ]);
  if (!prompt) notFound();

  const task: TaskKey = prompt.taskType;
  const short = criterionShort(task);
  const labels = criterionLabels(task);
  const numberOf = new Map(evaluations.map((e, i) => [e.id, i + 1]));
  const latest = evaluations.at(-1) ?? null;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const pair = pickComparison(
    evaluations.map((e) => e.id),
    one(query.a),
    one(query.b),
  );
  const compared = pair
    ? ([evaluations.find((e) => e.id === pair[0]), evaluations.find((e) => e.id === pair[1])] as const)
    : null;
  const marksLeft: MarksLeft = marksLeftFrom(user.role, usage);
  const essay = attempt.finalText ?? "";

  return (
    <main className="shell result">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/history">History</Link>
          {test ? (
            <>
              {" "}
              · <Link href={`/test/${test.id}/results`}>Full test</Link>
            </>
          ) : null}{" "}
          · {task === "task2" ? "Task 2" : "Task 1"} · {kindName(task, prompt.subtype)} ·{" "}
          {test ? "Full test" : attempt.mode === "exam" ? "Exam mode" : "Practice"} ·{" "}
          {DATE_TIME_FORMAT.format(attempt.submittedAt ?? attempt.createdAt)}
        </p>
        <h1>{prompt.topic ?? kindName(task, prompt.subtype)}</h1>
      </header>

      {attempt.status === "drafting" ? (
        <div className="notice" role="note">
          <span>
            This answer is still a draft. <Link href={test ? `/test/${test.id}` : `/write/${attempt.id}`}>Keep writing</Link>
            .
          </span>
        </div>
      ) : evaluations.length === 0 ? (
        <div className="notice" role="note">
          <span>
            {attempt.status === "failed" ? "The marking did not finish." : "This answer has not been marked yet."}{" "}
            <Link href={`/results/${attempt.id}`}>Open the results page to mark it</Link>.
          </span>
        </div>
      ) : null}

      <section className="card" aria-labelledby="task-title">
        <h2 id="task-title">The task</h2>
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
            <Task1Visual specs={prompt.specs} showChanges={attempt.status !== "drafting"} />
          </>
        )}
      </section>

      {attempt.finalText !== null ? (
        <section className="card" aria-labelledby="answer-title">
          <h2 id="answer-title">Your answer</h2>
          <p className="muted">{attempt.wordCount ?? 0} words, as handed in. Re-marking uses exactly this text.</p>
          <div className="essay">
            {paragraphs(essay).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </section>
      ) : null}

      {evaluations.length > 0 ? (
        <section aria-labelledby="evaluations-title">
          <h2 id="evaluations-title">Evaluations, oldest first</h2>
          <ol className="evaluation-list" role="list">
            {evaluations.map((e) => {
              const n = numberOf.get(e.id) ?? 0;
              return (
                <li key={e.id} className="card evaluation-item">
                  <div className="evaluation-item__head">
                    <h3>
                      Evaluation {n}
                      {e === latest ? (
                        <>
                          {" "}
                          <span className="badge badge--accent">Newest</span>
                        </>
                      ) : null}
                    </h3>
                    <span className="criterion__band" aria-label={`Task band ${formatBand(e.taskBand)}`}>
                      {formatBand(e.taskBand)}
                    </span>
                  </div>
                  <p className="muted">
                    {DATE_TIME_FORMAT.format(e.createdAt)} · {kindOf(e, numberOf)}
                  </p>
                  <dl className="evaluation-item__bands">
                    {CRITERIA.map((c) => (
                      <div key={c}>
                        <dt>
                          <abbr title={labels[c]}>{short[c]}</abbr>
                        </dt>
                        <dd>{formatBand(e.criteria[c].band)}</dd>
                      </div>
                    ))}
                  </dl>
                  <dl className="settings-facts">
                    <div className="settings-facts__row">
                      <dt>Rubric version</dt>
                      <dd>{e.rubricVersion}</dd>
                    </div>
                    <div className="settings-facts__row">
                      <dt>Text model</dt>
                      <dd>
                        {e.textModel}
                        {e.coaching.status === "ready" && e.coaching.model !== e.textModel ? (
                          <> (feedback by {e.coaching.model})</>
                        ) : null}
                      </dd>
                    </div>
                    <div className="settings-facts__row">
                      <dt>Target band</dt>
                      <dd>{targetOf(e)}</dd>
                    </div>
                  </dl>
                  {e.coaching.status === "ready" ? (
                    <details className="disclosure">
                      <summary>Show the top fixes and the model answer</summary>
                      <ol className="bullets bullets--ranked">
                        {e.coaching.topFixes.map((fix, i) => (
                          <li key={i}>{fix}</li>
                        ))}
                      </ol>
                      <div className="essay">
                        {paragraphs(e.coaching.modelAnswer).map((p, i) => (
                          <p key={i}>{p}</p>
                        ))}
                      </div>
                    </details>
                  ) : null}
                  {latest && e.id !== latest.id && evaluations.length > 2 ? (
                    <p>
                      <Link href={`/history/${attempt.id}?a=${e.id}&b=${latest.id}#compare-title`}>
                        Compare evaluation {n} with the newest
                      </Link>
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <p className="estimate-note">All bands are AI estimates, not official IELTS bands.</p>
        </section>
      ) : null}

      {latest && latest.coaching.status !== "ready" ? (
        <MarkingRunner attemptId={attempt.id} step="coach" task={task} />
      ) : null}

      {compared && compared[0] && compared[1] ? (
        <Comparison a={compared[0]} b={compared[1]} numberOf={numberOf} task={task} evaluations={evaluations} />
      ) : evaluations.length === 1 ? (
        <p className="muted">Mark this answer again to get a second evaluation to compare with the first.</p>
      ) : null}

      {attempt.status === "marked" && latest ? (
        <Reanalysis
          attemptId={attempt.id}
          currentTarget={latest.coaching.status === "ready" ? latest.coaching.targetBand : null}
          canRemark
          marksLeft={marksLeft}
        />
      ) : null}

      <div className="button-row">
        {attempt.finalText !== null ? (
          <RewriteButton attemptId={attempt.id} label="Start a new attempt from this answer" />
        ) : null}
        {evaluations.length > 0 ? (
          <Link href={`/results/${attempt.id}`} className="button button--quiet">
            Full feedback for the newest evaluation
          </Link>
        ) : null}
        <DeleteAttempt attemptId={attempt.id} evaluationCount={evaluations.length} inFullTest={test !== null} />
      </div>
    </main>
  );
}
