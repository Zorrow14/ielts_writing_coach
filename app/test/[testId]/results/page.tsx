/**
 * A full test's result (Phase 4): the Task 1 band, the Task 2 band and the
 * overall Writing band, (T1 + 2 x T2) / 3 rounded to the nearest half band,
 * computed in code (lib/full-test.ts) from each task's latest marking.
 *
 * Server-rendered from the database. A task still waiting to be marked gets
 * a MarkingRunner (both may run at once); each task's full feedback is on its
 * own results page. A test whose clock ran out with the page closed is handed
 * in here first (FinishTest).
 *
 * Every score here is labelled an AI estimate.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import FinishTest from "@/components/FinishTest";
import MarkingRunner from "@/components/MarkingRunner";
import { requirePageUser } from "@/lib/auth/session";
import { getFullTest } from "@/lib/db/full-tests";
import { getAttempt, latestEvaluation, type AttemptView, type EvaluationView } from "@/lib/db/writing";
import { formatBand } from "@/lib/marking/bands";
import { fullTestWritingBand } from "@/lib/full-test";
import { isUuid } from "@/lib/route-helpers";

export const metadata: Metadata = { title: "Full test result | IELTS Writing Coach" };

type TaskKey = "task1" | "task2";
const LABEL: Record<TaskKey, string> = { task1: "Task 1", task2: "Task 2" };

function minutes(seconds: number | null): string {
  if (seconds === null) return "not recorded";
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}

function TaskRow({
  task,
  attempt,
  evaluation,
}: {
  task: TaskKey;
  attempt: AttemptView;
  evaluation: EvaluationView | null;
}) {
  return (
    <li className="card test-result__task">
      <div className="criterion__head">
        <h3>{LABEL[task]}</h3>
        {evaluation ? <span className="criterion__band">{formatBand(evaluation.taskBand)}</span> : null}
      </div>
      {attempt.status === "drafting" ? (
        <p className="muted">Not written, so it has no band.</p>
      ) : evaluation ? (
        <>
          <p className="muted">
            {attempt.wordCount ?? 0} words · {minutes(attempt.timeUsedSec)} on this task
          </p>
          <p>
            <Link href={`/results/${attempt.id}`}>Full {LABEL[task]} feedback</Link>
          </p>
        </>
      ) : (
        <MarkingRunner attemptId={attempt.id} step="mark" task={task} auto={attempt.status !== "failed"} />
      )}
    </li>
  );
}

export default async function FullTestResultsPage({ params }: { params: Promise<{ testId: string }> }) {
  const user = await requirePageUser();
  const { testId } = await params;
  if (!isUuid(testId)) notFound();

  const test = await getFullTest(user.id, testId);
  if (!test) notFound();
  if (!test.submittedAt && test.remainingSec > 0) redirect(`/test/${test.id}`);

  const [attempt1, attempt2, eval1, eval2] = await Promise.all([
    getAttempt(user.id, test.task1AttemptId),
    getAttempt(user.id, test.task2AttemptId),
    latestEvaluation(user.id, test.task1AttemptId),
    latestEvaluation(user.id, test.task2AttemptId),
  ]);
  if (!attempt1 || !attempt2) notFound();

  const writing = fullTestWritingBand(eval1?.taskBand ?? null, eval2?.taskBand ?? null);
  const unwritten = [attempt1, attempt2].some((a) => a.status === "drafting");

  return (
    <main className="shell result">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link> · Full test · target {attempt2.targetBand}
        </p>
        <h1>Full test result</h1>
      </header>

      {!test.submittedAt ? (
        <FinishTest testId={test.id} />
      ) : (
        <>
          <section className="card result__hero" aria-labelledby="writing-title">
            <h2 id="writing-title" className="result__label">
              Writing band
            </h2>
            {writing !== null ? (
              <>
                <p className="result__band">{formatBand(writing)}</p>
                <p className="estimate-note">AI estimate, not an official IELTS band</p>
                <p className="muted">
                  (Task 1 {formatBand(eval1!.taskBand)} + 2 × Task 2 {formatBand(eval2!.taskBand)}) ÷ 3 ={" "}
                  {((eval1!.taskBand + 2 * eval2!.taskBand) / 3).toFixed(2)}, rounded to the nearest half band. Task 2
                  counts twice as much as Task 1.
                </p>
              </>
            ) : unwritten ? (
              <p className="muted">No Writing band: it needs a marked answer to both tasks, and one was not written.</p>
            ) : (
              <p className="muted">The Writing band appears once both tasks are marked.</p>
            )}
          </section>

          <section aria-labelledby="tasks-title">
            <h2 id="tasks-title">The two tasks</h2>
            <ul className="criteria-grid" role="list">
              <TaskRow key={attempt1.id} task="task1" attempt={attempt1} evaluation={eval1} />
              <TaskRow key={attempt2.id} task="task2" attempt={attempt2} evaluation={eval2} />
            </ul>
            <p className="estimate-note">All bands are AI estimates, not official IELTS bands.</p>
          </section>
        </>
      )}

      <div className="button-row">
        <Link href="/new/test" className="button">
          New full test
        </Link>
        <Link href="/" className="button button--ghost">
          Dashboard
        </Link>
      </div>
    </main>
  );
}
