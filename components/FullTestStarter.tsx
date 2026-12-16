"use client";

/**
 * Starts a full test (Phase 4): makes a Task 1 visual and a Task 2 question
 * of random types (two "new prompts"), then creates the test, which starts
 * the 60-minute clock, and opens it. As in the exam, the questions are first
 * seen once the clock is running.
 *
 * A prompt that was made is kept if the other fails, so "Try again" only
 * makes what is still missing.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import ErrorReference from "./ErrorReference";
import type { PromptAllowance } from "@/lib/prompt-allowance";
import { referenceFrom } from "@/lib/error-reference";

type Failure = { message: string; reference: string | null };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

async function post(url: string, payload: object): Promise<{ ok: true; body: unknown } | { ok: false; failure: Failure }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, body };
    return {
      ok: false,
      failure: {
        message: messageFrom(body, "Something went wrong. Try again."),
        reference: referenceFrom(body, response.headers.get("x-request-id")),
      },
    };
  } catch {
    return { ok: false, failure: { message: "Could not reach the server. Check your connection and try again.", reference: null } };
  }
}

export default function FullTestStarter({ prompts }: { prompts: PromptAllowance }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [made, setMade] = useState<{ task1: string | null; task2: string | null }>({ task1: null, task2: null });

  const left = prompts && prompts !== "admin" ? Math.max(0, prompts.cap - prompts.used) : null;
  const needed = (made.task1 ? 0 : 1) + (made.task2 ? 0 : 1);

  async function start() {
    setFailure(null);
    setBusy("Making the Task 1 visual and the Task 2 question… This takes about 10 to 30 seconds.");
    const [one, two] = await Promise.all([
      made.task1 ? null : post("/api/prompts", { subtype: "random" }),
      made.task2 ? null : post("/api/prompts/task2", { subtype: "random" }),
    ]);
    const task1 = made.task1 ?? (one?.ok ? (one.body as { promptId: string }).promptId : null);
    const task2 = made.task2 ?? (two?.ok ? (two.body as { promptId: string }).promptId : null);
    setMade({ task1, task2 });
    // Each generation spends the allowance, even when it fails: show the server's count.
    router.refresh();

    const failed = (one && !one.ok ? one.failure : null) ?? (two && !two.ok ? two.failure : null);
    if (!task1 || !task2 || failed) {
      setFailure(failed ?? { message: "Could not make the questions. Try again.", reference: null });
      setBusy(null);
      return;
    }

    setBusy("Starting the clock…");
    const created = await post("/api/tests", { task1PromptId: task1, task2PromptId: task2 });
    if (!created.ok) {
      setFailure(created.failure);
      setBusy(null);
      return;
    }
    router.push(`/test/${(created.body as { testId: string }).testId}`);
  }

  return (
    <div className="t1-gen">
      <section className="card" aria-labelledby="rules-title">
        <h2 id="rules-title">How the full test works</h2>
        <ul className="bullets">
          <li>Task 1 and Task 2 under one 60-minute clock, as in the exam. Spend about 20 minutes on Task 1 and 40 on Task 2.</li>
          <li>Switch between the tasks at any time. Both answers save as you write.</li>
          <li>Spellcheck and hints are off. Both tasks are handed in when you submit or when the clock reaches zero.</li>
          <li>
            You get a band for each task and an overall Writing band, (Task 1 + 2 × Task 2) ÷ 3, because Task 2 counts
            twice as much. All bands are AI estimates, not official IELTS bands.
          </li>
          <li>It uses two new prompts now (a visual and a question) and two essay markings when you finish.</li>
        </ul>
        {prompts === "admin" ? (
          <p className="muted">No daily limits (admin).</p>
        ) : prompts ? (
          <p className="muted">
            {left} of {prompts.cap} new prompts left today. The limit resets at midnight UTC.
          </p>
        ) : null}
        <div className="button-row">
          <button type="button" className="button" disabled={busy !== null || (left !== null && left < needed)} onClick={() => void start()}>
            {busy ? "Preparing…" : failure ? "Try again" : "Start the full test"}
          </button>
          {busy ? (
            <span className="muted" role="status">
              {busy}
            </span>
          ) : null}
        </div>
        {left !== null && left < needed ? (
          <p className="muted">Not enough new prompts left today for a full test.</p>
        ) : null}
      </section>

      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}
    </div>
  );
}
