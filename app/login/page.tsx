import Link from "next/link";
import AuthCard from "@/components/AuthCard";
import AuthMessages from "@/components/AuthMessages";
import Icon from "@/components/Icon";
import ProviderButtons from "@/components/ProviderButtons";
import { redirectIfSignedIn } from "@/lib/auth/page-state";
import { signInWithPassword, signInWithProvider } from "./actions";

/**
 * Sign-in. Exam-quiet: one card on ruled paper. Every form posts to a server
 * action and answers with a redirect carrying ?error= or ?notice=, which is
 * rendered only through messageFor(), so it all works without JavaScript.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; notice?: string | string[] }>;
}) {
  await redirectIfSignedIn();
  const { error, notice } = await searchParams;
  const errorText = Array.isArray(error) ? error[0] : error;

  return (
    <AuthCard
      id="login-title"
      title="Writing Coach"
      lede="Write IELTS Academic Task 1 and Task 2 answers under the clock. Each essay is marked against the four writing criteria, with your own sentences quoted as evidence."
    >
      <AuthMessages error={error} notice={notice} />

      {errorText === "maintenance" && (
        <p className="login__note muted">
          <a href="/api/account/export" download>
            Download all my data
          </a>
          . Downloading still works while the app is paused.
        </p>
      )}

      <ProviderButtons action={signInWithProvider} />

      <div className="divider" role="separator">
        <span className="divider__text">or</span>
      </div>

      <form action={signInWithPassword} className="auth-form">
        <div className="field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
        </div>
        <div className="field">
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        <button type="submit" className="button button--large button--block">
          Sign in
          <Icon name="arrowRight" />
        </button>
      </form>

      <div className="auth-links">
        <Link className="button button--ghost" href="/reset">
          Forgot your password?
        </Link>
        <Link className="button button--ghost" href="/signup">
          Have an invite? Create an account
        </Link>
      </div>

      <p className="login__note muted">
        A private practice app. You need an invite to create an account. Read
        the <Link href="/privacy">privacy</Link> and{" "}
        <Link href="/terms">terms</Link> drafts.
      </p>
    </AuthCard>
  );
}
