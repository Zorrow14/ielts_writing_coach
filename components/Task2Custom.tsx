"use client";

/**
 * The learner's own Task 2 question: paste it, confirm what it asks, write.
 *
 *   1. Paste. "Read my question" sends the text once to
 *      /api/prompts/task2/read, which suggests the type, the parts and
 *      whether an own view is required, and saves nothing. "Fill it in
 *      myself" goes straight to the form and uses no AI and no allowance.
 *   2. Confirm. The question is shown exactly as pasted and cannot be edited
 *      here, only replaced. Everything else can be changed, and is checked
 *      against the same rules as the server (lib/task2/custom.ts).
 *   3. "Save and start" sends it to /api/prompts/task2/custom, then starts an
 *      attempt.
 *
 * The text area has no maxLength: a browser would cut a long paste short
 * without a word. Too long is a message instead.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import ErrorReference from "./ErrorReference";
import Icon from "./Icon";
import Task2Question from "./Task2Question";
import { referenceFrom } from "@/lib/error-reference";
import { CUSTOM_MAX_PARTS, CUSTOM_TEXT_CHARS, questionTextProblems, validateCustom, type CustomDraft } from "@/lib/task2/custom";
import { isTask2Type, positionRequired, TASK2_TYPE_NAME, TASK2_TYPES } from "@/lib/task2/spec";

type Failure = { message: string; reference: string | null };
type Busy = "reading" | "practice" | "exam" | null;
/** `byHand`: typed without the AI. The tick then follows the type until the learner sets it. */
type Form = CustomDraft & { byHand: boolean; positionTouched: boolean };

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

async function post(url: string, body: unknown): Promise<{ response: Response; json: unknown }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { response, json: await response.json().catch(() => null) };
}

