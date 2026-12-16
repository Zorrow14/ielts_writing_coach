"use client";

/**
 * New Task 1 (plan: "Pages and user flow", /new/task1): pick a chart type and
 * an optional topic, generate, look at the visual, then start writing in
 * practice or exam mode. Regenerating makes a new prompt (and spends one
 * "new prompt" from the daily allowance).
 */
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import ErrorReference from "./ErrorReference";
import SegmentedField from "./SegmentedField";
import Task1Visual from "./Task1Visual";
import { referenceFrom } from "@/lib/error-reference";
import type { ChartSpec } from "@/lib/task1/spec";

const TYPES = [
  { value: "random", label: "Any" },
  { value: "line", label: "Line" },
  { value: "bar", label: "Bar" },
  { value: "pie", label: "Pie" },
  { value: "table", label: "Table" },
  { value: "mixed", label: "Mixed" },
] as const;

type Generated = { promptId: string; topic: string; questionText: string; specs: ChartSpec[] };
type Failure = { message: string; reference: string | null };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

export default function Task1Generator() {
  const router = useRouter();
  const [busy, setBusy] = useState<"generate" | "practice" | "exam" | null>(null);
  const [generated, setGenerated] = useState<Generated | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy("generate");
    setFailure(null);
    try {
      const response = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subtype: String(form.get("subtype") ?? "random"),
          topic: String(form.get("topic") ?? "").trim() || undefined,
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFailure({
          message: messageFrom(body, "Could not make a new chart. Try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        return;
      }
      setGenerated(body as Generated);
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    } finally {
      setBusy(null);
    }
  }

  async function start(mode: "practice" | "exam") {
    if (!generated) return;
    setBusy(mode);
    setFailure(null);
    try {
      const response = await fetch("/api/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptId: generated.promptId, mode }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFailure({
          message: messageFrom(body, "Could not start writing. Try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        setBusy(null);
        return;
      }
      router.push(`/write/${(body as { attemptId: string }).attemptId}`);
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
      setBusy(null);
    }
  }

  return (
    <div className="t1-gen">
      <form className="card t1-gen__form" onSubmit={generate}>
        <SegmentedField name="subtype" legend="Chart type" options={TYPES} value="random" />
        <div className="field">
          <label htmlFor="topic" className="field__label">
            Topic (optional)
          </label>
          <input
            id="topic"
            name="topic"
            className="input"
            maxLength={60}
            placeholder="For example: water use, cinema visits"
            autoComplete="off"
          />
          <p className="field__hint">Leave it empty for a surprise. Every chart is newly made up, not from a real exam.</p>
        </div>
        <div className="button-row">
          <button type="submit" className="button" disabled={busy !== null}>
            {busy === "generate" ? "Making a chart…" : generated ? "Make another" : "Make a chart"}
          </button>
          {busy === "generate" ? (
            <span className="muted" role="status">
              This takes about 10 to 30 seconds.
            </span>
          ) : null}
        </div>
      </form>

      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}

      {generated ? (
        <section className="card t1-gen__result" aria-labelledby="t1-question-title">
          <h2 id="t1-question-title" className="visually-hidden">
            Your Task 1 question
          </h2>
          <p className="eyebrow">{generated.topic}</p>
          <div className="t1-question">
            {generated.questionText.split(/\n\s*\n/).map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>
          <Task1Visual specs={generated.specs} />
          <div className="button-row">
            <button type="button" className="button" disabled={busy !== null} onClick={() => void start("practice")}>
              {busy === "practice" ? "Starting…" : "Start practice"}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={busy !== null}
              onClick={() => void start("exam")}
            >
              {busy === "exam" ? "Starting…" : "Start exam mode"}
            </button>
          </div>
          <p className="muted">
            Practice: the clock counts down but you can keep writing. Exam mode: 20 minutes, spellcheck off, and the
            answer is submitted when time runs out.
          </p>
        </section>
      ) : null}
    </div>
  );
}
