import { useId, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { FiActivity, FiAlertTriangle, FiEye, FiList, FiRefreshCw } from "react-icons/fi";
import DateTimeStamp from "../../components/courier/DateTimeStamp";
import { isWebhookLog, LogBody, logAriaLabel, logTitle, webhookAuthLabel } from "../../components/courier/logs/logView";
import type { ApiLog, CourierHealth, HealthAlert, Paged, WebhookLog } from "../../components/courier/types";
import { errorMessage } from "../../platform/api";
import { tenantCourierApi } from "../../platform/endpoints";
import { cardClass, Chip, Modal, secondaryButtonClass } from "./ui";

const ALERT_TEXT: Record<HealthAlert["code"], string> = {
  NO_SUCCESS_2H: "No answer from Steadfast for 2 hours, so tracking may be out of date.",
  BULK_FAILURE_RATE: "Many orders in the last bulk booking failed.",
  WEBHOOK_UNSIGNED: "Steadfast's last webhooks failed the signature check, so generate a new token and paste it into Steadfast.",
  WEBHOOK_SILENT: "No signed webhooks for 24 hours, so polling is keeping statuses current.",
  UNKNOWN_BOOKING_24H: "A Pathao booking has been unconfirmed for over 24 hours, so staff need to check the Pathao portal.",
};

const AUTH_LABEL: Record<CourierHealth["authStatus"], string> = {
  ok: "Connected", failed: "Auth failed", restricted: "Restricted (KYC)", unknown: "Not tested yet",
};

const PAGE_SIZE = 20;

const Failure = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-error-600 dark:text-error-400">
    <span>{message}</span>
    <button type="button" onClick={onRetry} className={`${secondaryButtonClass} h-9`}>
      <FiRefreshCw aria-hidden className="size-3.5" />
      Try again
    </button>
  </div>
);

const Stat = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="rounded-xl bg-gray-50 px-4 py-3 dark:bg-white/[0.03]">
    <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
    <dd className="mt-1 text-sm font-semibold tabular-nums text-gray-900 dark:text-white/90">{children}</dd>
  </div>
);

const Stamp = ({ iso }: { iso: string | null }) => (iso ? <DateTimeStamp iso={iso} className="text-sm" /> : <span className="font-normal text-gray-400">None</span>);

const HealthPanel = ({ tenantId }: { tenantId: string }) => {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["platform", "courier-health", tenantId],
    queryFn: () => tenantCourierApi.health(tenantId),
  });

  return (
    <section aria-labelledby="courier-health-title" className={`${cardClass} p-6`}>
      <div className="mb-5 flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-50 text-lg text-accent-600 dark:bg-accent-500/15 dark:text-accent-400">
          <FiActivity aria-hidden />
        </span>
        <div>
          <h2 id="courier-health-title" className="text-base font-semibold text-gray-900 dark:text-white/90">Steadfast health</h2>
          <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">The seller's connection, webhooks and shipments right now.</p>
        </div>
      </div>

      {isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading Steadfast health" className="h-40 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
      ) : isError ? (
        <Failure message={errorMessage(error) || "Could not load the Steadfast health."} onRetry={() => refetch()} />
      ) : (
        <div className="space-y-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={data.health.authStatus === "ok" ? "green" : "gray"}>{AUTH_LABEL[data.health.authStatus]}</Chip>
            <Chip tone={data.courierV2 ? "green" : "gray"}>{data.courierV2 ? "courierV2 on" : "courierV2 off"}</Chip>
            <Chip tone={data.enabled ? "green" : "gray"}>{data.enabled ? "Enabled" : "Disabled"}</Chip>
          </div>

          {data.health.providerSuspended ? (
            <p className="text-sm text-error-600 dark:text-error-400"><span className="font-medium">Provider suspended: </span>{data.health.providerSuspended}</p>
          ) : null}

          {data.health.alerts.length ? (
            <ul className="space-y-2">
              {data.health.alerts.map((a) => (
                <li key={a.code} className="flex items-start gap-2.5 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300">
                  <FiAlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {ALERT_TEXT[a.code] ?? a.code}
                </li>
              ))}
            </ul>
          ) : null}

          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Paused until">{data.health.pausedUntil ? <Stamp iso={data.health.pausedUntil} /> : <span className="font-normal text-gray-400">Not paused</span>}</Stat>
            <Stat label="Last poll"><Stamp iso={data.lastPollAt} /></Stat>
            <Stat label="Last webhook"><Stamp iso={data.webhook.lastWebhookAt} /></Stat>
            <Stat label="Last signed webhook"><Stamp iso={data.webhook.lastSignedWebhookAt} /></Stat>
            <Stat label="Rejected in 24 h">{data.webhook.rejected24h}</Stat>
            <Stat label="Active shipments">{data.counts.active}</Stat>
            <Stat label="Needs attention">{data.counts.attention}</Stat>
            <Stat label="Unknown booking">{data.counts.unknownBooking}</Stat>
          </dl>
        </div>
      )}
    </section>
  );
};

