import Link from "next/link";
import { SessionUnavailableError, requirePageUser } from "@/lib/auth/session";
import { recentAttempts, type RecentAttempt } from "@/lib/db/writing";
import { formatBand } from "@/lib/marking/bands";
import { isTask2Type, TASK2_TYPE_NAME } from "@/lib/task2/spec";
import FirstRunNotice from "@/components/FirstRunNotice";
import Icon, { type IconName } from "@/components/Icon";
import { firstRunNoticeNeeded } from "@/lib/auth/first-run";
import { usageToday } from "@/lib/rate-limit";
import { APP_TIME_ZONE } from "@/lib/time";
import { signOutAction } from "./actions";

/**
 * Dashboard (plan: "Pages and user flow", `/`).
 *
 * Today's usage against the daily limits, the latest results (Task 1 and
 * Task 2), the three ways in: Task 1 (Phase 2 and 3), Task 2 and the full
 * test (Phase 4), and links to progress, mistakes and vocabulary (Phase 5).
 *
 * If the database is unreachable the page still renders, without the numbers.
 */

type Usage = Awaited<ReturnType<typeof usageToday>>;

async function loadRecent(id: string | undefined): Promise<RecentAttempt[] | null> {
  try {
    return id ? await recentAttempts(id) : [];
  } catch {
    return null;
  }
}

const STATUS_LABEL: Record<RecentAttempt["status"], string> = {
  drafting: "Draft",
  submitted: "Waiting to be marked",
  marked: "Marked",
  failed: "Marking failed",
};

async function loadUsage(id: string | undefined): Promise<Usage | null> {
  try {
    return id ? await usageToday(id) : null;
  } catch {
    return null;
  }
}

const HOUR = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  hourCycle: "h23",
  timeZone: APP_TIME_ZONE,
});

const TODAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: APP_TIME_ZONE,
});

