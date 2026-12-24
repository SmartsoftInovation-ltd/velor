import { useId } from "react";
import { FiCheck, FiCopy } from "react-icons/fi";
import { QUIET_BUTTON } from "../courierUi";
import { useCopyCode } from "../hooks/useCopyCode";
import type { ApiLog, WebhookLog } from "../types";

export const OWNER_ONLY_BODY = "Only the store owner can see webhook bodies.";

export const isWebhookLog = (log: ApiLog | WebhookLog): log is WebhookLog => "receivedAt" in log;

/** What a row's View opens: the redacted request and response, or the masked webhook body. */
export const logPayload = (log: ApiLog | WebhookLog): unknown =>
  isWebhookLog(log) ? log.body : { request: log.request, response: log.response };

export const logJson = (value: unknown): string => {
  try {
    return JSON.stringify(value, null, 2) ?? "null";
  } catch {
    return "Could not show this entry.";
  }
};

/** Short label for a row and its View button: the operation, or the webhook's event */
export const logTitle = (log: ApiLog | WebhookLog): string =>
  isWebhookLog(log) ? log.parsed.notificationType ?? "webhook" : log.operation;

export const logAriaLabel = (log: ApiLog | WebhookLog): string =>
  isWebhookLog(log) ? `View ${logTitle(log)} webhook` : `View ${log.operation} call`;

export const webhookAuthLabel = (log: WebhookLog): string => (log.authOk === false ? "Rejected" : log.authOk ? "Signed" : "—");

/**
 * The read-only JSON of one log entry with a Copy button. The server already redacted it; this
 * only shows it. A webhook with no body means the viewer is not the owner role.
 */
export function LogBody({ log }: { log: ApiLog | WebhookLog }) {
  const { note, copy } = useCopyCode();
  const preId = useId();
  const payload = logPayload(log);
  if (payload === null || payload === undefined) {
    return <p className="rounded-lg bg-gray-50 px-3 py-3 text-sm text-gray-600 dark:bg-white/5 dark:text-gray-300">{OWNER_ONLY_BODY}</p>;
  }
  const text = logJson(payload);
  return (
    <div className="space-y-2">
      <pre
        id={preId}
        data-testid="log-json"
        tabIndex={0}
        aria-label="Redacted JSON"
        className="max-h-[50vh] overflow-auto rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs leading-relaxed text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200"
      >
        {text}
      </pre>
      <div className="flex items-center justify-between gap-3">
        <p role="status" aria-live="polite" className="min-h-4 text-xs font-medium text-accent-700 dark:text-accent-400">{note}</p>
        <button type="button" onClick={() => copy(text)} className={QUIET_BUTTON}>
          {note === "Copied" ? <FiCheck aria-hidden className="size-3.5" /> : <FiCopy aria-hidden className="size-3.5" />}
          Copy
        </button>
      </div>
    </div>
  );
}
