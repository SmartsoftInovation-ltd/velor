import { useId } from "react";
import { FiCheck, FiCopy, FiMinus } from "react-icons/fi";
import { QUIET_BUTTON } from "../courierUi";
import DateTimeStamp from "../DateTimeStamp";
import { useCopyCode } from "../hooks/useCopyCode";
import type { WebhookHealthError } from "../types";
import { webhookErrorText } from "./WebhookHealthBanner";

type Props = {
  url: string | null;
  lastWebhookAt: string | null;
  secretsSet: { secret: boolean; integration: boolean };
  /** Pathao Sprint 4: the last webhook that could not be processed (absent on older answers) */
  lastWebhookError?: WebhookHealthError | null;
};

const URL_LABEL = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";

const SecretRow = ({ label, isSet }: { label: string; isSet: boolean }) => (
  <li className="flex items-center gap-2 text-gray-800 dark:text-white/90">
    {isSet ? <FiCheck aria-hidden className="size-4 shrink-0 text-gray-500" /> : <FiMinus aria-hidden className="size-4 shrink-0 text-gray-400" />}
    {`${label} ${isSet ? "set" : "not set"}`}
  </li>
);

/** The callback address the seller pastes into Pathao, and what has reached it so far */
const WebhookPanel = ({ url, lastWebhookAt, secretsSet, lastWebhookError }: Props) => {
  const id = useId();
  const { note, copy } = useCopyCode();
  const errorText = webhookErrorText(lastWebhookError);

  return (
    <section aria-labelledby={`${id}-title`} className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="border-b border-gray-100 px-6 py-5 dark:border-gray-800">
        <h3 id={`${id}-title`} className="text-base font-semibold text-gray-900 dark:text-white/90">Webhook</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">Pathao calls this address when a parcel changes status.</p>
      </div>

      <div className="space-y-5 px-6 py-6">
        <div>
          {url ? (
            <label htmlFor={`${id}-url`} className={URL_LABEL}>Callback URL</label>
          ) : (
            <p id={`${id}-url-label`} className={URL_LABEL}>Callback URL</p>
          )}
          {url ? (
            <div className="flex items-center gap-2">
              <input
                id={`${id}-url`}
                type="text"
                readOnly
                spellCheck={false}
                autoComplete="off"
                value={url}
                onFocus={(e) => e.currentTarget.select()}
                className="h-10 min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 font-mono text-xs text-gray-700 focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-700 dark:bg-white/[0.03] dark:text-gray-300"
              />
              <button type="button" onClick={() => copy(url)} aria-label="Copy callback URL" className={QUIET_BUTTON}>
                {note === "Copied" ? <FiCheck aria-hidden className="size-3.5" /> : <FiCopy aria-hidden className="size-3.5" />}
                Copy
              </button>
            </div>
          ) : (
            <p aria-labelledby={`${id}-url-label`} className="text-sm text-gray-500 dark:text-gray-400">Not available yet. Contact support if this stays empty.</p>
          )}
          <p role="status" aria-live="polite" className="mt-1 min-h-4 text-xs font-medium text-accent-700 dark:text-accent-400">{note}</p>
        </div>

        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <ul className="space-y-1.5">
            <SecretRow label="Secret" isSet={secretsSet.secret} />
            <SecretRow label="Integration secret" isSet={secretsSet.integration} />
          </ul>
          <p className="text-gray-500 dark:text-gray-400">
            Last webhook
            <span className="mt-1 block text-gray-800 dark:text-white/90">
              {lastWebhookAt ? <DateTimeStamp iso={lastWebhookAt} className="text-sm" /> : "None yet"}
            </span>
          </p>
        </div>

        {errorText ? (
          <div className="space-y-1 border-t border-gray-100 pt-4 text-sm text-gray-500 dark:border-gray-800 dark:text-gray-400">
            <p>
              Last failed webhook: <span className="text-gray-800 dark:text-white/90">{errorText}</span>
            </p>
            {lastWebhookError?.at ? <DateTimeStamp iso={lastWebhookError.at} className="text-xs" /> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
};

export default WebhookPanel;
