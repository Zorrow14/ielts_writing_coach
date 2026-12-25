/**
 * History (Phase 8): every attempt the signed-in user has made, newest first,
 * with its task, date, word count, latest task band and number of
 * evaluations. Filters (Task 1, Task 2, full tests) and the page number live in
 * the query string, so the page is plain server-rendered links: no browser
 * storage. Each row opens the attempt page, /history/[attemptId].
 */
import type { Metadata } from "next";
import Link from "next/link";
import { requirePageUser } from "@/lib/auth/session";
import { listHistory } from "@/lib/db/history";
import {
  HISTORY_FILTERS,
  HISTORY_FILTER_LABEL,
  historyHref,
  kindName,
  pageCount,
  parseHistoryQuery,
} from "@/lib/history";
import { formatBand } from "@/lib/marking/bands";
import { DATE_TIME_FORMAT } from "@/lib/time";

export const metadata: Metadata = { title: "History | IELTS Writing Coach" };

const STATUS_LABEL = {
  drafting: "Draft",
  submitted: "Not marked yet",
  marked: "Marked",
  failed: "Marking failed",
} as const;

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser();
  const { filter, page } = parseHistoryQuery(await searchParams);
  const { rows, total } = await listHistory(user.id, { filter, page });
  const pages = pageCount(total);

  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link> · History
        </p>
        <h1>Your attempts</h1>
        <p className="muted">
          Open an attempt to see every evaluation, mark it again, coach it for another band, compare two evaluations,
          start a new attempt from it or delete it.
        </p>
      </header>

      <nav aria-label="Filter attempts">
        <ul className="filter-chips">
          {HISTORY_FILTERS.map((f) => (
            <li key={f}>
              <Link
                className={f === filter ? "chip chip--active" : "chip"}
                href={historyHref(f, 1)}
                aria-current={f === filter ? "page" : undefined}
              >
                {HISTORY_FILTER_LABEL[f]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <section className="card" aria-labelledby="attempts-title">
        <h2 id="attempts-title">
          {HISTORY_FILTER_LABEL[filter]} · {total} {total === 1 ? "attempt" : "attempts"}
        </h2>
        {rows.length === 0 ? (
          <p className="muted">
            {total === 0 ? (
              <>
                Nothing here yet. <Link href="/new/task1">Start a Task 1</Link>, <Link href="/new/task2">a Task 2</Link>{" "}
                or <Link href="/new/test">a full test</Link>.
              </>
            ) : (
              <>
                There is no page {page}. <Link href={historyHref(filter, 1)}>Go to the first page</Link>.
              </>
            )}
          </p>
        ) : (
          <div className="table-scroll" role="region" tabIndex={0} aria-label="Your attempts, newest first">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Attempt</th>
                  <th scope="col">Task</th>
                  <th scope="col">Date</th>
                  <th scope="col">Words</th>
                  <th scope="col">Latest band</th>
                  <th scope="col">Evaluations</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      <Link href={`/history/${r.id}`}>{r.topic ?? kindName(r.taskType, r.subtype)}</Link>
                      <span className="history-table__meta">
                        {kindName(r.taskType, r.subtype)}
                        {r.fullTestId ? (
                          <>
                            {" "}
                            <span className="badge badge--accent">Full test</span>
                          </>
                        ) : null}
                      </span>
                    </th>
                    <td>{r.taskType === "task2" ? "Task 2" : "Task 1"}</td>
                    <td>{DATE_TIME_FORMAT.format(r.submittedAt ?? r.createdAt)}</td>
                    <td className="data-table__num">{r.wordCount ?? "–"}</td>
                    <td>
                      {r.taskBand !== null ? (
                        <strong>{formatBand(r.taskBand)}</strong>
                      ) : (
                        <span className="muted">{STATUS_LABEL[r.status]}</span>
                      )}
                    </td>
                    <td className="data-table__num">{r.evaluationCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="estimate-note">Bands are AI estimates, not official IELTS bands.</p>
      </section>

      {pages > 1 ? (
        <nav className="pager" aria-label="Pages">
          {page > 1 ? (
            <Link className="button button--ghost" href={historyHref(filter, Math.min(page - 1, pages))} rel="prev">
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="muted">
            Page {Math.min(page, pages)} of {pages}
          </span>
          {page < pages ? (
            <Link className="button button--ghost" href={historyHref(filter, page + 1)} rel="next">
              Older
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </main>
  );
}
