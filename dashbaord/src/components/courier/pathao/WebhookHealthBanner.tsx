import { Link } from "react-router";
import moment from "moment";
import type { CourierHealth, WebhookHealthError } from "../types";

export type WebhookNotice = { kind: "rejected" | "failed" | "silent" | "never"; text: string; detail: string | null };

type Health = Pick<CourierHealth, "lastWebhookAt" | "lastSignedWebhookAt" | "alerts"> & Partial<CourierHealth>;

const TONE = "border-warning-500 bg-warning-50 text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300";

/** The last webhook that could not be processed, as one line */
export const webhookErrorText = (e: WebhookHealthError | null | undefined): string | null => {
  if (!e) return null;
  return (typeof e.message === "string" && e.message.trim()) || (typeof e.code === "string" && e.code) || null;
};

const ago = (iso: string | null | undefined): string | null => {
  const m = iso ? moment(iso) : null;
  return m && m.isValid() ? m.fromNow() : null;
};

/**
 * What is wrong with the courier's webhooks, first match wins: unsigned deliveries (WEBHOOK_UNSIGNED: the secrets
 * do not match), the last webhook not processed (lastWebhookError, cleared by the next good one), silence
 * (WEBHOOK_SILENT), then (only where `includeNever`, the settings page) none received at all. The server decides
 * silence: a quiet store with nothing in transit gets no webhooks, so the client never guesses it from lastWebhookAt.
 */
export const webhookNoticeOf = (h: Health, courier: string, { includeNever = false } = {}): WebhookNotice | null => {
  const alerts = h.alerts ?? [];
  const lastError = webhookErrorText(h.lastWebhookError);
  if (alerts.some((a) => a.code === "WEBHOOK_UNSIGNED")) {
    return {
      kind: "rejected",
      text: `${courier} webhooks are being rejected, so updates are missing. Check that the webhook secrets match ${courier}.`,
      detail: null,
    };
  }
  if (lastError) {
    const at = ago(h.lastWebhookError?.at);
    return {
      kind: "failed",
      text: `The last ${courier} update could not be processed, so a parcel may show an old status.`,
      detail: at ? `${lastError} (${at})` : lastError,
    };
  }
  if (alerts.some((a) => a.code === "WEBHOOK_SILENT")) {
    const last = ago(h.lastWebhookAt);
    return {
      kind: "silent",
      text: `No ${courier} updates for 24 h, so tracking may be out of date. Check the webhook settings.`,
      detail: last ? `Last webhook ${last}` : null,
    };
  }
  if (includeNever && !h.lastWebhookAt) {
    return {
      kind: "never",
      text: `No webhook from ${courier} yet. Paste the callback URL in ${courier}, then press TEST for each event.`,
      detail: null,
    };
  }
  return null;
};

type Props = { health: Health | null | undefined; courier: string; includeNever?: boolean; settingsLink?: boolean; className?: string };

/** One-sentence webhook warning, styled like the courier health banner */
const WebhookHealthBanner = ({ health, courier, includeNever, settingsLink, className = "mb-4" }: Props) => {
  const notice = health ? webhookNoticeOf(health, courier, { includeNever }) : null;
  if (!notice) return null;
  return (
    <div role="status" className={`${className} flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm ${TONE}`}>
      <div className="min-w-0 space-y-0.5">
        <p>{notice.text}</p>
        {notice.detail ? <p className="text-xs opacity-80">{notice.detail}</p> : null}
      </div>
      {settingsLink ? (
        <Link
          to="/courier/settings"
          className="shine shrink-0 rounded font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
        >
          Go to settings
        </Link>
      ) : null}
    </div>
  );
};

export default WebhookHealthBanner;
