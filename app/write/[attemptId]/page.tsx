/**
 * The writing screen (plan: "Pages and user flow", /write/[attemptId]): the
 * task on one side (a Task 1 visual, or a Task 2 question with its parts
 * checklist), the editor on the other (side by side on wide screens, stacked
 * on narrow ones). An attempt that belongs to a full test is written on the
 * full test's own screen, under its shared clock.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Task1Visual from "@/components/Task1Visual";
import Task2Question from "@/components/Task2Question";
import WritingEditor from "@/components/WritingEditor";
import { requirePageUser } from "@/lib/auth/session";
import { fullTestForAttempt } from "@/lib/db/full-tests";
import { getAttempt, getPrompt } from "@/lib/db/writing";
import { TASK1_MIN_WORDS, TASK1_TIME_LIMIT_SEC } from "@/lib/task1/spec";
import { TASK2_MIN_WORDS, TASK2_TIME_LIMIT_SEC } from "@/lib/task2/spec";
import { isUuid } from "@/lib/route-helpers";

export const metadata: Metadata = { title: "Writing | IELTS Writing Coach" };

const PLACEHOLDER = {
  task1: "Start with a sentence that says what the visual shows, then give an overview of the main features.",
  task2: "Start by answering the question directly and stating your position, then develop one main idea per paragraph.",
} as const;

export default async function WritePage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await requirePageUser();
  const { attemptId } = await params;
  if (!isUuid(attemptId)) notFound();

  const attempt = await getAttempt(user.id, attemptId);
  if (!attempt) notFound();
  if (attempt.status !== "drafting") redirect(`/results/${attempt.id}`);
  const test = await fullTestForAttempt(user.id, attempt.id);
  if (test) redirect(`/test/${test.id}`);
  const prompt = await getPrompt(user.id, attempt.promptId);
  if (!prompt) notFound();

  const task2 = prompt.taskType === "task2";
  const label = task2 ? "Task 2" : "Task 1";

  return (
    <main className="shell shell--data write">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link> · {label} · {attempt.mode === "exam" ? "Exam mode" : "Practice"}
        </p>
        <h1 className="visually-hidden">Write your answer</h1>
      </header>
      <div className="write__layout">
        <section className="card write__task" aria-label="The task">
          {task2 ? (
            <Task2Question
              questionText={prompt.questionText}
              parts={prompt.answerKey.parts ?? []}
              showParts={attempt.mode !== "exam"}
            />
          ) : (
            <>
              <div className="t1-question">
                {prompt.questionText.split(/\n\s*\n/).map((para, i) => (
                  <p key={i}>{para}</p>
                ))}
              </div>
              <Task1Visual specs={prompt.specs} />
            </>
          )}
        </section>
        <section className="card write__answer" aria-label="Your answer">
          <WritingEditor
            attemptId={attempt.id}
            mode={attempt.mode}
            initialText={attempt.draftText}
            initialSeconds={attempt.timeUsedSec ?? 0}
            timeLimitSec={attempt.timeLimitSec ?? (task2 ? TASK2_TIME_LIMIT_SEC : TASK1_TIME_LIMIT_SEC)}
            minWords={task2 ? TASK2_MIN_WORDS : TASK1_MIN_WORDS}
            placeholder={PLACEHOLDER[prompt.taskType]}
          />
        </section>
      </div>
    </main>
  );
}
