"use client";

/**
 * "Coach this answer for another band" (Phase 5). Runs pass 3 again at the
 * chosen target band through /api/attempts/[id]/retarget, then refreshes the
 * server-rendered results page. The scores above it do not change: marking
 * never saw the target, and this request does not mark.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";
import { TARGET_BANDS, formatBand } from "@/lib/marking/bands";

type Failure = { message: string; reference: string | null };

const WAIT_MS = 5_000;

export default function RetargetCoaching({ attemptId, current }: { attemptId: string; current: string }) {
  const router = useRouter();
  const others = TARGET_BANDS.filter((band) => Number(band) !== Number(current));
  const [choice, setChoice] = useState<string>(others[0] ?? "");
  const [state, setState] = useState<"idle" | "running" | "waiting">("idle");
  const [failure, setFailure] = useState<Failure | null>(null);

  async function run() {
    setState("running");
    setFailure(null);
    for (;;) {
      try {
        const response = await fetch(`/api/attempts/${attemptId}/retarget`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ targetBand: choice }),
        });
        const body: unknown = await response.json().catch(() => null);
        if (response.ok) {
          setState("idle");
          router.refresh();
          return;
        }
        const inProgress =
          typeof body === "object" && body !== null && (body as { inProgress?: unknown }).inProgress === true;
        if (response.status === 409 && inProgress) {
          setState("waiting");
          await new Promise((resolve) => window.setTimeout(resolve, WAIT_MS));
          continue;
        }
        const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
        setFailure({
          message: typeof error === "string" && error ? error : "Could not write the feedback. Try again.",
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
      } catch {
        setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
      }
      setState("idle");
      return;
    }
  }

  return (
    <section className="card" aria-labelledby="retarget-title">
      <h2 id="retarget-title">Coach this answer for another band</h2>
      <p className="muted">
        This feedback aims at band {formatBand(Number(current))}. Choose another target to rewrite the fixes, the
        paragraph rewrite and the model answer. Your scores stay the same: marking never sees the target. It uses one
        marking from today&apos;s allowance.
      </p>
      <fieldset className="segmented" disabled={state !== "idle"}>
        <legend className="field__label">Target band</legend>
        <div className="segmented__track">
          {others.map((band) => (
            <label key={band} className="segmented__option" htmlFor={`retarget-${band}`}>
              <input
                id={`retarget-${band}`}
                type="radio"
                name="retarget"
                value={band}
                checked={choice === band}
                onChange={() => setChoice(band)}
              />
              <span>{formatBand(Number(band))}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="button-row">
        <button type="button" className="button button--quiet" onClick={() => void run()} disabled={state !== "idle"}>
          {state === "idle" ? `Coach for band ${formatBand(Number(choice))}` : "Writing the feedback…"}
        </button>
      </div>
      {state !== "idle" ? (
        <p className="runner notice" role="status">
          <span className="runner__dot" aria-hidden="true" />
          <span>
            {state === "waiting"
              ? "Feedback is already being written in another request. This page will update."
              : `Writing feedback for band ${formatBand(Number(choice))}. This takes about 20 to 40 seconds.`}
          </span>
        </p>
      ) : null}
      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}
    </section>
  );
}
