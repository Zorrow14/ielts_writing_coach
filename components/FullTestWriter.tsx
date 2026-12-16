"use client";

/**
 * The full test's writing screen (Phase 4): Task 1 and Task 2 in two tabs
 * under one 60-minute clock. Each task keeps its own draft, autosaved to its
 * own attempt (useDraft); the time spent on the open tab is counted to that
 * task. Exam conditions: spellcheck off, no checklist.
 *
 * The clock is the server's: the page passes the seconds left, and this
 * counts down to a deadline fixed when it mounts, so a throttled background
 * tab does not gain time. At zero, or on "Hand in", both drafts are saved
 * and /api/tests/[id]/submit hands both tasks in from the saved drafts.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import ErrorReference from "./ErrorReference";
import Task1Visual from "./Task1Visual";
import Task2Question from "./Task2Question";
import { saveLabel, useDraft, type SaveState } from "./useDraft";
import { clock } from "./WritingEditor";
import { referenceFrom } from "@/lib/error-reference";
import { SUGGESTED_TASK1_SEC } from "@/lib/full-test";
import { countWords } from "@/lib/marking/bands";
import { TASK1_MIN_WORDS } from "@/lib/task1/spec";
import type { VisualSpec } from "@/lib/task1/visual";
import { TASK2_MIN_WORDS } from "@/lib/task2/spec";

type TaskKey = "task1" | "task2";

export type FullTestTask = {
  attemptId: string;
  initialText: string;
  initialSeconds: number;
  questionText: string;
};

type Failure = { message: string; reference: string | null };

const MIN_WORDS: Record<TaskKey, number> = { task1: TASK1_MIN_WORDS, task2: TASK2_MIN_WORDS };
const LABEL: Record<TaskKey, string> = { task1: "Task 1", task2: "Task 2" };
const PLACEHOLDER: Record<TaskKey, string> = {
  task1: "Say what the visual shows, then give an overview of the main features.",
  task2: "Answer the question directly and state your position, then develop one idea per paragraph.",
};

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

function Answer({
  task,
  text,
  setText,
  onBlur,
  saveState,
  readOnly,
}: {
  task: TaskKey;
  text: string;
  setText: (value: string) => void;
  onBlur: () => void;
  saveState: SaveState;
  readOnly: boolean;
}) {
  const words = countWords(text);
  const min = MIN_WORDS[task];
  return (
    <div className="write__editor">
      <div className="write__bar" role="group" aria-label={`${LABEL[task]} length`}>
        <span className={words < min ? "write__count write__count--short" : "write__count"}>
          {words} words
          {words < min ? <span className="muted"> (at least {min})</span> : null}
        </span>
        <span className="write__status muted" role="status">
          {saveLabel(saveState)}
        </span>
      </div>
      <div className="field write__field">
        <label htmlFor={`answer-${task}`} className="visually-hidden">
          Your {LABEL[task]} answer
        </label>
        <textarea
          id={`answer-${task}`}
          className="input write__textarea"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={onBlur}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="sentences"
          readOnly={readOnly}
          placeholder={PLACEHOLDER[task]}
        />
      </div>
    </div>
  );
}

export default function FullTestWriter({
  testId,
  remainingSec,
  task1,
  task1Specs,
  task2,
}: {
  testId: string;
  remainingSec: number;
  task1: FullTestTask;
  task1Specs: VisualSpec[];
  task2: FullTestTask;
}) {
  const router = useRouter();
  const [remaining, setRemaining] = useState(remainingSec);
  const [active, setActive] = useState<TaskKey>("task1");
  const [handingIn, setHandingIn] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const activeRef = useRef<TaskKey>("task1");
  const used1 = useRef(task1.initialSeconds);
  const used2 = useRef(task2.initialSeconds);
  const handingRef = useRef(false);
  const tabRefs = useRef<Record<TaskKey, HTMLButtonElement | null>>({ task1: null, task2: null });

  const one = useDraft(task1.attemptId, task1.initialText, used1);
  const two = useDraft(task2.attemptId, task2.initialText, used2);
  const { save: save1, lock: lock1 } = one;
  const { save: save2, lock: lock2 } = two;

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  // The clock: a fixed deadline, read every second; the open tab's task gets the second.
  useEffect(() => {
    const deadline = Date.now() + remainingSec * 1000;
    const timer = window.setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
      if (activeRef.current === "task1") used1.current += 1;
      else used2.current += 1;
    }, 1000);
    return () => window.clearInterval(timer);
  }, [remainingSec]);

  const handIn = useCallback(async () => {
    if (handingRef.current) return;
    handingRef.current = true;
    setHandingIn(true);
    setFailure(null);
    const [saved1, saved2] = await Promise.all([save1(true), save2(true)]);
    if (!saved1 || !saved2) {
      handingRef.current = false;
      setHandingIn(false);
      setFailure({ message: "Could not save your answers. Check your connection and hand in again.", reference: null });
      return;
    }
    lock1(true);
    lock2(true);
    try {
      const response = await fetch(`/api/tests/${testId}/submit`, { method: "POST" });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        lock1(false);
        lock2(false);
        handingRef.current = false;
        setHandingIn(false);
        setFailure({
          message: messageFrom(body, "Could not hand in the test. Your answers are saved; try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        return;
      }
      router.push(`/test/${testId}/results`);
    } catch {
      lock1(false);
      lock2(false);
      handingRef.current = false;
      setHandingIn(false);
      setFailure({ message: "Could not reach the server. Your answers are saved; try again.", reference: null });
    }
  }, [save1, save2, lock1, lock2, testId, router]);

  // Time is up: hand in whatever is written.
  useEffect(() => {
    if (remaining <= 0 && !handingRef.current) void handIn();
  }, [remaining, handIn]);

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next: TaskKey = active === "task1" ? "task2" : "task1";
    setActive(next);
    tabRefs.current[next]?.focus();
  }

  const timeUp = remaining <= 0;
  const low = remaining <= 5 * 60;
  const suggestion =
    remaining > SUGGESTED_TASK1_SEC * 2
      ? `Suggested: move to Task 2 when ${clock(SUGGESTED_TASK1_SEC * 2)} is left.`
      : "About 40 minutes for Task 2 is the usual advice.";
  const empty = ([["task1", one.text], ["task2", two.text]] as const).filter(([, t]) => t.trim() === "").map(([k]) => LABEL[k]);

  const tabs: Array<{ key: TaskKey; words: number }> = [
    { key: "task1", words: countWords(one.text) },
    { key: "task2", words: countWords(two.text) },
  ];

  return (
    <div className="test">
      <section className="card test__bar" aria-label="Time">
        <p className={low ? "write__clock write__clock--low test__clock" : "write__clock test__clock"} aria-live="off">
          {clock(remaining)}
          <span className="visually-hidden"> remaining for both tasks</span>
        </p>
        <p className="muted test__hint">{timeUp ? "Time is up. Handing in your answers…" : suggestion}</p>
        <div className="button-row">
          <button type="button" className="button" disabled={handingIn} onClick={() => void handIn()}>
            {handingIn ? "Handing in…" : "Hand in both tasks"}
          </button>
          {empty.length > 0 && !handingIn ? (
            <span className="muted">
              {empty.join(" and ")} {empty.length === 1 ? "is" : "are"} empty and will not be marked.
            </span>
          ) : null}
        </div>
      </section>

      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}

      <div className="tabs test__tabs" role="tablist" aria-label="Tasks">
        {tabs.map(({ key, words }) => (
          <button
            key={key}
            ref={(el) => {
              tabRefs.current[key] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${key}`}
            className="tab test__tab"
            aria-selected={active === key}
            aria-controls={`panel-${key}`}
            tabIndex={active === key ? 0 : -1}
            onClick={() => setActive(key)}
            onKeyDown={onTabKey}
          >
            <span className="test__tab-title">{LABEL[key]}</span>
            <span className="test__tab-meta">{words} words</span>
          </button>
        ))}
      </div>

      <div role="tabpanel" id="panel-task1" aria-labelledby="tab-task1" hidden={active !== "task1"} className="write__layout">
        <section className="card write__task" aria-label="Task 1">
          <div className="t1-question">
            {task1.questionText.split(/\n\s*\n/).map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>
          <Task1Visual specs={task1Specs} />
        </section>
        <section className="card write__answer" aria-label="Your Task 1 answer">
          <Answer
            task="task1"
            text={one.text}
            setText={one.setText}
            onBlur={() => void one.save()}
            saveState={one.saveState}
            readOnly={handingIn || timeUp}
          />
        </section>
      </div>

      <div role="tabpanel" id="panel-task2" aria-labelledby="tab-task2" hidden={active !== "task2"} className="write__layout">
        <section className="card write__task" aria-label="Task 2">
          <Task2Question questionText={task2.questionText} parts={[]} showParts={false} />
        </section>
        <section className="card write__answer" aria-label="Your Task 2 answer">
          <Answer
            task="task2"
            text={two.text}
            setText={two.setText}
            onBlur={() => void two.save()}
            saveState={two.saveState}
            readOnly={handingIn || timeUp}
          />
        </section>
      </div>
    </div>
  );
}
