/**
 * "Continue with Google". Plain text, no logo. One small form per provider so
 * each posts its own `provider` value and works without JavaScript. The server action is passed in by the page.
 */
import Icon from "./Icon";

export default function ProviderButtons({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <div className="auth-providers">
      {(
        [
          ["google", "Continue with Google"],
        ] as const
      ).map(([provider, label]) => (
        <form key={provider} action={action}>
          <input type="hidden" name="provider" value={provider} />
          <button type="submit" className="button button--secondary button--large button--block">
            {label}
            <Icon name="arrowRight" />
          </button>
        </form>
      ))}
    </div>
  );
}
