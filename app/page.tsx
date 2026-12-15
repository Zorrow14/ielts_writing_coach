import { SessionUnavailableError, requirePageUser } from "@/lib/auth/session";
import FirstRunNotice from "@/components/FirstRunNotice";
import Icon, { type IconName } from "@/components/Icon";
import { firstRunNoticeNeeded } from "@/lib/auth/first-run";
import { usageToday } from "@/lib/rate-limit";
import { APP_TIME_ZONE } from "@/lib/time";
import { signOutAction } from "./actions";

/**
 * Dashboard (plan: "Pages and user flow", `/`).
 *
 * Phase 1 shows the frame only: today's usage against the daily limits, an
 * empty "latest bands" panel, and the three ways in. The ways in are not links
 * yet: Task 1 arrives in Phase 2, Task 2 and the full test in Phase 4.
 *
 * If the database is unreachable the page still renders, without the numbers.
 */

type Usage = Awaited<ReturnType<typeof usageToday>>;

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

const TASKS: ReadonlyArray<{
  key: string;
  icon: IconName;
  title: string;
  blurb: string;
  length: string;
  arrives: string;
}> = [
  {
    key: "task1",
    icon: "chart",
    title: "New Task 1",
    blurb: "Describe a chart, table, process or map. At least 150 words.",
    length: "20 minutes",
    arrives: "Phase 2",
  },
  {
    key: "task2",
    icon: "book",
    title: "New Task 2",
    blurb: "Write an essay in response to a question. At least 250 words.",
    length: "40 minutes",
    arrives: "Phase 4",
  },
  {
    key: "full",
    icon: "calendar",
    title: "Full test",
    blurb: "Task 1 and Task 2 under one clock, with an overall Writing band.",
    length: "60 minutes",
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
  const usage = await loadUsage(userId);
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
          <p className="muted">
            No marked essays yet. Your latest band for each criterion will
            show here after your first marked essay.
          </p>
        </section>
      </div>

      <section className="home__parts" aria-labelledby="tasks-title">
        <h2 id="tasks-title">Start writing</h2>
        <ul className="part-list" role="list">
          {TASKS.map((task) => (
            <li key={task.key}>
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
