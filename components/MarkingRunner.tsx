"use client";

/**
 * Runs one step of marking from the results page and refreshes the page when
 * it is done: "mark" (scores, about 20 to 40 seconds) or "coach" (feedback and
 * the model answer). The page itself is server-rendered from the database, so
 * a reload at any point shows whatever is already stored.
 *
 * Another tab may hold the step (409 "in progress"): then it just waits and
 * refreshes.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";

const WAIT_MS = 5_000;

/** What marking checks first, by task: claims against the visual, or the parts of the question. */
const MARK_RUNNING = {
  task1: "Marking your answer: checking every claim against the visual, then scoring the four criteria. This takes about 20 to 40 seconds.",
  task2: "Marking your essay: checking your position and every part of the question, then scoring the four criteria. This takes about 20 to 40 seconds.",
} as const;

const COPY = {
  mark: {
    retry: "Try marking again",
    fallback: "Could not mark your answer. Try again.",
  },
  coach: {
    running: "Writing your feedback: fixes, corrections and a model answer at your target band.",
    retry: "Try the feedback again",
    fallback: "Could not write your feedback. Try again.",
  },
} as const;

type Failure = { message: string; reference: string | null };

export default function MarkingRunner({
  attemptId,
  step,
  task = "task1",
  auto = true,
}: {
  attemptId: string;
  step: "mark" | "coach";
  task?: "task1" | "task2";
  /** False after a failed marking: a retry spends another marking, so it waits for a click. */
  auto?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "running" | "waiting" | "failed">(auto ? "running" : "idle");
  const [failure, setFailure] = useState<Failure | null>(null);
  const started = useRef(false);
  const mounted = useRef(true);

  const run = useCallback(async () => {
    setState("running");
    setFailure(null);
    // While another request holds the step (409 in progress), ask again every
    // few seconds: it answers "done" once that request finishes, or lets this
    // one take over once an abandoned claim expires.
    while (mounted.current) {
      try {
        const response = await fetch(`/api/attempts/${attemptId}/${step}`, { method: "POST" });
        const body: unknown = await response.json().catch(() => null);
        if (response.ok) {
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
          message: typeof error === "string" && error ? error : COPY[step].fallback,
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        setState("failed");
        return;
      } catch {
        setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
        setState("failed");
        return;
      }
    }
  }, [attemptId, step, router]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    // Once per mount, also under React's development double-invoke.
    if (!auto || started.current) return;
    started.current = true;
    void run();
  }, [auto, run]);

  if (state === "idle") {
    return (
      <div className="runner">
        <p className="alert alert--soft">Marking did not finish last time. Your answer is saved.</p>
        <div className="button-row">
          <button type="button" className="button" onClick={() => void run()}>
            {COPY[step].retry}
          </button>
        </div>
      </div>
    );
  }

  if (state === "failed" && failure) {
    return (
      <div className="runner">
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
        <div className="button-row">
          <button type="button" className="button" onClick={() => void run()}>
            {COPY[step].retry}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="runner notice" role="status">
      <span className="runner__dot" aria-hidden="true" />
      <span>
        {state === "waiting"
          ? "Still working on it in another request. This page will update."
          : step === "mark"
            ? MARK_RUNNING[task]
            : COPY.coach.running}
      </span>
    </div>
  );
}
