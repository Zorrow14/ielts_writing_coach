import type { Metadata } from "next";
import Link from "next/link";
import Task1Generator, { type VisualAllowance } from "@/components/Task1Generator";
import { requirePageUser } from "@/lib/auth/session";
import { usageToday } from "@/lib/rate-limit";

export const metadata: Metadata = { title: "New Task 1 | IELTS Writing Coach" };

async function allowance(userId: string, admin: boolean): Promise<VisualAllowance> {
  if (admin) return "admin";
  try {
    return (await usageToday(userId)).visuals;
  } catch {
    // The generator still works; it just cannot show the count.
    return null;
  }
}

/** Plan: "Pages and user flow", /new/task1. Charts, tables, mixed, process diagrams and maps. */
export default async function NewTask1Page() {
  const user = await requirePageUser();
  const visuals = await allowance(user.id, user.role === "admin");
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
      </header>
      <Task1Generator visuals={visuals} />
    </main>
  );
}
