import type { Metadata } from "next";
import Link from "next/link";
import Task1Generator from "@/components/Task1Generator";
import { requirePageUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "New Task 1 | IELTS Writing Coach" };

/** Plan: "Pages and user flow", /new/task1. Phase 2 offers the chart types; process and map arrive in Phase 3. */
export default async function NewTask1Page() {
  await requirePageUser();
  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link>
        </p>
        <h1>New Task 1</h1>
        <p className="muted">
          Academic Task 1: describe a chart in at least 150 words, in about 20 minutes.
        </p>
      </header>
      <Task1Generator />
    </main>
  );
}
