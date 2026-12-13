import { useEffect, useState } from "react";
import { FiArrowRight, FiPhone } from "react-icons/fi";
import { MIN_OPERATOR_PASSWORD, PasswordInput } from "../pages/PlatformConsole/ui";
import { errorMessage } from "./api";
import { authApi, type OtpChallenge } from "./endpoints";

const labelClass = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";
const fieldClass =
  "h-12 w-full rounded-xl border border-gray-200 bg-white pl-11 pr-4 text-sm text-gray-800 placeholder:text-gray-400 transition focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-800 dark:bg-gray-900 dark:text-white/90";
const submitClass =
  "mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent-500 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(15,157,99,0.35)] transition hover:bg-accent-600 disabled:cursor-not-allowed disabled:opacity-60";
const linkClass = "font-medium text-gray-500 transition hover:text-gray-800 dark:hover:text-gray-300";

// The server accepts one reset text per phone per minute
const RESEND_AFTER = 60;

/**
 * Forgot password for a platform operator: a code goes to their own phone,
 * then the code and a new password reset it. `onDone` returns to sign-in,
 * where the new password (and a sign-in code) open the console.
 */
const ForgotPasswordForm = ({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) => {
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [wait, setWait] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = () =>
    run(async () => {
      setChallenge(await authApi.forgotPassword({ phone: phone.trim() }));
      setCode("");
      setWait(RESEND_AFTER);
    }, "Could not send the reset code");

  const reset = (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirm) return setError("The two passwords do not match");
    return run(async () => {
      await authApi.resetPassword({ challengeId: challenge!.challengeId, code, password });
      onDone();
    }, "Could not reset the password");
  };

  const alert = error && (
    <p role="alert" className="mt-4 rounded-xl bg-error-50 px-3.5 py-2.5 text-sm text-error-600 dark:bg-error-500/10">{error}</p>
  );

  if (!challenge) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendCode();
        }}
        className="mt-7"
      >
        <h1 className="text-[32px] font-bold leading-tight tracking-tight text-gray-900 dark:text-white">Forgot password</h1>
        <p className="mt-1.5 text-sm text-gray-500 dark:text-gray-400">Enter your operator phone number. We will text you a reset code.</p>

        <div className="mt-7">
          <label htmlFor="platform-reset-phone" className={labelClass}>Phone number</label>
          <div className="relative">
            <FiPhone className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
            <input
              id="platform-reset-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              autoFocus
              placeholder="01XXXXXXXXX"
              className={fieldClass}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setError("");
              }}
              required
            />
          </div>
        </div>

        {alert}

        <button type="submit" disabled={busy || !phone.trim()} className={submitClass}>
          {busy ? "Sending code…" : "Send reset code"}
          {!busy && <FiArrowRight className="size-4" />}
        </button>
        <div className="mt-4 text-xs">
          <button type="button" onClick={onCancel} className={linkClass}>Back to sign in</button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={reset} className="mt-7">
      <h1 className="text-[32px] font-bold leading-tight tracking-tight text-gray-900 dark:text-white">Set a new password</h1>
      <p className="mt-1.5 text-sm text-gray-500 dark:text-gray-400">
        If <span className="font-medium text-gray-700 dark:text-gray-300">{challenge.phone}</span> belongs to an operator, a 6-digit code is on its way.
      </p>

      <div className="mt-7 space-y-4">
        <div>
          <label htmlFor="platform-reset-code" className={labelClass}>Reset code</label>
          <input
            id="platform-reset-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={6}
            placeholder="6-digit code"
            className={`${fieldClass} pl-4 tracking-[0.3em]`}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
              setError("");
            }}
            required
          />
        </div>
        <div>
          <label htmlFor="platform-new-password" className={labelClass}>New password</label>
          <PasswordInput
            id="platform-new-password"
            autoComplete="new-password"
            placeholder={`At least ${MIN_OPERATOR_PASSWORD} characters`}
            minLength={MIN_OPERATOR_PASSWORD}
            required
            value={password}
            onChange={(v) => {
              setPassword(v);
              setError("");
            }}
          />
        </div>
        <div>
          <label htmlFor="platform-confirm-password" className={labelClass}>Confirm new password</label>
          <PasswordInput
            id="platform-confirm-password"
            autoComplete="new-password"
            minLength={MIN_OPERATOR_PASSWORD}
            required
            value={confirm}
            onChange={(v) => {
              setConfirm(v);
              setError("");
            }}
          />
        </div>
      </div>

      {alert}

      <button type="submit" disabled={busy || code.length !== 6 || password.length < MIN_OPERATOR_PASSWORD || !confirm} className={submitClass}>
        {busy ? "Saving…" : "Reset password"}
        {!busy && <FiArrowRight className="size-4" />}
      </button>

      <div className="mt-4 flex items-center justify-between text-xs">
        <button type="button" onClick={onCancel} className={linkClass}>Back to sign in</button>
        <button
          type="button"
          onClick={sendCode}
          disabled={busy || wait > 0}
          className="font-semibold text-accent-600 transition hover:text-accent-700 disabled:opacity-60"
        >
          {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
        </button>
      </div>
    </form>
  );
};

export default ForgotPasswordForm;
