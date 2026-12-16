"use client";

/**
 * New Task 2 (plan: "Pages and user flow", /new/task2): pick an essay type or
 * any, optionally a topic, generate, read the question and its parts
 * checklist, then start writing in practice or exam mode. "Regenerate" makes
 * a new question of the same type and topic. Every generation spends one
 * "new prompt" from the daily allowance Task 1 visuals also use; after each
 * request the page refreshes so the count shown is the server's.
 */
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import ErrorReference from "./ErrorReference";
import SegmentedField from "./SegmentedField";
import Task2Question from "./Task2Question";
import type { VisualAllowance } from "./Task1Generator";
import { referenceFrom } from "@/lib/error-reference";
import { TASK2_TYPE_NAME, type Task2Part, type Task2Type } from "@/lib/task2/spec";

const TYPES = [
  { value: "random", label: "Any" },
  { value: "opinion", label: "Opinion" },
  { value: "discussion", label: "Discussion" },
  { value: "advantages-disadvantages", label: "Pros and cons" },
  { value: "problem-solution", label: "Problem" },
  { value: "two-part", label: "Two-part" },
] as const;

type Generated = { promptId: string; subtype: Task2Type; topic: string; questionText: string; parts: Task2Part[] };
type Request = { subtype: string; topic: string | undefined };
type Failure = { message: string; reference: string | null };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

export default function Task2Generator({ prompts }: { prompts: VisualAllowance }) {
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
      const response = await fetch("/api/prompts/task2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFailure({
          message: messageFrom(body, "Could not make a new question. Try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        return;
      }
      const made = body as Generated;
      setGenerated(made);
      // Regenerate keeps the type that was actually made ("Any" included) and the topic.
      setLast({ subtype: made.subtype, topic: request.topic });
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    } finally {
      setBusy(null);
      // A request spends the allowance even when generation fails: show the server's count.
      router.refresh();
    }
  }

  const left = prompts && prompts !== "admin" ? Math.max(0, prompts.cap - prompts.used) : null;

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
        <SegmentedField name="subtype" legend="Essay type" options={TYPES} value="random" />
        <div className="field">
          <label htmlFor="topic" className="field__label">
            Topic (optional)
          </label>
          <input
            id="topic"
            name="topic"
            className="input"
            maxLength={60}
            placeholder="For example: working from home, public transport"
            autoComplete="off"
          />
          <p className="field__hint">Leave it empty for a surprise. Every question is newly written, not from a real exam.</p>
        </div>
        <div className="button-row">
          <button type="submit" className="button" disabled={busy !== null}>
            {busy === "generate" ? "Writing a question…" : generated ? "Make another" : "Make a question"}
          </button>
          {busy === "generate" ? (
            <span className="muted" role="status">
              This takes about 5 to 15 seconds.
            </span>
          ) : null}
        </div>
        {prompts === "admin" ? (
          <p className="muted">No daily limit on new prompts (admin).</p>
        ) : prompts ? (
          <p className="muted">
            {left} of {prompts.cap} new prompts left today, shared by Task 1 visuals and Task 2 questions. The limit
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
        <section className="card t1-gen__result" aria-labelledby="t2-question-title">
          <h2 id="t2-question-title" className="visually-hidden">
            Your Task 2 question
          </h2>
          <p className="eyebrow">
            {TASK2_TYPE_NAME[generated.subtype]} · {generated.topic}
          </p>
          <Task2Question questionText={generated.questionText} parts={generated.parts} showParts />
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              disabled={busy !== null || last === null || left === 0}
              onClick={() => last && void generate(last)}
            >
              {busy === "generate" ? "Writing a question…" : "Regenerate"}
            </button>
            <span className="muted">Replaces this question with a new one of the same type and topic.</span>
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
            Practice: the clock counts down but you can keep writing, and the checklist stays beside you. Exam mode: 40
            minutes, spellcheck and checklist off, and the essay is submitted when time runs out.
          </p>
        </section>
      ) : null}
    </div>
  );
}
