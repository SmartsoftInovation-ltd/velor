import { Link } from "react-router";
import moment from "moment";
import type { CourierHealth, WebhookHealthError } from "../types";

export type WebhookNotice = { kind: "rejected" | "silent" | "never"; text: string; detail: string | null };

type Health = Pick<CourierHealth, "lastWebhookAt" | "lastSignedWebhookAt" | "alerts"> & Partial<CourierHealth>;

const TONE = "border-warning-500 bg-warning-50 text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300";

/** The last rejected delivery as one line; the server may send an object or plain text */
export const webhookErrorText = (e: WebhookHealthError | string | null | undefined): string | null => {
  if (!e) return null;
  if (typeof e === "string") return e.trim() || null;
  return (typeof e.message === "string" && e.message.trim()) || (typeof e.code === "string" && e.code) || null;
};

const ago = (iso: string | null | undefined): string | null => {
  const m = iso ? moment(iso) : null;
  return m && m.isValid() ? m.fromNow() : null;
};

/**
 * What is wrong with the courier's webhooks, first match wins:
 * rejected deliveries (signature or secret failures), then silence by the server's verdict, then (only where
 * `includeNever`, the settings page) none received at all. The server decides silence: a quiet store with
 * nothing in transit gets no webhooks, so the client never guesses it from lastWebhookAt alone.
 */
export const webhookNoticeOf = (h: Health, courier: string, { includeNever = false } = {}): WebhookNotice | null => {
  const alerts = h.alerts ?? [];
  const rejected = typeof h.rejected24h === "number" && h.rejected24h > 0 ? h.rejected24h : 0;
  const lastError = webhookErrorText(h.lastWebhookError);
  if (rejected || alerts.some((a) => a.code === "WEBHOOK_UNSIGNED")) {
    const count = rejected ? ` (${rejected} in the last 24 h)` : "";
    return {
      kind: "rejected",
      text: `${courier} webhooks are being rejected${count}, so updates are missing. Check that the webhook secrets match ${courier}.`,
      detail: lastError,
    };
  }
  if (h.webhookHealthy === false || alerts.some((a) => a.code === "WEBHOOK_SILENT")) {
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
