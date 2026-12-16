import type { Metadata } from "next";
import Link from "next/link";
import FullTestStarter from "@/components/FullTestStarter";
import { requirePageUser } from "@/lib/auth/session";
import { promptAllowance } from "@/lib/prompt-allowance";

export const metadata: Metadata = { title: "Full test | IELTS Writing Coach" };

/** Phase 4: Task 1 and Task 2 under one 60-minute clock, with an overall Writing band. */
export default async function NewTestPage() {
  const user = await requirePageUser();
  const prompts = await promptAllowance(user.id, user.role === "admin");
  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/">Dashboard</Link>
        </p>
        <h1>Full test</h1>
        <p className="muted">IELTS Academic Writing: both tasks in 60 minutes.</p>
      </header>
      <FullTestStarter prompts={prompts} />
    </main>
  );
}
