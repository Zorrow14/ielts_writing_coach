/**
 * Settings: target band, account, sign-in methods, password, export and
 * deletion.
 *
 * Plain forms posting to server actions, so everything works without
 * JavaScript. The page shows the coaching preference and account facts only,
 * never anything the person practised.
 */
import Link from "next/link";
import Icon from "@/components/Icon";
import SegmentedField from "@/components/SegmentedField";
import { settingsMessageFor } from "@/lib/auth/messages";
import { requirePageUser } from "@/lib/auth/session";
import { DAY_FORMAT } from "@/lib/time";
import {
  changePasswordAction,
  deleteAccountAction,
  setTargetBandAction,
  startLinkAction,
} from "./actions";
import { loadSettingsPage } from "./data";

export const metadata = { title: "Settings | IELTS Writing Coach" };

type Param = string | string[] | undefined;

const METHOD_LABEL = {
  google: "Google",
  credentials: "Email and password",
} as const;

const PROVIDER_LABEL = { google: "Google" } as const;

const TARGET_OPTIONS = [
  { value: "7.0", label: "7" },
  { value: "7.5", label: "7.5" },
  { value: "8.0", label: "8" },
  { value: "9.0", label: "9" },
] as const;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    notice?: Param;
    error?: Param;
    linked?: Param;
    link_error?: Param;
  }>;
}) {
  await requirePageUser();
  const [{ summary, linkable, targetBand }, query] = await Promise.all([
    loadSettingsPage(),
    searchParams,
  ]);
  const message = settingsMessageFor({
    notice: query.notice,
    error: query.error,
    linked: query.linked,
    link_error: query.link_error,
  });

  return (
    <main className="shell">
      <header className="shell__header">
        <h1>Settings</h1>
        <p className="muted">Your account, sign-in methods and data.</p>
      </header>

      {message ? (
        message.kind === "error" ? (
          <p className="alert" role="alert">
            {message.text}
          </p>
        ) : (
          <p className="notice notice--success" role="status">
            {message.text}
          </p>
        )
      ) : null}

      <section className="card settings-section" aria-labelledby="target-title">
        <h2 id="target-title">Target band</h2>
        <p className="muted">
          The band your feedback aims at: the top fixes, the paragraph rewrite and the model answer. Your scores do not
          depend on it; marking never sees your target.
        </p>
        <form action={setTargetBandAction} className="settings-form">
          <SegmentedField name="targetBand" legend="Coach me towards band" options={TARGET_OPTIONS} value={targetBand} />
          <div className="settings-actions">
            <button type="submit" className="button">
              Save target band
            </button>
          </div>
        </form>
        <p className="muted">New answers use it. To see an answer you already wrote coached at another band, open its results.</p>
      </section>

      <section className="card settings-section" aria-labelledby="account-title">
        <h2 id="account-title">Account</h2>
        <dl className="settings-facts">
          <div className="settings-facts__row">
            <dt>Email</dt>
            <dd className="settings-facts__email">{summary.email}</dd>
          </div>
          <div className="settings-facts__row">
            <dt>Status</dt>
            <dd>
              <span
                className={`badge ${summary.emailVerified ? "badge--success" : "badge--warning"}`}
              >
                {summary.emailVerified ? "Verified" : "Unverified"}
              </span>
            </dd>
          </div>
          <div className="settings-facts__row">
            <dt>Member since</dt>
            <dd>{DAY_FORMAT.format(summary.createdAt)}</dd>
          </div>
          {summary.role === "admin" ? (
            <div className="settings-facts__row">
              <dt>Role</dt>
              <dd>
                <span className="badge badge--accent">Admin</span>
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="card settings-section" aria-labelledby="methods-title">
        <h2 id="methods-title">Sign-in methods</h2>
        <ul className="admin-list">
          {summary.methods.map((method) => (
            <li key={method.provider} className="admin-row">
              <div className="admin-row__main">
                <p className="admin-row__title">{METHOD_LABEL[method.provider]}</p>
                <p className="muted">Linked {DAY_FORMAT.format(method.createdAt)}</p>
              </div>
            </li>
          ))}
        </ul>
        {linkable.length > 0 ? (
          <div className="settings-actions">
            {linkable.map((provider) => (
              <form key={provider} action={startLinkAction}>
                <input type="hidden" name="provider" value={provider} />
                <button type="submit" className="button button--quiet">
                  Link {PROVIDER_LABEL[provider]}
                </button>
              </form>
            ))}
          </div>
        ) : null}
        <p className="muted">
          You can add another sign-in method only while signed in. Removing a method
          isn&apos;t available yet.
        </p>
      </section>

      {summary.hasPassword ? (
        <section className="card settings-section" aria-labelledby="password-title">
          <h2 id="password-title">Change password</h2>
          <p className="muted">
            Changing your password signs you out everywhere, on every device.
          </p>
          <form action={changePasswordAction} className="settings-form">
            <div className="field">
              <label htmlFor="settings-current">Current password</label>
              <input
                id="settings-current"
                name="current"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-password">New password</label>
              <input
                id="settings-password"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                required
                aria-describedby="settings-password-hint"
              />
              <p id="settings-password-hint" className="field__hint">
                10 to 128 characters. No other rules.
              </p>
            </div>
            <div className="field">
              <label htmlFor="settings-confirm">Confirm new password</label>
              <input
                id="settings-confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                required
              />
            </div>
            <div className="settings-actions">
              <button type="submit" className="button">
                Change password and sign out
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="card settings-section" aria-labelledby="data-title">
        <h2 id="data-title">Your data</h2>
        <p className="muted">
          One JSON file with your profile, prompts, answers, feedback, full tests, mistakes
          and vocabulary notebook. It never includes passwords.
        </p>
        <div className="settings-actions">
          <a className="button button--quiet" href="/api/account/export" download>
            <Icon name="arrowRight" />
            Download all my data (JSON)
          </a>
        </div>
      </section>

      <section
        className="card settings-section settings-section--danger"
        aria-labelledby="delete-title"
      >
        <h2 id="delete-title">Delete account</h2>
        <p>
          Deleting your account is permanent and immediate. It removes everything: your
          practice history, feedback, vocabulary notebook and sign-in methods. Nothing is
          kept and it cannot be undone. Download your data first if you want a copy.
        </p>
        <form action={deleteAccountAction} className="settings-form">
          <div className="field">
            <label htmlFor="settings-confirm-email">Type your email to confirm</label>
            <input
              id="settings-confirm-email"
              name="confirmEmail"
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </div>
          <div className="settings-actions">
            <button type="submit" className="button button--danger">
              Delete my account
            </button>
          </div>
        </form>
      </section>

      <p className="settings-links muted">
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
      </p>
    </main>
  );
}
