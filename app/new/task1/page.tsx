import type { Metadata } from "next";
import Link from "next/link";
import Task1Generator from "@/components/Task1Generator";
import { requirePageUser } from "@/lib/auth/session";
import { promptAllowance } from "@/lib/prompt-allowance";

export const metadata: Metadata = { title: "New Task 1 | IELTS Writing Coach" };

/** Plan: "Pages and user flow", /new/task1. Charts, tables, mixed, process diagrams and maps. */
export default async function NewTask1Page() {
  const user = await requirePageUser();
  const visuals = await promptAllowance(user.id, user.role === "admin");
  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link>
        </p>
        <h1>New Task 1</h1>
        <p className="muted">
          Academic Task 1: describe a chart, table, process or map in at least 150 words, in about 20 minutes.
        </p>
        <p>
          <Link href="/new/task1/upload">Have your own chart, process diagram or maps? Upload a picture of it</Link>
        </p>
      </header>
      <Task1Generator visuals={visuals} />
    </main>
  );
}
