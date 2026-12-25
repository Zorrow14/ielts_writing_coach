"use client";

/**
 * Re-mark and re-coach (Phase 8), on the results page and the attempt page.
 *
 *   - Re-mark: POST /api/attempts/[id]/remark runs passes 0 to 2 again on the
 *     saved answer and adds a new evaluation; the refreshed page then runs
 *     pass 3 for it (MarkingRunner, step "coach").
 *   - Re-coach: POST /api/attempts/[id]/retarget runs only pass 3 at another
 *     target band and adds a new evaluation with the same scores.
 *
 * Both spend one marking from today's allowance, and the count left is shown
 * before either button is pressed. Nothing is kept in the browser: the page is
 * server-rendered again after each run.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";
import { TARGET_BANDS, formatBand } from "@/lib/marking/bands";

type Failure = { message: string; reference: string | null; busyElsewhere: boolean };

/** Markings left today, or null for an admin (no daily limit). */
export type MarksLeft = { left: number; cap: number } | null;

export default function Reanalysis({
  attemptId,
  currentTarget,
  canRemark,
  marksLeft,
}: {
  attemptId: string;
  /** The newest coaching's target band; null while that coaching is not ready. */
  currentTarget: string | null;
  canRemark: boolean;
  marksLeft: MarksLeft;
}) {
  const router = useRouter();
  const others = TARGET_BANDS.filter((band) => currentTarget === null || Number(band) !== Number(currentTarget));
  const [choice, setChoice] = useState<string>(others[0] ?? "");
  const [running, setRunning] = useState<"remark" | "recoach" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const outOfMarks = marksLeft !== null && marksLeft.left <= 0;
  const disabled = running !== null || outOfMarks;

  async function run(kind: "remark" | "recoach") {
    setRunning(kind);
    setFailure(null);
    try {
      const response = await fetch(`/api/attempts/${attemptId}/${kind === "remark" ? "remark" : "retarget"}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: kind === "remark" ? "{}" : JSON.stringify({ targetBand: choice }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        setRunning(null);
        router.refresh();
        return;
      }
      const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
      setFailure({
        message:
          typeof record.error === "string" && record.error
            ? record.error
            : kind === "remark"
              ? "Could not mark the answer again. Try again."
              : "Could not write the feedback. Try again.",
        reference: referenceFrom(body, response.headers.get("x-request-id")),
        busyElsewhere: response.status === 409 && record.inProgress === true,
      });
    } catch {
      setFailure({
        message: "Could not reach the server. Check your connection and try again.",
        reference: null,
        busyElsewhere: false,
      });
    }
    setRunning(null);
  }

  return (
    <section className="card" aria-labelledby="reanalysis-title">
      <h2 id="reanalysis-title">Analyse this answer again</h2>
      <p className="reanalysis__allowance" role="status">
        {marksLeft === null ? (
          <>No daily limit (admin).</>
        ) : outOfMarks ? (
          <>No markings left today. Limits reset at midnight UTC.</>
        ) : (
          <>
            <strong>
              {marksLeft.left} of {marksLeft.cap}
            </strong>{" "}
            markings left today. Each action below uses one.
          </>
        )}
      </p>

      <div className="reanalysis">
        <div className="panel">
          <h3>Mark it again</h3>
          <p className="muted">
            Runs the whole marking again on the answer you handed in and adds a new evaluation. The earlier ones stay.
            AI scores can vary between runs, so compare them below.
          </p>
          <div className="button-row">
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void run("remark")}
              disabled={disabled || !canRemark}
            >
              {running === "remark" ? "Marking again…" : "Mark again"}
            </button>
          </div>
        </div>

        <div className="panel">
          <h3>Coach it for another band</h3>
          {currentTarget === null ? (
            <p className="muted">Available once the feedback for the newest marking is ready.</p>
          ) : (
            <>
              <p className="muted">
                Keeps every criterion band and writes new fixes, corrections and a model answer for the band you
                choose. It is quicker than marking again: only the coaching runs.
              </p>
              <fieldset className="segmented" disabled={disabled}>
                <legend className="field__label">Target band</legend>
                <div className="segmented__track">
                  {others.map((band) => (
                    <label key={band} className="segmented__option" htmlFor={`recoach-${band}`}>
                      <input
                        id={`recoach-${band}`}
                        type="radio"
                        name="recoach"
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
                <button
                  type="button"
                  className="button button--quiet"
                  onClick={() => void run("recoach")}
                  disabled={disabled}
                >
                  {running === "recoach" ? "Writing the feedback…" : `Coach for band ${formatBand(Number(choice))}`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {running !== null ? (
        <p className="runner notice" role="status">
          <span className="runner__dot" aria-hidden="true" />
          <span>
            {running === "remark"
              ? "Marking your answer again. This takes about 20 to 40 seconds; the feedback follows."
              : `Writing feedback for band ${formatBand(Number(choice))}. This takes about 20 to 40 seconds.`}
          </span>
        </p>
      ) : null}
      {failure ? (
        <div className={failure.busyElsewhere ? "notice" : "alert"} role={failure.busyElsewhere ? "status" : "alert"}>
          <span>{failure.message}</span>
          {failure.busyElsewhere ? null : <ErrorReference reference={failure.reference} />}
        </div>
      ) : null}
    </section>
  );
}
