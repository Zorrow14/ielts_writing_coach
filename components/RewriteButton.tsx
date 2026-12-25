"use client";

/**
 * "Rewrite this answer" (plan: rewrite and compare). Starts a practice
 * attempt on the same prompt with this answer as the draft, then opens it.
 * Writing it spends nothing; marking the rewrite spends a marking as usual.
 * The answer it starts from is only read, never changed.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";

type Failure = { message: string; reference: string | null };

export default function RewriteButton({
  attemptId,
  label = "Rewrite this answer",
}: {
  attemptId: string;
  /** Phase 8 calls it "Start a new attempt from this answer" on the attempt page. */
  label?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function start() {
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch("/api/attempts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rewriteOf: attemptId }),
      });
      const body: unknown = await response.json().catch(() => null);
      const id = typeof body === "object" && body !== null ? (body as { attemptId?: unknown }).attemptId : undefined;
      if (response.ok && typeof id === "string") {
        router.push(`/write/${id}`);
        return;
      }
      const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
      setFailure({
        message: typeof error === "string" && error ? error : "Could not start the rewrite. Try again.",
        reference: referenceFrom(body, response.headers.get("x-request-id")),
      });
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    }
    setBusy(false);
  }

  return (
    <>
      <button type="button" className="button" onClick={() => void start()} disabled={busy}>
        {busy ? "Starting…" : label}
      </button>
      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}
    </>
  );
}
