"use client";

/**
 * The writing screen's editor: countdown, live word count, autosave to the
 * database every few seconds (never to browser storage), and submit.
 *
 * Practice: the clock counts down, then counts the time over, and the learner
 * submits when ready. Exam: spellcheck off, and the answer is submitted when
 * the clock reaches zero.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ErrorReference from "./ErrorReference";
import { referenceFrom } from "@/lib/error-reference";
import { countWords } from "@/lib/marking/bands";

const AUTOSAVE_MS = 5_000;

function clock(seconds: number): string {
  const s = Math.abs(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Failure = { message: string; reference: string | null };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

export default function Task1Editor({
  attemptId,
  mode,
  initialText,
  initialSeconds,
  timeLimitSec,
  minWords,
}: {
  attemptId: string;
  mode: "practice" | "exam";
  initialText: string;
  initialSeconds: number;
  timeLimitSec: number;
  minWords: number;
}) {
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [elapsed, setElapsed] = useState(initialSeconds);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  // Refs let the timers read the latest values without restarting.
  const textRef = useRef(text);
  const elapsedRef = useRef(elapsed);
  const savedTextRef = useRef(initialText);
  const submittedRef = useRef(false);
  useEffect(() => {
    textRef.current = text;
    elapsedRef.current = elapsed;
  }, [text, elapsed]);

  const words = countWords(text);
  const remaining = timeLimitSec - elapsed;

  const save = useCallback(async () => {
    if (submittedRef.current) return;
    const draft = textRef.current;
    if (draft === savedTextRef.current) return;
    setSaveState("saving");
    try {
      const response = await fetch(`/api/attempts/${attemptId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftText: draft, timeUsedSec: elapsedRef.current }),
      });
      if (response.ok) {
        savedTextRef.current = draft;
        setSaveState(textRef.current === draft ? "saved" : "unsaved");
      } else {
        setSaveState("error");
      }
    } catch {
      setSaveState("error");
    }
  }, [attemptId]);

  const submit = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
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
      setSubmitting(false);
      setFailure({ message: "Could not reach the server. Your draft is saved; try again.", reference: null });
    }
  }, [attemptId, router]);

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
  }, [mode, remaining, submit]);

  // Autosave.
  useEffect(() => {
    const timer = window.setInterval(() => void save(), AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [save]);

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
          {saveState === "saving"
            ? "Saving…"
            : saveState === "error"
              ? "Not saved, retrying"
              : saveState === "unsaved"
                ? "Unsaved changes"
                : "Saved"}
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
          onChange={(event) => {
            setText(event.target.value);
            setSaveState("unsaved");
          }}
          onBlur={() => void save()}
          spellCheck={mode !== "exam"}
          autoCorrect={mode === "exam" ? "off" : undefined}
          autoCapitalize="sentences"
          readOnly={submitting || examOver}
          placeholder="Start with a sentence that says what the visual shows, then give an overview of the main features."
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