const LogsPanel = ({ tenantId }: { tenantId: string }) => {
  const [type, setType] = useState<"api" | "webhook">("api");
  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const tabId = (key: string) => `${baseId}-tab-${key}`;
  const [viewing, setViewing] = useState<ApiLog | WebhookLog | null>(null);
  const { data, isPending, isError, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["platform", "courier-logs", tenantId, type],
    queryFn: ({ pageParam }) => tenantCourierApi.logs(tenantId, { type, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: Paged<ApiLog | WebhookLog>) => last.nextCursor ?? undefined,
  });
  const rows = data?.pages.flatMap((p) => p.items) ?? [];
  const cell = "px-3 py-2.5 text-sm text-gray-700 dark:text-gray-300";

  return (
    <section aria-labelledby="courier-logs-title" className={`${cardClass} p-6`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-lg text-gray-600 dark:bg-white/5 dark:text-gray-300"><FiList aria-hidden /></span>
          <div>
            <h2 id="courier-logs-title" className="text-base font-semibold text-gray-900 dark:text-white/90">Courier logs</h2>
            <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">Newest first. Bodies are masked.</p>
          </div>
        </div>
        <div role="tablist" aria-label="Log type" className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-white/5">
          {(["api", "webhook"] as const).map((key) => (
            <button
              key={key}
              id={tabId(key)}
              type="button"
              role="tab"
              aria-selected={type === key}
              aria-controls={panelId}
              onClick={() => setType(key)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${type === key ? "bg-white text-gray-900 shadow-theme-xs dark:bg-gray-900 dark:text-white" : "text-gray-500 hover:text-gray-800 dark:text-gray-400"}`}
            >
              {key === "api" ? "API calls" : "Webhooks"}
            </button>
          ))}
        </div>
      </div>

      <div role="tabpanel" id={panelId} aria-labelledby={tabId(type)}>
      {isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading logs" className="h-24 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
      ) : isError ? (
        <Failure message={errorMessage(error) || "Could not load the logs."} onRetry={() => refetch()} />
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">No calls yet</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left">
            <caption className="sr-only">{type === "api" ? "API calls to Steadfast" : "Webhooks from Steadfast"}</caption>
            <thead>
              <tr className="border-b border-gray-100 text-xs font-semibold text-gray-500 dark:border-gray-800 dark:text-gray-400">
                <th scope="col" className="px-3 py-2">{type === "api" ? "Time" : "Received"}</th>
                <th scope="col" className="px-3 py-2">{type === "api" ? "Operation" : "Event"}</th>
                <th scope="col" className="px-3 py-2">{type === "api" ? "Status" : "Auth"}</th>
                <th scope="col" className="px-3 py-2">{type === "api" ? "ms" : "Result"}</th>
                <th scope="col" className="px-3 py-2">Shipment</th>
                <th scope="col" className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {rows.map((log) => (
                <tr key={log.id}>
                  <td className={cell}><DateTimeStamp iso={isWebhookLog(log) ? log.receivedAt : log.createdAt} className="text-xs font-semibold" /></td>
                  <td className={`${cell} font-mono`}>{isWebhookLog(log) ? log.parsed.notificationType ?? "—" : log.operation}</td>
                  <td className={cell}>{isWebhookLog(log) ? webhookAuthLabel(log) : log.httpStatus ?? (log.ok ? "OK" : "Failed")}</td>
                  <td className={`${cell} tabular-nums`}>{isWebhookLog(log) ? log.result ?? "—" : log.durationMs ?? "—"}</td>
                  <td className={`${cell} font-mono`}>{(isWebhookLog(log) ? log.parsed.invoice : log.invoice) ?? "—"}</td>
                  <td className={`${cell} text-right`}>
                    <button
                      type="button"
                      aria-label={logAriaLabel(log)}
                      onClick={() => setViewing(log)}
                      className="inline-flex h-9 items-center gap-1.5 rounded border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-600 transition hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
                    >
                      <FiEye aria-hidden className="size-3.5" />
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>

      {hasNextPage ? (
        <div className="mt-4 flex justify-center">
          <button type="button" onClick={() => fetchNextPage()} disabled={isFetchingNextPage} className={secondaryButtonClass}>
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}

      {viewing ? (
        <Modal
          title={isWebhookLog(viewing) ? `Webhook · ${logTitle(viewing)}` : `API call · ${viewing.operation}`}
          description="Masked: personal details and credentials are hidden."
          onClose={() => setViewing(null)}
          width="max-w-2xl"
        >
          <LogBody log={viewing} />
        </Modal>
      ) : null}
    </section>
  );
};

/** Integrations tab: one seller's Steadfast health (P1) and recent integration logs (P2) */
export default function CourierHealthCard({ tenantId }: { tenantId: string }) {
  return (
    <div className="space-y-5">
      <HealthPanel tenantId={tenantId} />
      <LogsPanel tenantId={tenantId} />
    </div>
  );
}
