/**
 * The vocabulary notebook (plan: /vocab). Coaching saves its vocabulary
 * upgrades here, and phrases can be added by hand.
 *
 * Search is a GET form, so it runs in SQL and each search is a URL (the
 * speaking app's pattern). The list is a client component only because add,
 * edit and delete are per row. No Gemini call anywhere, so nothing here
 * spends an allowance.
 */
import type { Metadata } from "next";
import Link from "next/link";
import Icon from "@/components/Icon";
import VocabList, { AddVocab, type VocabItem } from "@/components/VocabList";
import { requirePageUser } from "@/lib/auth/session";
import { dbCall } from "@/lib/db-guard";
import { countVocab, listVocab, VOCAB_LIMIT } from "@/lib/db/vocab";
import { DAY_FORMAT } from "@/lib/time";

export const metadata: Metadata = { title: "Vocabulary | IELTS Writing Coach" };

export default async function VocabPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const user = await requirePageUser();
  const raw = (await searchParams).q;
  const query = (typeof raw === "string" ? raw : "").trim().slice(0, 100);
  const [entries, total] = await Promise.all([
    dbCall("vocab.list", () => listVocab(user.id, { query })),
    dbCall("vocab.count", () => countVocab(user.id)),
  ]);
  const items: VocabItem[] = entries.map((e) => ({
    id: e.id,
    phrase: e.phrase,
    meaning: e.meaning,
    example: e.example,
    sourceAttemptId: e.sourceAttemptId,
    sourceTopic: e.sourceTopic,
    added: DAY_FORMAT.format(e.createdAt),
  }));

  return (
    <main className="shell shell--data">
      <header className="shell__header">
        <h1>Vocabulary</h1>
        <p className="muted">
          Phrases from your feedback, saved when an answer is coached, and any you add yourself. {total}{" "}
          {total === 1 ? "phrase" : "phrases"} in all.
        </p>
      </header>

      <form className="card filter-panel" method="get" action="/vocab" role="search" aria-labelledby="find-title">
        <div className="filter-panel__head">
          <h2 id="find-title" className="filter-panel__title">
            <Icon name="search" />
            Find a phrase
          </h2>
          <p className="filter-panel__count" aria-live="polite">
            {query ? `${entries.length} ${entries.length === 1 ? "match" : "matches"}` : ""}
          </p>
        </div>
        <div className="filter-panel__grid">
          <div className="filter-panel__group filter-panel__group--full">
            <label className="field__label" htmlFor="vocab-search">
              Search
            </label>
            <span className="search-field">
              <Icon name="search" />
              <input
                id="vocab-search"
                name="q"
                type="search"
                className="input"
                defaultValue={query}
                placeholder="Phrase or meaning"
                enterKeyHint="search"
                maxLength={100}
              />
            </span>
          </div>
        </div>
        <div className="filter-panel__actions">
          <button type="submit" className="button">
            Search
          </button>
          {query ? (
            <Link className="button button--ghost" href="/vocab">
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <section className="card" aria-labelledby="add-title">
        <h2 id="add-title">Add a phrase</h2>
        <p className="muted">For something you read elsewhere. A phrase already in the notebook is not added twice.</p>
        <AddVocab />
      </section>

      <section className="card" aria-labelledby="list-title">
        <h2 id="list-title">{query ? `Phrases matching “${query}”` : "All phrases, newest first"}</h2>
        {items.length === 0 ? (
          <div className="empty">
            <span className="empty__icon">
              <Icon name="book" />
            </span>
            <p className="empty__title">{query ? "Nothing matches that search" : "Your notebook is empty"}</p>
            <p>
              {query
                ? "Try a shorter word."
                : "Vocabulary upgrades from each answer's feedback are saved here when the feedback is written."}
            </p>
          </div>
        ) : (
          <>
            <VocabList items={items} />
            {items.length === VOCAB_LIMIT ? (
              <p className="muted">Showing the newest {VOCAB_LIMIT}. Search to find older ones.</p>
            ) : null}
          </>
        )}
      </section>
    </main>
  );
}
