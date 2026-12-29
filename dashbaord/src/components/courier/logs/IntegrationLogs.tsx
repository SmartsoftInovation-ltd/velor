import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { FaSync } from "react-icons/fa";
import { FiEye, FiInbox } from "react-icons/fi";
import { getApiErrorMessage } from "../../../utils/apiError";
import useIsMobile from "../../../hooks/useIsMobile";
import useDebounce from "../../../hooks/useDebounce";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import OrderDateFilter from "../../tables/OrderTable/OrderDateFilter";
import { dateRangeParams, type DateRange } from "../../tables/OrderTable/orderDates";
import { courierApi } from "../api";
import DateTimeStamp from "../DateTimeStamp";
import { ck } from "../queryKeys";
import ReturnsModal from "../returns/returnsUi";
import { PILL, TONE_CLASSES, type Tone } from "../shipmentMeta";
import type { ApiLog, LogsQuery, Paged, WebhookLog } from "../types";
import { isWebhookLog, LogBody, logAriaLabel, logTitle, webhookAuthLabel } from "./logView";

const PAGE_SIZE = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const TABS = [
  { key: "api", label: "API calls", empty: "No calls yet", hint: "Every call we make to Steadfast on your behalf is listed here." },
  { key: "webhook", label: "Webhooks", empty: "No webhooks yet", hint: "Steadfast's status updates are listed here when they arrive." },
] as const;

// Row actions (action-buttons skill): view is the neutral soft button, 4 px radius
const VIEW = "shine inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-600 transition-[background-color,color,transform] hover:bg-gray-50 hover:text-gray-900 active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 max-md:h-11 max-md:px-4 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5";
const API_GRID = "grid grid-cols-[minmax(7.5rem,9rem)_minmax(0,1fr)_minmax(5rem,6rem)_minmax(4rem,5rem)_minmax(0,9rem)_auto] items-center gap-4";
const HOOK_GRID = "grid grid-cols-[minmax(7.5rem,9rem)_minmax(0,1fr)_minmax(5rem,6rem)_minmax(0,9rem)_minmax(0,9rem)_auto] items-center gap-4";
const MONO = "truncate font-mono text-sm text-gray-800 dark:text-white/90";
const DASH = <span className="text-sm text-gray-400">—</span>;

const Pill = ({ tone, children }: { tone: Tone; children: string }) => (
  <span className={`${PILL} ${TONE_CLASSES[tone].pill}`}>
    <span aria-hidden="true" className={`size-1.5 rounded-full ${TONE_CLASSES[tone].dot}`} />
    {children}
  </span>
);

const apiStatus = (log: ApiLog) => <Pill tone={log.ok ? "success" : "danger"}>{String(log.httpStatus ?? (log.ok ? "OK" : log.errorCode ?? "Failed"))}</Pill>;
const hookAuth = (log: WebhookLog) =>
  log.authOk === null ? DASH : <Pill tone={log.authOk ? "success" : "danger"}>{webhookAuthLabel(log)}</Pill>;
const shipmentOf = (log: ApiLog | WebhookLog) => (isWebhookLog(log) ? log.parsed.invoice : log.invoice);

