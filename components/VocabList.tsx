"use client";

/**
 * The vocabulary notebook: an add form, then the entries with inline edit
 * and delete (pattern from the speaking app's VocabList).
 *
 * Client-side because add, edit and delete are per row, but the list arrives
 * from the server already searched; this component never fetches the whole
 * notebook to filter it. After each change it refreshes the server-rendered
 * page, so the list on screen is always what the database holds.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";

export type VocabItem = {
  id: string;
  phrase: string;
  meaning: string | null;
  example: string | null;
  sourceAttemptId: string | null;
  sourceTopic: string | null;
  /** Already formatted on the server, in the app's time zone. */
  added: string;
};

type Failure = { message: string; reference: string | null };
type Fields = { phrase: string; meaning: string; example: string };

const EMPTY: Fields = { phrase: "", meaning: "", example: "" };

async function send(url: string, method: string, body?: Fields): Promise<Failure | null> {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) return null;
    const json: unknown = await response.json().catch(() => null);
    const error = typeof json === "object" && json !== null ? (json as { error?: unknown }).error : undefined;
    return {
      message: typeof error === "string" && error ? error : "That did not work. Try again.",
      reference: referenceFrom(json, response.headers.get("x-request-id")),
    };
  } catch {
    return { message: "Could not reach the server. Check your connection and try again.", reference: null };
  }
}

function EntryFields({
  idPrefix,
  fields,
  onChange,
}: {
  idPrefix: string;
  fields: Fields;
  onChange: (fields: Fields) => void;
}) {
  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-phrase`}>Phrase</label>
        <input
          id={`${idPrefix}-phrase`}
          className="input"
          value={fields.phrase}
          maxLength={120}
          required
          onChange={(e) => onChange({ ...fields, phrase: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-meaning`}>Meaning (optional)</label>
        <input
          id={`${idPrefix}-meaning`}
          className="input"
          value={fields.meaning}
          maxLength={300}
          onChange={(e) => onChange({ ...fields, meaning: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-example`}>Example sentence (optional)</label>
        <textarea
          id={`${idPrefix}-example`}
          className="input"
          rows={2}
          value={fields.example}
          maxLength={400}
          onChange={(e) => onChange({ ...fields, example: e.target.value })}
        />
      </div>
    </>
  );
}

function FailureNote({ failure }: { failure: Failure | null }) {
  if (!failure) return null;
  return (
    <div className="alert" role="alert">
      <span>{failure.message}</span>
      <ErrorReference reference={failure.reference} />
    </div>
  );
}

export function AddVocab() {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    setSaved(null);
    const result = await send("/api/vocab", "POST", fields);
    setBusy(false);
    if (result) {
      setFailure(result);
      return;
    }
    setSaved(fields.phrase.trim());
    setFields(EMPTY);
    router.refresh();
  }

  return (
    <form className="settings-form" onSubmit={(e) => void submit(e)}>
      <EntryFields idPrefix="add" fields={fields} onChange={setFields} />
      <div className="settings-actions">
        <button type="submit" className="button" disabled={busy}>
          {busy ? "Saving…" : "Add to notebook"}
        </button>
      </div>
      <FailureNote failure={failure} />
      {saved ? (
        <p className="notice notice--success" role="status">
          Added &ldquo;{saved}&rdquo;.
        </p>
      ) : null}
    </form>
  );
}

function Entry({ item }: { item: VocabItem }) {
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [fields, setFields] = useState<Fields>({
    phrase: item.phrase,
    meaning: item.meaning ?? "",
    example: item.example ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    const result = await send(`/api/vocab/${item.id}`, "PATCH", fields);
    setBusy(false);
    if (result) {
      setFailure(result);
      return;
    }
    setMode("view");
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    setFailure(null);
    const result = await send(`/api/vocab/${item.id}`, "DELETE");
    setBusy(false);
    if (result) {
      setFailure(result);
      return;
    }
    router.refresh();
  }

  if (mode === "edit") {
    return (
      <li>
        <form className="settings-form" onSubmit={(e) => void save(e)} aria-label={`Edit ${item.phrase}`}>
          <EntryFields idPrefix={`edit-${item.id}`} fields={fields} onChange={setFields} />
          <div className="settings-actions">
            <button type="submit" className="button" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className="button button--ghost" onClick={() => setMode("view")} disabled={busy}>
              Cancel
            </button>
          </div>
          <FailureNote failure={failure} />
        </form>
      </li>
    );
  }

  return (
    <li>
      <span className="vocab-list__phrase">{item.phrase}</span>
      {item.meaning ? <span className="muted"> {item.meaning}</span> : null}
      {item.example ? <p className="vocab-list__example">{item.example}</p> : null}
      <p className="history__meta">
        Added {item.added}
        {item.sourceAttemptId ? (
          <>
            {" "}
            from <Link href={`/results/${item.sourceAttemptId}`}>{item.sourceTopic ?? "an answer"}</Link>
          </>
        ) : (
          " by hand"
        )}
      </p>
      {mode === "confirm" ? (
        <div className="settings-actions">
          <span>Delete &ldquo;{item.phrase}&rdquo;?</span>
          <button type="button" className="button button--danger button--tiny" onClick={() => void remove()} disabled={busy}>
            {busy ? "Deleting…" : "Delete"}
          </button>
          <button type="button" className="button button--ghost button--tiny" onClick={() => setMode("view")} disabled={busy}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="settings-actions">
          <button type="button" className="button button--quiet button--tiny" onClick={() => setMode("edit")}>
            Edit
          </button>
          <button type="button" className="button button--ghost button--tiny" onClick={() => setMode("confirm")}>
            Delete
          </button>
        </div>
      )}
      <FailureNote failure={failure} />
    </li>
  );
}

export default function VocabList({ items }: { items: VocabItem[] }) {
  return (
    <ul className="vocab-list">
      {items.map((item) => (
        <Entry key={item.id} item={item} />
      ))}
    </ul>
  );
}
