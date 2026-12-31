import type { Metadata } from "next";
import Link from "next/link";
import Task2Generator from "@/components/Task2Generator";
import { requirePageUser } from "@/lib/auth/session";
import { promptAllowance } from "@/lib/prompt-allowance";

export const metadata: Metadata = { title: "New Task 2 | IELTS Writing Coach" };

/** Plan: "Pages and user flow", /new/task2. The five essay types, or any. */
export default async function NewTask2Page() {
  const user = await requirePageUser();
  const prompts = await promptAllowance(user.id, user.role === "admin");
  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link>
        </p>
        <h1>New Task 2</h1>
        <p className="muted">
          Academic Task 2: write an essay in response to a question in at least 250 words, in about 40 minutes.
        </p>
        <p>
          <Link href="/new/task2/custom">Have a question already? Use my own question</Link>
        </p>
      </header>
      <Task2Generator prompts={prompts} />
    </main>
  );
}