function greeting(now: Date): string {
  const hour = Number(HOUR.format(now));
  if (hour < 5) return "Still up?";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Phase 5's pages: what the learner has done so far. */
const REVIEW = [
  { href: "/history", title: "History", blurb: "Every attempt, every evaluation: mark again, coach again, compare or delete.", icon: "history" },
  { href: "/progress", title: "Progress", blurb: "Your band for each criterion over time, Task 1 and Task 2.", icon: "chart" },
  { href: "/mistakes", title: "Mistakes", blurb: "The corrections you keep needing, grouped by category.", icon: "target" },
  { href: "/vocab", title: "Vocabulary", blurb: "Phrases saved from your feedback, plus your own.", icon: "book" },
] as const;

const TASKS: ReadonlyArray<{
  key: string;
  icon: IconName;
  title: string;
  blurb: string;
  length: string;
  /** Set once the task is built; otherwise the phase it arrives in. */
  href?: string;
  arrives: string;
}> = [
  {
    key: "task1",
    icon: "chart",
    title: "New Task 1",
    blurb: "Describe a chart, table, process or map. At least 150 words.",
    length: "20 minutes",
    href: "/new/task1",
    arrives: "Phase 2",
  },
  {
    key: "task2",
    icon: "book",
    title: "New Task 2",
    blurb: "Write an essay in response to a question. At least 250 words.",
    length: "40 minutes",
    href: "/new/task2",
    arrives: "Phase 4",
  },
  {
    key: "full",
    icon: "calendar",
    title: "Full test",
    blurb: "Task 1 and Task 2 under one clock, with an overall Writing band.",
    length: "60 minutes",
    href: "/new/test",
    arrives: "Phase 4",
  },
];

export default async function Home() {
  // requirePageUser redirects an ended or disabled session and throws when the
  // session cannot be checked. Home catches that last case so the page still
  // renders during a database outage.
  let userId: string | undefined;
  let email: string | undefined;
  let isAdmin = false;
  try {
    const user = await requirePageUser();
    userId = user.id;
    email = user.email;
    isAdmin = user.role === "admin";
  } catch (error) {
    if (!(error instanceof SessionUnavailableError)) throw error;
  }
  const [usage, recent] = await Promise.all([loadUsage(userId), loadRecent(userId)]);
  const showNotice = userId ? await firstRunNoticeNeeded(userId) : false;
  const now = new Date();

  return (
    <main className="shell home">
      {showNotice ? <FirstRunNotice returnTo="/" /> : null}
      <header className="home__hero">
        <p className="eyebrow">{TODAY.format(now)}</p>
        <h1>{greeting(now)}</h1>
        <p className="home__status">
          Practise IELTS Academic Writing: write under the clock, then read
          criterion-level feedback.
        </p>
      </header>

      <div className="home__grid">
        <section className="card" aria-labelledby="usage-title">
          <h2 id="usage-title" className="home__card-title">
            Today&apos;s usage
          </h2>
          {isAdmin ? (
            <p className="muted">No daily limit (admin).</p>
          ) : usage ? (
            <dl className="settings-facts">
              <div className="settings-facts__row">
                <dt>Essays marked</dt>
                <dd>
                  {usage.marks.used} of {usage.marks.cap}
                </dd>
              </div>
              <div className="settings-facts__row">
                <dt>New prompts</dt>
                <dd>
                  {usage.visuals.used} of {usage.visuals.cap}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="muted">Usage could not be loaded just now.</p>
          )}
          <p className="muted">Limits reset at midnight UTC.</p>
        </section>

        <section className="card" aria-labelledby="bands-title">
          <h2 id="bands-title" className="home__card-title">
            Latest bands
          </h2>
          {recent === null ? (
            <p className="muted">Results could not be loaded just now.</p>
          ) : recent.length === 0 ? (
            <p className="muted">
              No marked essays yet. Your latest results will show here after
              your first marked essay.
            </p>
          ) : (
            <ul className="history" role="list">
              {recent.map((a) => (
                <li key={a.id}>
                  <Link href={a.status === "drafting" ? `/write/${a.id}` : `/results/${a.id}`}>
                    {a.topic ?? (a.taskType === "task2" ? "Task 2" : "Task 1")}
                  </Link>
                  <span className="history__scores">
                    {a.taskBand !== null ? (
                      <>
                        <strong>{formatBand(a.taskBand)}</strong>
                        <span className="estimate-note">AI estimate</span>
                      </>
                    ) : (
                      <span className="muted">{STATUS_LABEL[a.status]}</span>
                    )}
                    <span className="history__meta">
                      {a.taskType === "task2" ? "Task 2" : "Task 1"} ·{" "}
                      {isTask2Type(a.subtype) ? TASK2_TYPE_NAME[a.subtype].replace(/ essay$/, "") : a.subtype} ·{" "}
                      {TODAY.format(a.createdAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="home__parts" aria-labelledby="tasks-title">
        <h2 id="tasks-title">Start writing</h2>
        <ul className="part-list" role="list">
          {TASKS.map((task) => (
            <li key={task.key}>
              {task.href ? (
                <Link href={task.href} className="card card--link part-card">
                  <span className="part-card__number" aria-hidden="true">
                    <Icon name={task.icon} />
                  </span>
                  <span className="part-card__text">
                    <span className="part-card__title">{task.title}</span>
                    <span className="muted">{task.blurb}</span>
                  </span>
                  <span className="part-card__length muted">{task.length}</span>
                </Link>
              ) : (
              <div className="card part-card" aria-disabled="true">
                <span className="part-card__number" aria-hidden="true">
                  <Icon name={task.icon} />
                </span>
                <span className="part-card__text">
                  <span className="part-card__title">{task.title}</span>
                  <span className="muted">{task.blurb}</span>
                </span>
                <span className="part-card__length muted">
                  {task.length}
                  <br />
                  <span className="badge">Coming in {task.arrives}</span>
                </span>
              </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="home__parts" aria-labelledby="review-title">
        <h2 id="review-title">Look back</h2>
        <ul className="part-list" role="list">
          {REVIEW.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className="card card--link part-card">
                <span className="part-card__number" aria-hidden="true">
                  <Icon name={item.icon} />
                </span>
                <span className="part-card__text">
                  <span className="part-card__title">{item.title}</span>
                  <span className="muted">{item.blurb}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <footer className="home__footer">
        <p className="muted">
          Scores are AI estimates, not official IELTS bands.
        </p>
        <form action={signOutAction} className="home__signout">
          <span className="muted home__signout-email">
            Signed in as {email ?? "unknown"}
          </span>
          <button type="submit" className="button button--ghost button--tiny">
            Sign out
          </button>
        </form>
      </footer>
    </main>
  );
}