/** Steadfast API calls and webhook deliveries for this store, newest first, JSON redacted by the server */
export default function IntegrationLogs() {
  const isMobile = useIsMobile();
  const baseId = useId();
  const [params, setParams] = useSearchParams();

  const tab = TABS.find((t) => t.key === params.get("type")) ?? TABS[0];
  const failedOnly = params.get("failed") === "1";
  const fromParam = params.get("from") ?? "";
  const toParam = params.get("to") ?? "";
  const dates: DateRange = useMemo(
    () => ({ from: DAY.test(fromParam) ? fromParam : "", to: DAY.test(toParam) ? toParam : "" }),
    [fromParam, toParam],
  );
  const update = (patch: Record<string, string>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });

  const [shipmentText, setShipmentText] = useState("");
  const shipmentId = useDebounce(shipmentText.trim(), 400);
  const filtered = Boolean(failedOnly || shipmentId || dates.from || dates.to);

  const query = useMemo<LogsQuery>(
    () => ({ type: tab.key, ...(failedOnly && { ok: false }), ...dateRangeParams(dates), ...(shipmentId && { shipmentId }) }),
    [tab.key, failedOnly, dates, shipmentId],
  );
  const {
    data, isPending, isError, error, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ck.logs(query),
    queryFn: ({ pageParam }) => courierApi.logs({ ...query, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: Paged<ApiLog | WebhookLog>) => last.nextCursor ?? undefined,
    staleTime: 15_000,
  });
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);

  // Tabs: roving tabIndex; arrows move focus and select (a pick is one fetch)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = TABS.indexOf(tab);
  const [focusIndex, setFocusIndex] = useState(selectedIndex);
  useEffect(() => setFocusIndex(selectedIndex), [selectedIndex]);
  const panelId = `${baseId}-panel`;
  const tabId = (key: string) => `${baseId}-tab-${key}`;
  const select = (index: number) => update({ type: TABS[index].key === "api" ? "" : TABS[index].key });
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = TABS.length - 1;
    const move = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    setFocusIndex(move);
    tabRefs.current[move]?.focus();
    select(move);
  };

  const [viewing, setViewing] = useState<ApiLog | WebhookLog | null>(null);

  const viewButton = (log: ApiLog | WebhookLog) => (
    <button type="button" className={VIEW} aria-label={logAriaLabel(log)} onClick={() => setViewing(log)}>
      <FiEye aria-hidden="true" className="size-3.5" />
      View
    </button>
  );

  const card = (log: ApiLog | WebhookLog) => (
    <article aria-label={isWebhookLog(log) ? `${logTitle(log)} webhook` : `${log.operation} call`} className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className={MONO}>{logTitle(log)}</p>
        {isWebhookLog(log) ? hookAuth(log) : apiStatus(log)}
      </div>
      <div className="flex items-end justify-between gap-3 text-sm text-gray-600 dark:text-gray-400">
        <span className="min-w-0 truncate">
          {isWebhookLog(log) ? log.result ?? "—" : log.durationMs === null ? "—" : `${log.durationMs} ms`}
          {" · "}
          {shipmentOf(log) ?? "No shipment"}
        </span>
        <DateTimeStamp iso={isWebhookLog(log) ? log.receivedAt : log.createdAt} className="text-right text-xs" />
      </div>
      <div className="flex justify-end border-t border-gray-100 pt-3 dark:border-white/[0.05]">{viewButton(log)}</div>
    </article>
  );

  const head = "border-b border-gray-100 px-4 py-2.5 text-xs font-semibold text-gray-500 dark:border-white/[0.05] dark:text-gray-400";
  const table = (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div role="table" aria-label="Integration logs" className="min-w-[52rem]">
        {tab.key === "api" ? (
          <div role="row" className={`${API_GRID} ${head}`}>
            <span role="columnheader">Time</span><span role="columnheader">Operation</span><span role="columnheader">Status</span>
            <span role="columnheader">Duration</span><span role="columnheader">Shipment</span><span role="columnheader" className="text-right">Action</span>
          </div>
        ) : (
          <div role="row" className={`${HOOK_GRID} ${head}`}>
            <span role="columnheader">Received</span><span role="columnheader">Event</span><span role="columnheader">Auth</span>
            <span role="columnheader">Result</span><span role="columnheader">Shipment</span><span role="columnheader" className="text-right">Action</span>
          </div>
        )}
        <div role="rowgroup" className="divide-y divide-gray-100 dark:divide-white/[0.06]">
          {rows.map((log) => (
            <div key={log.id} role="row" className={`${isWebhookLog(log) ? HOOK_GRID : API_GRID} px-4 py-3`}>
              <div role="cell"><DateTimeStamp iso={isWebhookLog(log) ? log.receivedAt : log.createdAt} className="text-xs font-semibold text-gray-600 dark:text-gray-300" /></div>
              <p role="cell" className={MONO}>{isWebhookLog(log) ? log.parsed.notificationType ?? "—" : log.operation}</p>
              <div role="cell">{isWebhookLog(log) ? hookAuth(log) : apiStatus(log)}</div>
              {isWebhookLog(log)
                ? <p role="cell" className="truncate text-sm text-gray-700 dark:text-gray-300">{log.result ?? "—"}</p>
                : <p role="cell" className="text-sm tabular-nums text-gray-700 dark:text-gray-300">{log.durationMs === null ? "—" : `${log.durationMs} ms`}</p>}
              <p role="cell" className="truncate font-mono text-sm text-gray-700 dark:text-gray-300">{shipmentOf(log) ?? "—"}</p>
              <div role="cell" className="flex items-center justify-end">{viewButton(log)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const list = isError && !data ? null : isPending ? (
    <div role="status" aria-busy="true" aria-label="Loading logs" className="animate-pulse space-y-2">
      {[0, 1, 2].map((i) => <div key={i} className="h-14 rounded-xl bg-gray-100 dark:bg-white/5" />)}
    </div>
  ) : rows.length === 0 ? (
    <ListEmptyState icon={<FiInbox />} title={tab.empty} hint={filtered ? "Nothing matches these filters." : tab.hint} />
  ) : isMobile ? (
    <MobileCardList items={rows} getKey={(l) => l.id} renderCard={card} />
  ) : table;

  const fieldClass = "h-9 rounded border border-gray-200 bg-white px-3 text-sm text-gray-800 placeholder:text-gray-400 focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200 dark:border-white/[0.06]">
        <div role="tablist" aria-label="Log type" className="-mb-px flex min-w-0 gap-1">
          {TABS.map((t, i) => {
            const selected = t === tab;
            return (
              <button
                key={t.key}
                ref={(el) => { tabRefs.current[i] = el; }}
                id={tabId(t.key)}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={i === focusIndex ? 0 : -1}
                onClick={() => select(i)}
                onKeyDown={(e) => onTabKey(e, i)}
                onFocus={() => setFocusIndex(i)}
                className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500/40 ${
                  selected ? "border-accent-500 text-accent-700 dark:text-accent-400" : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={failedOnly}
              onChange={(e) => update({ failed: e.target.checked ? "1" : "" })}
              className="size-4 accent-accent-500"
            />
            Failed only
          </label>
          <div className="flex items-center gap-2">
            <label htmlFor={`${baseId}-shipment`} className="sr-only">Shipment id</label>
            <input
              id={`${baseId}-shipment`}
              type="text"
              inputMode="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="Shipment id"
              value={shipmentText}
              onChange={(e) => setShipmentText(e.target.value)}
              className={`${fieldClass} w-48 font-mono`}
            />
          </div>
          <OrderDateFilter value={dates} onChange={(next) => update({ from: next.from, to: next.to })} />
          <button
            type="button"
            onClick={() => refetch()}
            aria-label="Reload the list"
            title="Reload the list"
            className="shine flex size-9 items-center justify-center rounded-md border border-accent-100 bg-accent-50 text-accent-600 transition-[background-color,color,transform] hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 active:scale-90 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400"
          >
            <FaSync aria-hidden="true" className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {isError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
          <span>{getApiErrorMessage(error, isFetchNextPageError ? "Could not load more entries." : data ? "Could not refresh the logs." : "Could not load the logs.")}</span>
          <button type="button" onClick={() => (isFetchNextPageError ? fetchNextPage() : refetch())}
            className="h-9 rounded bg-white px-3 text-xs font-semibold text-error-700 ring-1 ring-inset ring-error-200 transition-colors hover:bg-error-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-error-500/30 dark:bg-transparent dark:text-error-400 dark:ring-error-500/30">
            Try again
          </button>
        </div>
      ) : null}

      <div role="tabpanel" id={panelId} aria-labelledby={tabId(tab.key)}>{list}</div>

      {hasNextPage && !isError ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
            className="shine h-10 rounded border border-gray-200 bg-white px-5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5"
          >
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}

      {viewing ? (
        <ReturnsModal title={isWebhookLog(viewing) ? `Webhook · ${logTitle(viewing)}` : `API call · ${viewing.operation}`} onClose={() => setViewing(null)} sheet wide>
          <LogBody log={viewing} />
        </ReturnsModal>
      ) : null}
    </div>
  );
}
