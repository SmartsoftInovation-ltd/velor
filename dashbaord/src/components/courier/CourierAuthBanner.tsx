import { useEffect, useReducer } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import moment from "moment";
import { usePermission } from "../../hooks/usePermission";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import type { CourierHealth } from "./types";

type Notice = { tone: "warning" | "danger"; title: string; text: string };

const TONE = {
  warning: "border-warning-500 bg-warning-50 text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300",
  danger: "border-error-500 bg-error-50 text-error-800 dark:border-error-500/30 dark:bg-error-500/15 dark:text-error-300",
};

const lockedUntil = (h: CourierHealth): string | null =>
  h.pauseReason === "lockout" && h.pausedUntil && new Date(h.pausedUntil).getTime() > Date.now() ? h.pausedUntil : null;

// First match wins: the most blocking state is the one the seller sees
const noticeOf = (h: CourierHealth): Notice | null => {
  if (h.providerSuspended)
    return { tone: "warning", title: "Steadfast paused", text: `Steadfast has paused its service: ${h.providerSuspended}` };
  if (h.authStatus === "failed")
    return { tone: "danger", title: "API keys rejected", text: "Steadfast rejected the API keys. Bookings are paused." };
  const until = lockedUntil(h);
  if (until)
    return { tone: "warning", title: "Bookings locked", text: `Steadfast locked bookings until ${moment(until).format("hh:mm A")} after too many requests.` };
  if (h.authStatus === "restricted")
    return { tone: "warning", title: "Account restricted", text: "Steadfast has restricted this account (KYC). Finish verification in the Steadfast portal." };
  return null;
};

/** Steadfast health on the courier list pages. The socket patches the settings cache, so this follows it live. */
const CourierAuthBanner = () => {
  const canView = usePermission("courier-merchant", "view");
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const { data } = useQuery({ queryKey: ck.settings(), queryFn: courierApi.settings, staleTime: 60000, enabled: canView });

  const health = canView ? data?.health : undefined;
  const until = health ? lockedUntil(health) : null;

  // Drop the lock-out notice the moment it ends
  useEffect(() => {
    if (!until) return;
    const timer = setTimeout(rerender, Math.max(0, new Date(until).getTime() - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [until]);

  const notice = health ? noticeOf(health) : null;
  if (!notice) return null;

  return (
    <div
      role={notice.tone === "danger" ? "alert" : "status"}
      className={`mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm ${TONE[notice.tone]}`}
    >
      <p>
        <span className="font-semibold">{notice.title}. </span>
        {notice.text}
      </p>
      <Link
        to="/courier/settings"
        className="shine shrink-0 rounded font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
      >
        Go to settings
      </Link>
    </div>
  );
};

export default CourierAuthBanner;
