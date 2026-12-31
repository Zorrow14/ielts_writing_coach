import type { Metadata } from "next";
import Link from "next/link";
import Task2Custom from "@/components/Task2Custom";
import { requirePageUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Your own Task 2 question | IELTS Writing Coach" };

/** Paste a Task 2 question, confirm its type and parts, then write and be marked as usual. */
export default async function CustomTask2Page() {
  await requirePageUser();
  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/new/task2">New Task 2</Link>
        </p>
        <h1>Use your own Task 2 question</h1>
        <p className="muted">
          Practise with an essay question from a book, a teacher or a past paper you own. You check what it asks before
          you write, and your essay is marked against that list.
        </p>
      </header>
      <Task2Custom />
    </main>
  );
}
