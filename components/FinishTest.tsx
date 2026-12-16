"use client";

/**
 * Hands in a full test whose clock ran out while the page was closed: both
 * tasks are submitted from their saved drafts, then the results page
 * refreshes and marking starts.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";

type Failure = { message: string; reference: string | null };

export default function FinishTest({ testId }: { testId: string }) {
  const router = useRouter();
  const [failure, setFailure] = useState<Failure | null>(null);
  const started = useRef(false);

  const finish = useCallback(async () => {
    setFailure(null);
    try {
      const response = await fetch(`/api/tests/${testId}/submit`, { method: "POST" });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        router.refresh();
        return;
      }
      const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
      setFailure({
        message: typeof error === "string" && error ? error : "Could not hand in the test. Try again.",
        reference: referenceFrom(body, response.headers.get("x-request-id")),
      });
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    }
  }, [testId, router]);

  useEffect(() => {
    // Once per mount, also under React's development double-invoke.
    if (started.current) return;
    started.current = true;
    void finish();
  }, [finish]);

  if (failure) {
    return (
      <div className="runner">
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
        <div className="button-row">
          <button type="button" className="button" onClick={() => void finish()}>
            Hand in the test
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="runner notice" role="status">
      <span className="runner__dot" aria-hidden="true" />
      <span>Time is up. Handing in your saved answers…</span>
    </div>
  );
}
