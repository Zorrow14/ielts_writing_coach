/**
 * Progress (plan: /progress, "band per criterion over time, split by Task 1
 * and Task 2"), plus the Writing band of each full test.
 *
 * Server-rendered from lib/db/progress.ts. Each chart is drawn by
 * ProgressChart and repeated as a table, which is the accessible version and
 * also the list of every marked answer with a link to its result. Every band
 * is labelled an AI estimate.
 */
import type { Metadata } from "next";
import Link from "next/link";
import Icon from "@/components/Icon";
import ProgressChart, { type ProgressRow, type ProgressSeries } from "@/components/ProgressChart";
import { requirePageUser } from "@/lib/auth/session";
import { dbCall } from "@/lib/db-guard";
import { bandSeries, writingSeries, SERIES_LIMIT, type BandPoint, type WritingPoint } from "@/lib/db/progress";
import type { TaskType } from "@/lib/db/writing";
import { CRITERIA, criterionLabels, criterionShort, formatBand, type Criterion } from "@/lib/marking/bands";
import { isTask2Type, TASK2_TYPE_NAME } from "@/lib/task2/spec";
import { DAY_FORMAT, DAY_SHORT_FORMAT } from "@/lib/time";

export const metadata: Metadata = { title: "Progress | IELTS Writing Coach" };

/** How many recent answers the averages cover. */
const RECENT = 5;

const TASK_TITLE: Record<TaskType, string> = { task1: "Task 1", task2: "Task 2" };

