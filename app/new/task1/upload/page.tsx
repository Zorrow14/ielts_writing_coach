import type { Metadata } from "next";
import Link from "next/link";
import Task1Upload from "@/components/Task1Upload";
import { requirePageUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Upload a Task 1 visual | IELTS Writing Coach" };

/**
 * Plan Phase 6: your own Task 1 image. Upload a chart, table, process
 * diagram or pair of maps, confirm or correct the figures that were read from it, then write
 * and be marked as usual. The image is never stored.
 */
export default async function UploadTask1Page() {
  await requirePageUser();
  return (
    <main className="shell">
      <header className="shell__header">
        <p className="eyebrow">
          <Link href="/new/task1">New Task 1</Link>
        </p>
        <h1>Use your own Task 1 visual</h1>
        <p className="muted">
          Practise with a chart, table, process diagram or pair of maps from a book or a past paper you own. You check
          what was read before you write, and your answer is marked against it.
        </p>
      </header>
      <Task1Upload />
    </main>
  );
}
