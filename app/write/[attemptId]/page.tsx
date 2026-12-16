/**
 * The writing screen (plan: "Pages and user flow", /write/[attemptId]): the
 * task and its visual on one side, the editor on the other (side by side on
 * wide screens, stacked on narrow ones).
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Task1Editor from "@/components/Task1Editor";
import Task1Visual from "@/components/Task1Visual";
import { requirePageUser } from "@/lib/auth/session";
import { getAttempt, getPrompt } from "@/lib/db/writing";
import { TASK1_MIN_WORDS, TASK1_TIME_LIMIT_SEC } from "@/lib/task1/spec";
import { isUuid } from "@/lib/route-helpers";

export const metadata: Metadata = { title: "Writing | IELTS Writing Coach" };

export default async function WritePage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await requirePageUser();
  const { attemptId } = await params;
  if (!isUuid(attemptId)) notFound();

  const attempt = await getAttempt(user.id, attemptId);
  if (!attempt) notFound();
  if (attempt.status !== "drafting") redirect(`/results/${attempt.id}`);
  const prompt = await getPrompt(user.id, attempt.promptId);
  if (!prompt) notFound();

  return (
    <main className="shell shell--data write">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link> · Task 1 · {attempt.mode === "exam" ? "Exam mode" : "Practice"}
        </p>
        <h1 className="visually-hidden">Write your answer</h1>
      </header>
      <div className="write__layout">
        <section className="card write__task" aria-label="The task">
          <div className="t1-question">
            {prompt.questionText.split(/\n\s*\n/).map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>
          <Task1Visual specs={prompt.specs} />
        </section>
        <section className="card write__answer" aria-label="Your answer">
          <Task1Editor
            attemptId={attempt.id}
            mode={attempt.mode}
            initialText={attempt.draftText}
            initialSeconds={attempt.timeUsedSec ?? 0}
            timeLimitSec={attempt.timeLimitSec ?? TASK1_TIME_LIMIT_SEC}
            minWords={TASK1_MIN_WORDS}
          />
        </section>
      </div>
    </main>
  );
}