export default function Task2Custom() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const checkTitle = useRef<HTMLHeadingElement>(null);
  const problems = useMemo(() => (form ? validateCustom(form) : []), [form]);

  // The paste step is replaced by the form, so focus moves to its heading instead of being lost.
  const confirming = form !== null;
  useEffect(() => {
    if (confirming) checkTitle.current?.focus();
  }, [confirming]);

  function fail(json: unknown, response: Response, fallback: string) {
    setFailure({ message: messageFrom(json, fallback), reference: referenceFrom(json, response.headers.get("x-request-id")) });
  }

  function textIsReady(): boolean {
    const [problem] = questionTextProblems(text);
    setFailure(problem ? { message: problem, reference: null } : null);
    return !problem;
  }

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!textIsReady()) return;
    setBusy("reading");
    try {
      const { response, json } = await post("/api/prompts/task2/read", { questionText: text });
      if (!response.ok) {
        fail(json, response, "Could not read your question. Try again.");
        return;
      }
      const draft = json as Pick<CustomDraft, "subtype" | "parts" | "positionRequired">;
      setForm({
        questionText: text,
        subtype: draft.subtype,
        parts: draft.parts,
        positionRequired: draft.positionRequired,
        byHand: false,
        positionTouched: false,
      });
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    } finally {
      setBusy(null);
    }
  }

  function fillIn() {
    if (!textIsReady()) return;
    setForm({ questionText: text, subtype: "", parts: [""], positionRequired: false, byHand: true, positionTouched: false });
  }

  function chooseType(form: Form, subtype: string) {
    const follow = form.byHand && !form.positionTouched && isTask2Type(subtype);
    setForm({ ...form, subtype, positionRequired: follow ? positionRequired(subtype) : form.positionRequired });
  }

  async function start(mode: "practice" | "exam") {
    if (!form || problems.length > 0) return;
    setBusy(mode);
    setFailure(null);
    try {
      const saved = await post("/api/prompts/task2/custom", {
        questionText: form.questionText,
        subtype: form.subtype,
        parts: form.parts,
        positionRequired: form.positionRequired,
      });
      if (!saved.response.ok) {
        fail(saved.json, saved.response, "Could not save your question. Try again.");
        setBusy(null);
        return;
      }
      const { promptId } = saved.json as { promptId: string };
      const started = await post("/api/attempts", { promptId, mode });
      if (!started.response.ok) {
        fail(started.json, started.response, "Could not start writing. Try again.");
        setBusy(null);
        return;
      }
      router.push(`/write/${(started.json as { attemptId: string }).attemptId}`);
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
      setBusy(null);
    }
  }

  const alert = failure ? (
    <div className="alert" role="alert">
      <span>{failure.message}</span>
      <ErrorReference reference={failure.reference} />
    </div>
  ) : null;

  if (!form) {
    return (
      <div className="t1-gen">
        <form className="card t1-gen__form" onSubmit={read}>
          <div className="field">
            <label htmlFor="custom-question" className="field__label">
              Your question
            </label>
            <textarea
              id="custom-question"
              rows={8}
              aria-describedby="custom-question-hint"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <p id="custom-question-hint" className="field__hint">
              Paste the whole question, text only, {CUSTOM_TEXT_CHARS[0]} to {CUSTOM_TEXT_CHARS[1].toLocaleString("en")}{" "}
              characters ({text.length.toLocaleString("en")} now). It is kept exactly as you paste it, and only you can see it.
            </p>
          </div>
          <div className="button-row">
            <button type="submit" className="button" disabled={busy !== null}>
              {busy === "reading" ? "Reading your question…" : "Read my question"}
            </button>
            <button type="button" className="button button--secondary" disabled={busy !== null} onClick={fillIn}>
              Fill it in myself
            </button>
            {busy === "reading" ? (
              <span className="muted" role="status">
                This takes a few seconds.
              </span>
            ) : null}
          </div>
          <p className="muted">
            &ldquo;Read my question&rdquo; lets the AI suggest the essay type and the parts to answer. It counts as one
            request towards your daily limit, not as one of your new prompts. &ldquo;Fill it in myself&rdquo; uses
            neither.
          </p>
        </form>
        {alert}
      </div>
    );
  }

  const setPart = (p: number, value: string) => setForm({ ...form, parts: form.parts.map((old, i) => (i === p ? value : old)) });

  return (
    <div className="t1-gen">
      <section className="card t1-gen__result" aria-labelledby="custom-check-title">
        <h2 id="custom-check-title" ref={checkTitle} tabIndex={-1}>
          {form.byHand ? "Say what it asks" : "Check what was read"}
        </h2>
        <Task2Question questionText={form.questionText} parts={[]} showParts={false} exact />
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            disabled={busy !== null}
            onClick={() => {
              setForm(null);
              setFailure(null);
            }}
          >
            Paste a different question
          </button>
        </div>
        <p className="muted">
          {form.byHand
            ? "Choose the type and list everything your essay must do. Your essay will be marked against this list."
            : "The AI suggested the answers below and can be wrong. Fix anything that does not match your question: your essay will be marked against this list."}
        </p>

        <div className="field">
          <label htmlFor="custom-type" className="field__label">
            Essay type
          </label>
          <select id="custom-type" value={form.subtype} onChange={(e) => chooseType(form, e.target.value)}>
            {form.subtype === "" ? <option value="">Choose a type</option> : null}
            {TASK2_TYPES.map((type) => (
              <option key={type} value={type}>
                {TASK2_TYPE_NAME[type]}
              </option>
            ))}
          </select>
          <p className="field__hint">If none fits exactly, choose the nearest. The parts below are what counts.</p>
        </div>

        <fieldset className="upload-visual">
          <legend className="upload-visual__legend">Parts to answer</legend>
          <p id="custom-parts-hint" className="field__hint">
            One line for each thing the question asks you to do, such as &ldquo;Discuss the view that…&rdquo; or
            &ldquo;Give your own opinion&rdquo;. Leaving any part unanswered caps Task Response at 5.
          </p>
          <ol className="upload-stages">
            {form.parts.map((part, p) => (
              <li key={p} className="upload-stage upload-stage--single">
                <div className="field">
                  <label htmlFor={`custom-part-${p}`} className="field__label">
                    Part {p + 1}
                  </label>
                  <textarea
                    id={`custom-part-${p}`}
                    className="upload-stage__text"
                    rows={2}
                    aria-describedby="custom-parts-hint"
                    value={part}
                    onChange={(e) => setPart(p, e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="icon-button upload-stage__remove"
                  aria-label={`Remove part ${p + 1}`}
                  onClick={() => setForm({ ...form, parts: form.parts.filter((_, i) => i !== p) })}
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ol>
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              disabled={form.parts.length >= CUSTOM_MAX_PARTS}
              onClick={() => setForm({ ...form, parts: [...form.parts, ""] })}
            >
              Add a part
            </button>
          </div>
        </fieldset>

        <div>
          <label htmlFor="custom-position" className="upload-stage__check">
            <input
              id="custom-position"
              type="checkbox"
              aria-describedby="custom-position-hint"
              checked={form.positionRequired}
              onChange={(e) => setForm({ ...form, positionRequired: e.target.checked, positionTouched: true })}
            />
            My own view is required
          </label>
          <p id="custom-position-hint" className="field__hint">
            When ticked, an essay with no clear position is capped at 5 for Task Response. If you untick it, also remove
            any part that asks for your opinion, because an unanswered part has the same cap.
          </p>
        </div>

        {problems.length > 0 ? (
          <div className="notice">
            <div>
              <p>Fix these before you start:</p>
              <ul className="upload-problems">
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        <div className="button-row">
          <button
            type="button"
            className="button"
            disabled={busy !== null || problems.length > 0}
            onClick={() => void start("practice")}
          >
            {busy === "practice" ? "Starting…" : "Save and start practice"}
          </button>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy !== null || problems.length > 0}
            onClick={() => void start("exam")}
          >
            {busy === "exam" ? "Starting…" : "Save and start exam mode"}
          </button>
        </div>
      </section>
      {alert}
    </div>
  );
}