function typeName(subtype: string): string {
  if (isTask2Type(subtype)) return TASK2_TYPE_NAME[subtype].replace(/ essay$/, "");
  return subtype.charAt(0).toUpperCase() + subtype.slice(1);
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function TaskProgress({ task, points }: { task: TaskType; points: BandPoint[] }) {
  const labels = criterionLabels(task);
  const short = criterionShort(task);
  const titleId = `${task}-progress-title`;

  if (points.length === 0) {
    return (
      <section className="card" aria-labelledby={titleId}>
        <h2 id={titleId}>{TASK_TITLE[task]}</h2>
        <div className="empty">
          <span className="empty__icon">
            <Icon name="chart" />
          </span>
          <p className="empty__title">No marked {TASK_TITLE[task]} answers yet</p>
          <p>
            Your bands appear here after your first marked answer.{" "}
            <Link href={task === "task2" ? "/new/task2" : "/new/task1"}>Start a {TASK_TITLE[task]}</Link>.
          </p>
        </div>
      </section>
    );
  }

  const recent = points.slice(-RECENT);
  const latest = points[points.length - 1];
  const series: ProgressSeries[] = [
    ...CRITERIA.map((c) => ({ key: c, label: short[c] })),
    { key: "taskBand", label: "Task band", emphasis: true },
  ];
  const rows: ProgressRow[] = points.map((p) => ({
    label: DAY_SHORT_FORMAT.format(p.at),
    ...p.bands,
    taskBand: p.taskBand,
  }));

  return (
    <section className="card progress-task" aria-labelledby={titleId}>
      <h2 id={titleId}>{TASK_TITLE[task]}</h2>
      <dl className="settings-facts">
        <div className="settings-facts__row">
          <dt>Marked answers</dt>
          <dd>
            {points.length}
            {points.length === SERIES_LIMIT ? " (the newest shown)" : ""}
          </dd>
        </div>
        <div className="settings-facts__row">
          <dt>Latest task band</dt>
          <dd>
            <strong>{formatBand(latest.taskBand)}</strong> on {DAY_FORMAT.format(latest.at)}
          </dd>
        </div>
        {CRITERIA.map((c: Criterion) => (
          <div key={c} className="settings-facts__row">
            <dt>
              {labels[c]}, average of the last {recent.length}
            </dt>
            <dd>{mean(recent.map((p) => p.bands[c])).toFixed(1)}</dd>
          </div>
        ))}
      </dl>

      <ProgressChart rows={rows} series={series} />

      <details className="disclosure">
        <summary>Show the numbers and every answer</summary>
        <div className="table-scroll" role="region" tabIndex={0} aria-label={`${TASK_TITLE[task]} bands for each answer`}>
          <table className="data-table compare-table">
            <caption className="visually-hidden">{TASK_TITLE[task]} bands for each marked answer, oldest first</caption>
            <thead>
              <tr>
                <th scope="col">Answer</th>
                {CRITERIA.map((c) => (
                  <th key={c} scope="col">
                    <abbr title={labels[c]}>{short[c]}</abbr>
                  </th>
                ))}
                <th scope="col">Task band</th>
                <th scope="col">Words</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.attemptId}>
                  <th scope="row">
                    <Link href={`/results/${p.attemptId}`}>{DAY_FORMAT.format(p.at)}</Link>
                    <span className="history__meta">
                      {" "}
                      {typeName(p.subtype)}
                      {p.inTest ? " · full test" : p.mode === "exam" ? " · exam" : ""}
                      {p.topic ? ` · ${p.topic}` : ""}
                    </span>
                  </th>
                  {CRITERIA.map((c) => (
                    <td key={c} className="data-table__num">
                      {formatBand(p.bands[c])}
                    </td>
                  ))}
                  <td className="data-table__num">
                    <strong>{formatBand(p.taskBand)}</strong>
                  </td>
                  <td className="data-table__num">{p.wordCount ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function WritingProgress({ points }: { points: WritingPoint[] }) {
  if (points.length === 0) return null;
  const rows: ProgressRow[] = points.map((p) => ({
    label: DAY_SHORT_FORMAT.format(p.at),
    task1: p.task1,
    task2: p.task2,
    writing: p.writing,
  }));
  const series: ProgressSeries[] = [
    { key: "task1", label: "Task 1" },
    { key: "task2", label: "Task 2" },
    { key: "writing", label: "Writing band", emphasis: true },
  ];
  return (
    <section className="card progress-task" aria-labelledby="writing-progress-title">
      <h2 id="writing-progress-title">Full tests</h2>
      <p className="muted">The Writing band of each full test: (Task 1 + 2 × Task 2) / 3, rounded to the nearest half band.</p>
      <ProgressChart rows={rows} series={series} />
      <details className="disclosure">
        <summary>Show the numbers</summary>
        <div className="table-scroll" role="region" tabIndex={0} aria-label="Bands for each full test">
          <table className="data-table compare-table">
            <caption className="visually-hidden">Task bands and the Writing band for each full test, oldest first</caption>
            <thead>
              <tr>
                <th scope="col">Full test</th>
                <th scope="col">Task 1</th>
                <th scope="col">Task 2</th>
                <th scope="col">Writing band</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.testId}>
                  <th scope="row">
                    <Link href={`/test/${p.testId}/results`}>{DAY_FORMAT.format(p.at)}</Link>
                  </th>
                  <td className="data-table__num">{formatBand(p.task1)}</td>
                  <td className="data-table__num">{formatBand(p.task2)}</td>
                  <td className="data-table__num">
                    <strong>{formatBand(p.writing)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

export default async function ProgressPage() {
  const user = await requirePageUser();
  const [task1, task2, writing] = await Promise.all([
    dbCall("progress.task1", () => bandSeries(user.id, "task1")),
    dbCall("progress.task2", () => bandSeries(user.id, "task2")),
    dbCall("progress.writing", () => writingSeries(user.id)),
  ]);

  return (
    <main className="shell shell--data progress">
      <header className="shell__header">
        <h1>Progress</h1>
        <p className="muted">
          Your bands for each criterion over time, from each answer&apos;s latest marking. All bands are AI estimates,
          not official IELTS bands; a change of half a band is within their noise.
        </p>
      </header>
      <TaskProgress task="task1" points={task1} />
      <TaskProgress task="task2" points={task2} />
      <WritingProgress points={writing} />
    </main>
  );
}
