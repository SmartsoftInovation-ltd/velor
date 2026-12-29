import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FiAlertTriangle, FiCheck, FiCopy, FiKey, FiLink } from "react-icons/fi";
import { courierApi, courierErrorOf } from "./api";
import { QUIET_BUTTON } from "./courierUi";
import DateTimeStamp from "./DateTimeStamp";
import { useCopyCode } from "./hooks/useCopyCode";
import { ck } from "./queryKeys";
import ReturnsModal, { ALERT, FOOT_MAIN, FOOT_QUIET, shortText } from "./returns/returnsUi";
import type { CourierSettingsView, HealthAlert } from "./types";

const ALERT_TEXT: Partial<Record<HealthAlert["code"], string>> = {
  WEBHOOK_UNSIGNED: "Steadfast's last webhooks failed the signature check. Generate a new token and paste it into Steadfast.",
  WEBHOOK_SILENT: "No signed webhooks for 24 hours. Polling keeps statuses current.",
};

const STEPS = [
  "Generate a token below and copy it. It is shown once.",
  "In your Steadfast merchant panel, open the webhook (callback) settings.",
  "Paste the callback URL, and the token as the auth (bearer) token.",
  "Save. Steadfast keeps one callback URL per account, so saving ours replaces any URL already there.",
];

const when = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
    : null;
};

type Rotation = { token: string; previousValidUntil: string | null };

/**
 * The new token lives in this dialog's state only: not in the query cache, not in storage, not in
 * a mutation result. Closing the dialog unmounts it and the token is gone for good.
 */
function RotateDialog({ onClose, onRotated }: { onClose: () => void; onRotated: () => void }) {
  const [rotation, setRotation] = useState<Rotation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const { note, copy } = useCopyCode();

  const generate = async () => {
    if (inFlight.current) return; // a double click must not rotate twice
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      setRotation(await courierApi.rotateWebhookToken());
      onRotated();
    } catch (e) {
      setError(shortText(courierErrorOf(e).message || "Could not generate a token. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  // Closing while the request runs would lose the only copy of the token
  const close = () => { if (!inFlight.current) onClose(); };
  const until = when(rotation?.previousValidUntil);

  return (
    // While the token shows, only Done closes: a stray Esc or backdrop click would lose the only
    // copy, and a second rotation would then end the token Steadfast still uses (final M2)
    <ReturnsModal
      title={rotation ? "Your new webhook token" : "Generate a new webhook token?"}
      onClose={close}
      view={rotation ? "token" : "confirm"}
      dismissible={!rotation}
    >
      {rotation ? (
        <>
          <div>
            <label htmlFor="new-webhook-token" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">New webhook token</label>
            <input
              id="new-webhook-token"
              type="text"
              readOnly
              autoComplete="off"
              spellCheck={false}
              value={rotation.token}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 font-mono text-xs text-gray-800 focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
            />
            <p className="mt-1.5 text-sm font-medium text-warning-700 dark:text-warning-400">You won't see this token again.</p>
          </div>
          <p role="status" aria-live="polite" className="min-h-4 text-xs font-medium text-accent-700 dark:text-accent-400">{note}</p>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Paste it into Steadfast now.{until ? ` The old token keeps working until ${until}.` : ""}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => copy(rotation.token)} aria-label="Copy token" className={FOOT_QUIET}>
              {note === "Copied" ? <FiCheck aria-hidden className="size-4" /> : <FiCopy aria-hidden className="size-4" />}
              Copy
            </button>
            <button type="button" onClick={onClose} className={FOOT_MAIN}>Done</button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            The old token keeps working for 48 hours. Paste the new one into Steadfast now.
          </p>
          {error ? <p role="alert" className={ALERT}>{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={busy} className={FOOT_QUIET}>Cancel</button>
            <button type="button" onClick={generate} disabled={busy} className={FOOT_MAIN}>
              {busy ? "Generating…" : "Generate token"}
            </button>
          </div>
        </>
      )}
    </ReturnsModal>
  );
}

interface Props {
  view: CourierSettingsView;
  /** courier-merchant:edit */
  canEdit: boolean;
}

/** The address and token the seller pastes into Steadfast, and how the webhooks are doing */
const WebhookPanel = ({ view, canEdit }: Props) => {
  const queryClient = useQueryClient();
  const [rotating, setRotating] = useState(false);
  const { note, copy } = useCopyCode();
  const { webhookUrl, webhookToken, health } = view;
  const alerts = (health.alerts ?? []).filter((a) => ALERT_TEXT[a.code]);

  return (
    <section aria-labelledby="webhook-panel-title" className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex items-start gap-3 border-b border-gray-100 px-6 py-5 dark:border-gray-800">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-lg text-gray-600 dark:bg-white/5 dark:text-gray-300">
          <FiLink aria-hidden />
        </span>
        <div>
          <h3 id="webhook-panel-title" className="text-base font-semibold text-gray-900 dark:text-white/90">Webhook</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">Steadfast calls this address when a parcel changes status.</p>
        </div>
      </div>

      <div className="space-y-5 px-6 py-6">
        <div aria-live="polite">
          {alerts.map((a) => (
            <p key={a.code} className="mb-2 flex items-start gap-2.5 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300">
              <FiAlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
              {ALERT_TEXT[a.code]}
            </p>
          ))}
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">Callback URL</p>
          {webhookUrl ? (
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg bg-gray-50 px-3 py-2.5 font-mono text-xs text-gray-700 dark:bg-white/[0.03] dark:text-gray-300">{webhookUrl}</code>
              <button type="button" onClick={() => copy(webhookUrl)} aria-label="Copy callback URL" className={QUIET_BUTTON}>
                {note === "Copied" ? <FiCheck aria-hidden className="size-3.5" /> : <FiCopy aria-hidden className="size-3.5" />}
                Copy
              </button>
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">Not available yet. Contact support if this stays empty.</p>
          )}
          <p role="status" aria-live="polite" className="mt-1 min-h-4 text-xs font-medium text-accent-700 dark:text-accent-400">{note}</p>
        </div>

        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-gray-500 dark:text-gray-400">Token</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-3">
              <span className="font-mono text-gray-800 dark:text-white/90">{webhookToken.isSet ? `Set (…${webhookToken.last4})` : "Not set"}</span>
              {canEdit ? (
                <button type="button" onClick={() => setRotating(true)} className={QUIET_BUTTON}>
                  <FiKey aria-hidden className="size-3.5" />
                  Generate token
                </button>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-gray-500 dark:text-gray-400">Last signed webhook</dt>
            <dd className="mt-1 text-gray-800 dark:text-white/90">
              {health.lastSignedWebhookAt ? <DateTimeStamp iso={health.lastSignedWebhookAt} className="text-sm" /> : "None yet"}
            </dd>
          </div>
        </dl>

        <div>
          <p className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Set it up in Steadfast</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-300">
            {STEPS.map((step) => <li key={step}>{step}</li>)}
          </ol>
        </div>
      </div>

      {rotating ? (
        <RotateDialog onClose={() => setRotating(false)} onRotated={() => queryClient.invalidateQueries({ queryKey: ck.settings() })} />
      ) : null}
    </section>
  );
};

export default WebhookPanel;
