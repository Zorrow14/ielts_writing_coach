/**
 * The mistake log (plan: /mistakes, "repeated mistakes by category").
 *
 * Every correction from coaching lands in `mistakes`. Here they are counted
 * per category, then grouped by the same original and correction, so an
 * error made in four answers reads as one entry made four times (the
 * speaking app's pattern). Grouping and counting happen in SQL
 * (lib/db/progress.ts).
 *
 * The category filter is a plain link per category, so it works without
 * JavaScript and each view is a URL.
 */
import type { Metadata } from "next";
import Link from "next/link";
import Icon from "@/components/Icon";
import { requirePageUser } from "@/lib/auth/session";
import { dbCall } from "@/lib/db-guard";
import { mistakeCategoryCounts, repeatedMistakes, MISTAKE_LIMIT } from "@/lib/db/progress";
import { MISTAKE_CATEGORIES, type MistakeCategory } from "@/lib/marking/shapes";
import { DAY_FORMAT } from "@/lib/time";

export const metadata: Metadata = { title: "Mistakes | IELTS Writing Coach" };

function categoryName(category: string): string {
  const words = category.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function parseCategory(value: string | string[] | undefined): MistakeCategory | undefined {
  const v = typeof value === "string" ? value : undefined;
  return MISTAKE_CATEGORIES.find((c) => c === v);
}

export default async function MistakesPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const user = await requirePageUser();
  const category = parseCategory((await searchParams).category);
  const [counts, groups] = await Promise.all([
    dbCall("mistakes.counts", () => mistakeCategoryCounts(user.id)),
    dbCall("mistakes.groups", () => repeatedMistakes(user.id, { category })),
  ]);
  const total = counts.reduce((sum, c) => sum + c.mistakes, 0);

  return (
    <main className="shell shell--data">
      <header className="shell__header">
        <h1>Mistakes</h1>
        <p className="muted">
          Every correction from your feedback, grouped so the ones you repeat stand out. Coaching an answer again at
          another target band replaces that answer&apos;s corrections here, so nothing is counted twice.
        </p>
      </header>

      {total === 0 ? (
        <section className="card">
          <div className="empty">
            <span className="empty__icon">
              <Icon name="target" />
            </span>
            <p className="empty__title">No mistakes logged yet</p>
            <p>
              The corrections from each marked answer&apos;s feedback appear here. <Link href="/new/task1">Start a Task 1</Link>{" "}
              or <Link href="/new/task2">a Task 2</Link>.
            </p>
          </div>
        </section>
      ) : (
        <>
          <section className="card" aria-labelledby="categories-title">
            <h2 id="categories-title">By category</h2>
            <p className="muted">
              {total} corrections in all. Choose a category to see only its mistakes.
            </p>
            <ul className="filter-chips" aria-label="Mistake categories">
              <li>
                <Link className={category ? "chip" : "chip chip--active"} href="/mistakes" aria-current={category ? undefined : "page"}>
                  All ({total})
                </Link>
              </li>
              {counts.map((c) => (
                <li key={c.category}>
                  <Link
                    className={category === c.category ? "chip chip--active" : "chip"}
                    href={`/mistakes?category=${c.category}`}
                    aria-current={category === c.category ? "page" : undefined}
                  >
                    {categoryName(c.category)} ({c.mistakes})
                  </Link>
                </li>
              ))}
            </ul>
            <div className="table-scroll" role="region" tabIndex={0} aria-label="Mistakes per category">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Corrections</th>
                    <th scope="col">Answers with one</th>
                  </tr>
                </thead>
                <tbody>
                  {counts.map((c) => (
                    <tr key={c.category}>
                      <th scope="row">{categoryName(c.category)}</th>
                      <td className="data-table__num">{c.mistakes}</td>
                      <td className="data-table__num">{c.answers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card" aria-labelledby="repeated-title">
            <h2 id="repeated-title">{category ? `${categoryName(category)} mistakes` : "Most repeated first"}</h2>
            {groups.length === 0 ? (
              <p className="muted">No mistakes in this category.</p>
            ) : (
              <>
                <ol className="mistakes corrections">
                  {groups.map((g) => (
                    <li key={`${g.category}:${g.original}:${g.correction}`}>
                      <span className="tag">{categoryName(g.category)}</span>
                      <p>
                        <s>{g.original}</s> → <strong>{g.correction}</strong>
                      </p>
                      {g.explanation ? <p className="muted">{g.explanation}</p> : null}
                      <p className="history__meta">
                        {g.times === 1 ? "Once" : `${g.times} times`}
                        {g.answers > 1 ? ` in ${g.answers} answers` : ""} · last on {DAY_FORMAT.format(g.lastSeen)} ·{" "}
                        <Link href={`/results/${g.attemptId}`}>see the answer</Link>
                      </p>
                    </li>
                  ))}
                </ol>
                {groups.length === MISTAKE_LIMIT ? (
                  <p className="muted">Showing the {MISTAKE_LIMIT} most repeated. Choose a category to see more of one kind.</p>
                ) : null}
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
