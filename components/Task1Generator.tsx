"use client";

/**
 * New Task 1 (plan: "Pages and user flow", /new/task1): pick a visual type
 * (chart, table, mixed, process or map) and an optional topic, generate, look
 * at the visual, then start writing in practice or exam mode. "Regenerate"
 * replaces a bad visual with a new one of the same type and topic. Every
 * generation spends one "new prompt" from the daily allowance it shares with
 * Task 2 questions, shown here; after each request the page refreshes so the count is the server's.
 */
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import ErrorReference from "./ErrorReference";
import SegmentedField from "./SegmentedField";
import Task1Visual from "./Task1Visual";
import { referenceFrom } from "@/lib/error-reference";
import type { PromptAllowance } from "@/lib/prompt-allowance";
import type { Task1RequestType, VisualSpec } from "@/lib/task1/visual";

const TYPES = [
  { value: "random", label: "Any" },
  { value: "line", label: "Line" },
  { value: "bar", label: "Bar" },
  { value: "pie", label: "Pie" },
  { value: "table", label: "Table" },
  { value: "mixed", label: "Mixed" },
  { value: "process", label: "Process" },
  { value: "map", label: "Map: changes over time" },
  { value: "map-sites", label: "Map: compare locations" },
] as const;

type Generated = { promptId: string; type: Task1RequestType; topic: string; questionText: string; specs: VisualSpec[] };
type Request = { subtype: string; topic: string | undefined };
type Failure = { message: string; reference: string | null };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

/** Today's new-prompt allowance: a count, "admin" (no daily limit), or null when it could not be loaded. */
export type VisualAllowance = PromptAllowance;

export default function Task1Generator({ visuals }: { visuals: VisualAllowance }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"generate" | "practice" | "exam" | null>(null);
  const [generated, setGenerated] = useState<Generated | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [last, setLast] = useState<Request | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void generate({
      subtype: String(form.get("subtype") ?? "random"),
      topic: String(form.get("topic") ?? "").trim() || undefined,
    });
  }

  async function generate(request: Request) {
    setBusy("generate");
    setFailure(null);
    try {
      const response = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFailure({
          message: messageFrom(body, "Could not make a new visual. Try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        return;
      }
      const made = body as Generated;
      setGenerated(made);
      // Regenerate keeps the type that was actually made ("Any" included) and the topic.
      setLast({ subtype: made.type, topic: request.topic });
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    } finally {
      setBusy(null);
      // A request spends the allowance even when generation fails: show the server's count.
      router.refresh();
    }
  }

  const left = visuals && visuals !== "admin" ? Math.max(0, visuals.cap - visuals.used) : null;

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
      <form className="card t1-gen__form" onSubmit={submit}>
        <SegmentedField name="subtype" legend="Visual type" options={TYPES} value="random" wrap />
        <div className="field">
          <label htmlFor="topic" className="field__label">
            Topic (optional)
          </label>
          <input
            id="topic"
            name="topic"
            className="input"
            maxLength={60}
            placeholder="For example: water use, a fishing village"
            autoComplete="off"
          />
          <p className="field__hint">Leave it empty for a surprise. Every visual is newly made up, not from a real exam.</p>
        </div>
        <div className="button-row">
          <button type="submit" className="button" disabled={busy !== null}>
            {busy === "generate" ? "Making a visual…" : generated ? "Make another" : "Make a visual"}
          </button>
          {busy === "generate" ? (
            <span className="muted" role="status">
              This takes about 10 to 30 seconds.
            </span>
          ) : null}
        </div>
        {visuals === "admin" ? (
          <p className="muted">No daily limit on new prompts (admin).</p>
        ) : visuals ? (
          <p className="muted">
            {left} of {visuals.cap} new prompts left today, shared by Task 1 visuals and Task 2 questions. The limit
            resets at midnight UTC.
          </p>
        ) : null}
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
            <button
              type="button"
              className="button button--secondary"
              disabled={busy !== null || last === null || left === 0}
              onClick={() => last && void generate(last)}
            >
              {busy === "generate" ? "Making a visual…" : "Regenerate"}
            </button>
            <span className="muted">Replaces this visual with a new one of the same type and topic.</span>
          </div>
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
