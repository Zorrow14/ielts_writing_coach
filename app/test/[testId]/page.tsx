/**
 * A full test's writing screen (Phase 4): both tasks under one clock. Once
 * the test is handed in, or its time is up, this goes to the results.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import FullTestWriter from "@/components/FullTestWriter";
import { requirePageUser } from "@/lib/auth/session";
import { getFullTest } from "@/lib/db/full-tests";
import { getAttempt, getPrompt } from "@/lib/db/writing";
import { isUuid } from "@/lib/route-helpers";

export const metadata: Metadata = { title: "Full test | IELTS Writing Coach" };

export default async function FullTestPage({ params }: { params: Promise<{ testId: string }> }) {
  const user = await requirePageUser();
  const { testId } = await params;
  if (!isUuid(testId)) notFound();

  const test = await getFullTest(user.id, testId);
  if (!test) notFound();
  if (test.submittedAt || test.remainingSec <= 0) redirect(`/test/${test.id}/results`);

  const [attempt1, attempt2] = await Promise.all([
    getAttempt(user.id, test.task1AttemptId),
    getAttempt(user.id, test.task2AttemptId),
  ]);
  if (!attempt1 || !attempt2) notFound();
  if (attempt1.status !== "drafting" && attempt2.status !== "drafting") redirect(`/test/${test.id}/results`);
  const [prompt1, prompt2] = await Promise.all([
    getPrompt(user.id, attempt1.promptId),
    getPrompt(user.id, attempt2.promptId),
  ]);
  if (!prompt1 || !prompt2) notFound();

  return (
    <main className="shell shell--data write">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link> · Full test · Exam conditions
        </p>
        <h1 className="visually-hidden">Full test</h1>
      </header>
      <FullTestWriter
        testId={test.id}
        remainingSec={test.remainingSec}
        task1={{
          attemptId: attempt1.id,
          initialText: attempt1.draftText,
          initialSeconds: attempt1.timeUsedSec ?? 0,
          questionText: prompt1.questionText,
        }}
        task1Specs={prompt1.specs}
        task2={{
          attemptId: attempt2.id,
          initialText: attempt2.draftText,
          initialSeconds: attempt2.timeUsedSec ?? 0,
          questionText: prompt2.questionText,
        }}
      />
    </main>
  );
}
