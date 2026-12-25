"use client";

/**
 * "Delete this attempt" (Phase 8). The button opens a native <dialog> with
 * showModal(): focus stays inside it, Escape cancels, and focus returns to the
 * button. Only "Delete" in the dialog sends DELETE /api/attempts/[id] with
 * { confirm: true }; the server deletes only the caller's own attempt.
 */
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";

type Failure = { message: string; reference: string | null };

export default function DeleteAttempt({
  attemptId,
  evaluationCount,
  inFullTest,
}: {
  attemptId: string;
  evaluationCount: number;
  inFullTest: boolean;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function remove() {
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/attempts/${attemptId}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        dialogRef.current?.close();
        router.push("/history");
        router.refresh();
        return;
      }
      const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
      setFailure({
        message: typeof error === "string" && error ? error : "Could not delete this attempt. Try again.",
        reference: referenceFrom(body, response.headers.get("x-request-id")),
      });
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    }
    setBusy(false);
  }

  const marks = evaluationCount === 1 ? "its evaluation" : `its ${evaluationCount} evaluations`;

  return (
    <>
      <button type="button" className="button button--danger" onClick={() => dialogRef.current?.showModal()}>
        Delete this attempt
      </button>
      <dialog
        ref={dialogRef}
        className="dialog"
        aria-labelledby="delete-title"
        aria-describedby="delete-body"
        onClose={() => setFailure(null)}
      >
        <div className="dialog__body">
          <h2 id="delete-title">Delete this attempt?</h2>
          <div id="delete-body">
            <p>
              This deletes the answer{evaluationCount > 0 ? `, ${marks}` : ""} and its entries in your mistake log. It
              cannot be undone.
            </p>
            {inFullTest ? (
              <p>
                It is one task of a full test, so the full test and its Writing band are deleted too. The other task
                stays in your history.
              </p>
            ) : null}
            <p className="muted">Phrases saved to your vocabulary notebook stay.</p>
          </div>
          {failure ? (
            <div className="alert" role="alert">
              <span>{failure.message}</span>
              <ErrorReference reference={failure.reference} />
            </div>
          ) : null}
          <div className="button-row">
            <button type="button" className="button button--danger" onClick={() => void remove()} disabled={busy}>
              {busy ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => dialogRef.current?.close()}
              disabled={busy}
              autoFocus
            >
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
