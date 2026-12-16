"use client";

/**
 * The writing screen's editor for one task (Task 1 or Task 2): countdown,
 * live word count, autosave to the database every few seconds (never to
 * browser storage; see useDraft), and submit.
 *
 * Practice: the clock counts down, then counts the time over, and the learner
 * submits when ready. Exam: spellcheck off, and the answer is submitted when
 * the clock reaches zero.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ErrorReference from "./ErrorReference";
import { saveLabel, useDraft } from "./useDraft";
import { referenceFrom } from "@/lib/error-reference";
import { countWords } from "@/lib/marking/bands";

export function clock(seconds: number): string {
  const s = Math.abs(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Failure = { message: string; reference: string | null };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

export default function WritingEditor({
  attemptId,
  mode,
  initialText,
  initialSeconds,
  timeLimitSec,
  minWords,
  placeholder,
}: {
  attemptId: string;
  mode: "practice" | "exam";
  initialText: string;
  initialSeconds: number;
  timeLimitSec: number;
  minWords: number;
  placeholder: string;
}) {
  const router = useRouter();
  const [elapsed, setElapsed] = useState(initialSeconds);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  // Refs let the timers read the latest values without restarting.
  const elapsedRef = useRef(initialSeconds);
  const submittedRef = useRef(false);
  useEffect(() => {
    elapsedRef.current = elapsed;
  }, [elapsed]);

  const draft = useDraft(attemptId, initialText, elapsedRef);
  const { text, setText, saveState, save, textRef, lock } = draft;

  const words = countWords(text);
  const remaining = timeLimitSec - elapsed;

  const submit = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    lock(true);
    setSubmitting(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/attempts/${attemptId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ finalText: textRef.current, timeUsedSec: elapsedRef.current }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        submittedRef.current = false;
        lock(false);
        setSubmitting(false);
        setFailure({
          message: messageFrom(body, "Could not submit. Your draft is saved; try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        return;
      }
      router.push(`/results/${attemptId}`);
    } catch {
      submittedRef.current = false;
      lock(false);
      setSubmitting(false);
      setFailure({ message: "Could not reach the server. Your draft is saved; try again.", reference: null });
    }
  }, [attemptId, router, textRef, lock]);

  // The clock.
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Exam mode submits at zero, with whatever is written.
  useEffect(() => {
    if (mode === "exam" && remaining <= 0 && !submittedRef.current && textRef.current.trim() !== "") {
      void submit();
    }
  }, [mode, remaining, submit, textRef]);

  const low = remaining <= 120;
  const examOver = mode === "exam" && remaining <= 0;

  return (
    <div className="write__editor">
      <div className="write__bar" role="group" aria-label="Time and length">
        <span className={low ? "write__clock write__clock--low" : "write__clock"} aria-live="off">
          {remaining >= 0 ? clock(remaining) : `+${clock(remaining)}`}
          <span className="visually-hidden">{remaining >= 0 ? " remaining" : " over time"}</span>
        </span>
        <span className={words < minWords ? "write__count write__count--short" : "write__count"}>
          {words} words
          {words < minWords ? <span className="muted"> (at least {minWords})</span> : null}
        </span>
        <span className="write__status muted" role="status">
          {saveLabel(saveState)}
        </span>
      </div>

      <div className="field write__field">
        <label htmlFor="answer" className="visually-hidden">
          Your answer
        </label>
        <textarea
          id="answer"
          className="input write__textarea"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => void save()}
          spellCheck={mode !== "exam"}
          autoCorrect={mode === "exam" ? "off" : undefined}
          autoCapitalize="sentences"
          readOnly={submitting || examOver}
          placeholder={placeholder}
        />
      </div>

      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}

      <div className="button-row">
        <button
          type="button"
          className="button"
          disabled={submitting || text.trim() === ""}
          onClick={() => void submit()}
        >
          {submitting ? "Submitting…" : "Submit for marking"}
        </button>
        {words < minWords && text.trim() !== "" ? (
          <span className="muted">Under {minWords} words: the marker will note it, as an examiner would.</span>
        ) : null}
      </div>
    </div>
  );
}
