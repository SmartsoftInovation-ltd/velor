import { useEffect, useReducer, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import moment from "moment";
import { usePermission } from "../../hooks/usePermission";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import WebhookHealthBanner from "./pathao/WebhookHealthBanner";
import type { CourierHealth, HealthAlert } from "./types";

// One sentence, no title: the banner says what is wrong and, when the seller can fix it, where
type Notice = { tone: "warning" | "danger"; text: ReactNode; fix?: boolean };

const TONE = {
  warning: "border-warning-500 bg-warning-50 text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300",
  danger: "border-error-500 bg-error-50 text-error-800 dark:border-error-500/30 dark:bg-error-500/15 dark:text-error-300",
};

const lockedUntil = (h: CourierHealth): string | null =>
  h.pauseReason === "lockout" && h.pausedUntil && new Date(h.pausedUntil).getTime() > Date.now() ? h.pausedUntil : null;

// The webhook alerts (WEBHOOK_UNSIGNED, WEBHOOK_SILENT) belong to the Settings page, not here
const ALERT_TEXT: Partial<Record<HealthAlert["code"], string>> = {
  NO_SUCCESS_2H: "No answer from Steadfast for 2 hours, so tracking may be out of date.",
  BULK_FAILURE_RATE: "Many orders in the last bulk booking failed, so check Needs Attention.",
  UNKNOWN_BOOKING_24H: "A Pathao booking has been unconfirmed for over 24 hours, so resolve it in Needs Attention.",
};

// Steadfast's own words are not ours to bound; the banner shows the first 160 characters and the whole text on hover
const QUOTE_MAX = 160;
const quoted = (text: string) => (
  text.length > QUOTE_MAX ? <span title={text}>{`${text.slice(0, QUOTE_MAX)}\u2026`}</span> : text
);

// First match wins: the most blocking state is the one the seller sees; alerts only when nothing blocks
const noticeOf = (h: CourierHealth): Notice | null => {
  if (h.providerSuspended)
    return { tone: "warning", text: <>Steadfast has paused bookings: "{quoted(h.providerSuspended)}". We'll retry automatically.</> };
  if (h.authStatus === "failed")
    return { tone: "danger", text: "Steadfast rejected your API keys, so bookings and tracking are paused.", fix: true };
  const until = lockedUntil(h);
  if (until)
    return { tone: "warning", text: `Steadfast blocked these keys after too many failed attempts, and booking resumes at ${moment(until).format("hh:mm A")}.` };
  if (h.authStatus === "restricted")
    return { tone: "warning", text: "Steadfast has restricted this account; finish KYC in the Steadfast portal, then test again.", fix: true };
  const alert = (h.alerts ?? []).find((a) => ALERT_TEXT[a.code]);
  return alert ? { tone: "warning", text: ALERT_TEXT[alert.code]! } : null;
};

/**
 * Pathao's webhook health on the courier pages: Pathao updates arrive only by webhook, so rejected or silent
 * deliveries mean stale tracking. Read only while Pathao is connected; the health answer must name Pathao.
 */
const PathaoWebhookNotice = ({ canFix }: { canFix: boolean }) => {
  const { data: couriers } = useQuery({ queryKey: ck.couriers(), queryFn: courierApi.couriers, staleTime: 5 * 60_000 });
  const connected = Boolean(couriers?.some((c) => c.provider === "pathao"));
  const { data } = useQuery({
    queryKey: ck.health("pathao"),
    queryFn: () => courierApi.courierHealth("pathao"),
    staleTime: 60000,
    enabled: connected,
  });
  if (!connected) return null;
  return <WebhookHealthBanner health={data} courier="Pathao" settingsLink={canFix} />;
};

/**
 * Steadfast health on the courier pages. Booking staff can read it (courier-delivery:view); only
 * people who manage the connection get the settings link. The socket patches the same cache, so it follows live.
 */
const CourierAuthBanner = () => {
  const canRead = usePermission("courier-delivery", "view");
  const canFix = usePermission("courier-merchant", "view");
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const { data } = useQuery({ queryKey: ck.health(), queryFn: courierApi.health, staleTime: 60000, enabled: canRead });

  const health = canRead ? data : undefined;
  const until = health ? lockedUntil(health) : null;

  // Drop the lock-out notice the moment it ends
  useEffect(() => {
    if (!until) return;
    const timer = setTimeout(rerender, Math.max(0, new Date(until).getTime() - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [until]);

  const notice = health ? noticeOf(health) : null;
  const pathao = canRead ? <PathaoWebhookNotice canFix={canFix} /> : null;
  if (!notice) return pathao;

  return (
    <>
      <div
        role={notice.tone === "danger" ? "alert" : "status"}
        className={`mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm ${TONE[notice.tone]}`}
      >
        <p>{notice.text}</p>
        {notice.fix && canFix ? (
          <Link
            to="/courier/settings"
            className="shine shrink-0 rounded font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
          >
            Go to settings
          </Link>
        ) : null}
      </div>
      {pathao}
    </>
  );
};

export default CourierAuthBanner;
