import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import moment from "moment";
import { FaEye, FaRegCopy, FaSearch, FaSync, FaTimes } from "react-icons/fa";
import { FiExternalLink, FiFileText } from "react-icons/fi";
import { TbAlertTriangle, TbSticker2 } from "react-icons/tb";
import { usePermission } from "../../../hooks/usePermission";
import useIsMobile from "../../../hooks/useIsMobile";
import useDebounce from "../../../hooks/useDebounce";
import { getApiErrorMessage } from "../../../utils/apiError";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import MobileCardRow from "../../common/MobileCardRow";
import { OptionsMenu } from "../../common/OptionsMenu";
import Tooltip from "../../ui/tooltip/Tooltip";
import ShipmentDetailModal from "../../courier/ShipmentDetailModal";
import DateTimeStamp from "../../courier/DateTimeStamp";
import { MENU_ICON, MENU_LINK } from "../../courier/courierUi";
import { useShipmentParam } from "../../courier/useShipmentParam";
import { useCopyCode } from "../../courier/hooks/useCopyCode";
import Cod from "./Cod";
import { courierApi } from "../../courier/api";
import { ck } from "../../courier/queryKeys";
import { PILL, providerStatusLabel, shipmentStatusMeta } from "../../courier/shipmentMeta";
import type { Shipment, ShipmentCounts, ShipmentQuery, ShipmentStatus } from "../../courier/types";
import OrderDateFilter from "../OrderTable/OrderDateFilter";
import { dateRangeParams, type DateRange } from "../OrderTable/orderDates";

const PAGE_SIZE = 25;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Each tab is one or more of our shipment statuses (H7 filters on statuses only)
const TABS = [
  { key: "all", label: "All", statuses: [] },
  { key: "booking", label: "Booking", statuses: ["booking", "unknown_booking"] },
  { key: "booked", label: "Booked", statuses: ["booked"] },
  { key: "in_transit", label: "In transit", statuses: ["in_transit", "on_hold"] },
  { key: "awaiting_approval", label: "Awaiting approval", statuses: ["awaiting_approval"] },
  { key: "delivered", label: "Delivered", statuses: ["delivered", "partially_delivered"] },
  { key: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
  { key: "exception", label: "Exception", statuses: ["exception"] },
  { key: "failed", label: "Failed", statuses: ["failed"] },
] as const satisfies readonly { key: string; label: string; statuses: readonly ShipmentStatus[] }[];
type Tab = (typeof TABS)[number];

const tabCount = (tab: Tab, counts?: ShipmentCounts): number | null => {
  if (!counts) return null;
  if (tab.key === "all") return counts.all;
  return tab.statuses.reduce((sum, s) => sum + (counts.byStatus?.[s] ?? 0), 0);
};

const COLUMNS = ["Invoice", "Tracking", "Customer", "COD", "Status", "Updated", "Actions"] as const;
const COLUMN_WIDTHS: Record<(typeof COLUMNS)[number], number | undefined> = {
  Invoice: 150, Tracking: 170, Customer: undefined, COD: 100, Status: 200, Updated: 130, Actions: 150,
};
const CELL = "px-4 py-3 align-middle overflow-hidden";
const HEAD = "px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400";

// Row actions (action-buttons skill): white, bordered, 4 px radius
const ICON_BUTTON = "shine flex size-10 shrink-0 items-center justify-center !rounded border border-gray-200 bg-white text-gray-500 transition-[background-color,color,transform] active:scale-90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 dark:border-gray-700 dark:bg-gray-900";
const VIEW = `${ICON_BUTTON} hover:bg-brand-50 hover:text-brand-500 dark:hover:bg-brand-500/10 max-md:size-11`;
const COPY = "inline-flex size-7 shrink-0 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 dark:hover:bg-white/5 dark:hover:text-gray-200";

const StatusCell = ({ s }: { s: Shipment }) => {
  const meta = shipmentStatusMeta(s.status);
  return (
    <div className="min-w-0 space-y-1">
      <span className={`${PILL} ${meta.pill}`}>
        <span className={`size-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
        {meta.label}
      </span>
      {s.providerStatus ? (
        <p className="truncate text-xs text-gray-500 dark:text-gray-400">{providerStatusLabel(s.providerStatus)}</p>
      ) : null}
    </div>
  );
};

const Tracking = ({ s, onCopy }: { s: Shipment; onCopy: (code: string) => void }) => (
  <div className="min-w-0">
    {s.trackingCode ? (
      <div className="flex items-center gap-1">
        <span className="truncate font-mono text-sm text-gray-800 dark:text-white/90">{s.trackingCode}</span>
        <button
          type="button"
          className={COPY}
          aria-label={`Copy tracking code ${s.trackingCode}`}
          onClick={(e) => {
            e.stopPropagation();
            onCopy(s.trackingCode!);
          }}
        >
          <FaRegCopy className="size-3" aria-hidden="true" />
        </button>
      </div>
    ) : (
      <span className="text-sm text-gray-400">—</span>
    )}
    {s.consignmentId ? <p className="font-mono text-[11px] text-gray-400 dark:text-gray-500">#{s.consignmentId}</p> : null}
  </div>
);

const RowMenu = ({ s }: { s: Shipment }) => (
  <OptionsMenu label={`More actions for ${s.invoice}`}>
    {(run) => (
      <>
        <Link role="menuitem" tabIndex={-1} to={`/orderdetails/${s.orderId}`} className={MENU_LINK} onClick={run(() => undefined)}>
          <span className={MENU_ICON}><FiFileText className="size-3.5" aria-hidden="true" /></span>
          Open order
        </Link>
        {/* The order page prints the sticker; rows carry no order to print from */}
        {s.trackingCode ? (
          <Link role="menuitem" tabIndex={-1} to={`/orderdetails/${s.orderId}`} className={MENU_LINK} onClick={run(() => undefined)}>
            <span className={MENU_ICON}><TbSticker2 className="size-3.5" aria-hidden="true" /></span>
            Print sticker
          </Link>
        ) : null}
        {s.trackingUrl ? (
          <a role="menuitem" tabIndex={-1} href={s.trackingUrl} target="_blank" rel="noopener noreferrer" className={MENU_LINK}
            onClick={run(() => undefined)}>
            <span className={MENU_ICON}><FiExternalLink className="size-3.5" aria-hidden="true" /></span>
            Open in Steadfast<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </>
    )}
  </OptionsMenu>
);

const SkeletonRows = () => (
  <div role="status" aria-busy="true" aria-label="Loading shipments" className="animate-pulse space-y-2">
    {Array.from({ length: 6 }).map((_, i) => (
      <div key={i} className="h-16 rounded-xl bg-gray-100 dark:bg-white/5" />
    ))}
  </div>
);

export default function ShipmentsTable() {
  const canEdit = usePermission("courier-delivery", "edit");
  const isMobile = useIsMobile();
  const [params, setParams] = useSearchParams();
  const { shipmentId, open, close } = useShipmentParam();
  const baseId = useId();

  // Filters live in the URL so a view survives reload and bulk progress can link here
  const urlQ = params.get("q") ?? "";
  const tabParam = params.get("tab");
  const tab: Tab = TABS.find((t) => t.key === tabParam) ?? TABS[0];
  const batch = params.get("batch") ?? "";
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

  const [search, setSearch] = useState(urlQ);
  const debounced = useDebounce(search.trim(), 300);
  useEffect(() => {
    if (debounced !== urlQ) update({ q: debounced });
    // only a settled search writes the URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  useEffect(() => {
    // The URL changed from outside (back button, a link): follow it
    if (urlQ !== debounced) setSearch(urlQ);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlQ]);

  // H8 honours the dates and the batch, never the search
  const countsQuery = useMemo(() => ({ ...dateRangeParams(dates), ...(batch && { batch }) }), [dates, batch]);
  const query: ShipmentQuery = useMemo(() => ({
    ...countsQuery,
    ...(urlQ && { q: urlQ }),
    ...(tab.statuses.length > 0 && { status: tab.statuses.join(",") }),
  }), [countsQuery, urlQ, tab]);

  const countsResult = useQuery({
    queryKey: ck.counts(countsQuery),
    queryFn: () => courierApi.counts(countsQuery),
    staleTime: 15_000,
  });
  const counts = countsResult.data;

  const {
    data, isPending, isError, error, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ck.shipments(query),
    queryFn: ({ pageParam }) => courierApi.shipments({ ...query, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 15_000,
  });
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);

  // Copy result, announced in the live region below the toolbar
  const { note, copy } = useCopyCode();

  // Tabs: roving tabIndex; arrows move focus, Enter / Space select (each pick is a fetch)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = TABS.indexOf(tab);
  const [focusIndex, setFocusIndex] = useState(selectedIndex);
  useEffect(() => setFocusIndex(selectedIndex), [selectedIndex]);
  const selectTab = (next: Tab) => update({ tab: next.key === "all" ? "" : next.key });
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = TABS.length - 1;
    const move = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      setFocusIndex(move);
      tabRefs.current[move]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectTab(TABS[index]);
    }
  };

  const refreshAll = () => {
    refetch();
    countsResult.refetch();
  };

  const filtered = Boolean(urlQ || dates.from || dates.to || batch || tab.key !== "all");
  const clearFilters = () => {
    setSearch("");
    update({ q: "", from: "", to: "", batch: "", tab: "" });
  };
  const filterSummary = [
    urlQ,
    tab.key !== "all" && tab.label,
    batch && `Batch …${batch.slice(-6)}`,
    (dates.from || dates.to) && [dates.from, dates.to].filter(Boolean).map((d) => moment(d).format("D MMM")).join(" – "),
  ].filter(Boolean).join(" · ");

  const emptyState = filtered ? (
    <ListEmptyState title="No shipments" search={filterSummary} onClearSearch={clearFilters} />
  ) : (
    <ListEmptyState title="No shipments yet" hint="Book orders from Ready to Ship." createTo="/courier/ready" createLabel="Go to Ready to Ship" />
  );

  const panelId = `${baseId}-panel`;
  const tabId = (key: string) => `${baseId}-tab-${key}`;
  const attentionCount = counts?.attention;
  // A failed counts request leaves the tabs without numbers; say so for screen readers (once data was shown, a refetch error keeps the old numbers)
  const countsDown = countsResult.isError && !counts;
  const countsNoteId = `${baseId}-counts-note`;

  const list = isPending ? (
    <SkeletonRows />
  ) : isError && !data ? (
    <div className="py-16 text-center">
      <p role="alert" className="mb-4 font-semibold text-error-500">{getApiErrorMessage(error, "Could not load the shipments.")}</p>
      <button type="button" onClick={() => refetch()}
        className="shine rounded bg-accent-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30">
        Try again
      </button>
    </div>
  ) : isMobile ? (
    <MobileCardList
      items={rows}
      getKey={(s) => s.id}
      empty={emptyState}
      renderCard={(s) => (
        // The whole card opens the detail; the View button is the keyboard route to it
        <article aria-label={`Shipment ${s.invoice}`} className="cursor-pointer space-y-2" onClick={() => open(s.id)}>
          <div className="flex items-start justify-between gap-3">
            <p className="truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90">{s.invoice}</p>
            <StatusCell s={s} />
          </div>
          <div className="divide-y divide-gray-50 dark:divide-white/[0.03]">
            <MobileCardRow label="Customer">
              <span className="block">{s.recipient.name || "—"}</span>
              <span className="block font-mono text-xs text-gray-500 dark:text-gray-400">{s.recipient.phone || "—"}</span>
            </MobileCardRow>
            <MobileCardRow label="COD"><span className="font-semibold tabular-nums"><Cod value={s.codAmount} /></span></MobileCardRow>
            <MobileCardRow label="Tracking"><span className="inline-flex justify-end"><Tracking s={s} onCopy={copy} /></span></MobileCardRow>
            <MobileCardRow label="Updated"><DateTimeStamp iso={s.lastSyncedAt ?? s.createdAt} /></MobileCardRow>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/[0.05]"
            onClick={(e) => e.stopPropagation()}>
            <button type="button" className={VIEW} aria-label={`View shipment ${s.invoice}`} onClick={() => open(s.id)}>
              <FaEye className="size-4" aria-hidden="true" />
            </button>
            <RowMenu s={s} />
          </div>
        </article>
      )}
    />
  ) : (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
      <div className="max-w-full overflow-x-auto">
        <table aria-label="Shipments" className="w-full min-w-[1000px] table-fixed">
          <caption className="sr-only">Shipments, newest first. Press Enter on a row to open it.</caption>
          <colgroup>
            {COLUMNS.map((column) => (
              <col key={column} style={COLUMN_WIDTHS[column] ? { width: COLUMN_WIDTHS[column] } : undefined} />
            ))}
          </colgroup>
          <thead className="border-b border-gray-200 bg-gray-50 dark:border-white/[0.05] dark:bg-white/[0.02]">
            <tr>
              {COLUMNS.map((column) => (
                <th key={column} scope="col" className={`${HEAD} ${column === "COD" || column === "Actions" ? "!text-right" : ""}`}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
            {rows.length === 0 ? (
              <tr>
                <td className="p-0" colSpan={COLUMNS.length}>{emptyState}</td>
              </tr>
            ) : rows.map((s) => (
              <tr
                key={s.id}
                tabIndex={0}
                aria-label={`Shipment ${s.invoice}`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.target === e.currentTarget) open(s.id);
                }}
                className="transition-colors hover:bg-gray-50 focus-visible:bg-accent-50/60 focus-visible:outline-none dark:hover:bg-white/[0.02] dark:focus-visible:bg-accent-500/10"
              >
                <td className={`${CELL} truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90`}>{s.invoice}</td>
                <td className={CELL}><Tracking s={s} onCopy={copy} /></td>
                <td className={CELL}>
                  <p className="truncate text-sm text-gray-800 dark:text-white/90">{s.recipient.name || "—"}</p>
                  <p className="truncate font-mono text-xs text-gray-500 dark:text-gray-400">{s.recipient.phone || "—"}</p>
                </td>
                <td className={`${CELL} text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-white/90`}><Cod value={s.codAmount} /></td>
                <td className={CELL}><StatusCell s={s} /></td>
                <td className={`${CELL} text-xs font-semibold text-gray-600 dark:text-gray-300`}>
                  <DateTimeStamp iso={s.lastSyncedAt ?? s.createdAt} />
                </td>
                <td className={`${CELL} !overflow-visible`}>
                  <div className="flex items-center justify-end gap-1.5">
                    <Tooltip text="View shipment">
                      <button type="button" className={VIEW} aria-label={`View shipment ${s.invoice}`} onClick={() => open(s.id)}>
                        <FaEye className="size-3.5" aria-hidden="true" />
                      </button>
                    </Tooltip>
                    <RowMenu s={s} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {countsDown ? <span id={countsNoteId} className="sr-only">Counts unavailable</span> : null}
      {/* Status: tabs on desktop, a select on phones */}
      {isMobile ? (
        <div className="flex items-center gap-2">
          <label htmlFor={`${baseId}-status`} className="text-xs font-semibold text-gray-600 dark:text-gray-300">Status</label>
          <select
            id={`${baseId}-status`}
            aria-describedby={countsDown ? countsNoteId : undefined}
            value={tab.key}
            onChange={(e) => selectTab(TABS.find((t) => t.key === e.target.value) ?? TABS[0])}
            className="h-11 min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 text-base font-semibold text-gray-700 outline-none focus:ring-3 focus:ring-accent-500/20 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
          >
            {TABS.map((t) => {
              const n = tabCount(t, counts);
              return <option key={t.key} value={t.key}>{n == null ? t.label : `${t.label} (${n})`}</option>;
            })}
          </select>
          {canEdit ? (
            <Link to="/courier/attention"
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-orange-50 px-3 text-xs font-semibold text-orange-700 dark:bg-orange-500/15 dark:text-orange-400">
              <TbAlertTriangle className="size-4" aria-hidden="true" />
              Attention{attentionCount != null ? <> <span className="tabular-nums">{attentionCount}</span></> : null}
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="flex items-end gap-3 border-b border-gray-200 dark:border-white/[0.06]">
          <div role="tablist" aria-label="Shipment status" aria-describedby={countsDown ? countsNoteId : undefined} className="-mb-px flex min-w-0 flex-1 gap-1 overflow-x-auto">
            {TABS.map((t, i) => {
              const selected = t === tab;
              const n = tabCount(t, counts);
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
                  onClick={() => selectTab(t)}
                  onKeyDown={(e) => onTabKey(e, i)}
                  onFocus={() => setFocusIndex(i)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500/40 ${
                    selected
                      ? "border-accent-500 text-accent-700 dark:text-accent-400"
                      : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  {t.label}
                  {n != null ? " " : null}
                  {n != null ? (
                    <span className={`rounded px-1.5 text-xs tabular-nums ${
                      selected ? "bg-accent-50 text-accent-700 dark:bg-accent-500/15 dark:text-accent-400" : "bg-gray-100 text-gray-500 dark:bg-white/5 dark:text-gray-400"
                    }`}>
                      {n}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {canEdit ? (
            <Link to="/courier/attention"
              className="mb-1.5 inline-flex shrink-0 items-center gap-1.5 rounded px-2.5 py-1.5 text-sm font-medium text-orange-700 transition-colors hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 dark:text-orange-400 dark:hover:bg-orange-500/15">
              <TbAlertTriangle className="size-4" aria-hidden="true" />
              Attention
              {attentionCount != null ? " " : null}
              {attentionCount != null ? (
                <span className="rounded bg-orange-50 px-1.5 text-xs tabular-nums dark:bg-orange-500/15">{attentionCount}</span>
              ) : null}
            </Link>
          ) : null}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="group relative w-full xl:max-w-md">
          <label htmlFor={`${baseId}-search`} className="sr-only">Search invoice, tracking, consignment, phone or name</label>
          <FaSearch className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-400 transition-colors group-focus-within:text-accent-500" aria-hidden="true" />
          <input
            id={`${baseId}-search`}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Invoice, tracking, consignment, phone or name"
            maxLength={100}
            className="h-11 w-full rounded-xl border border-gray-200 bg-white pl-10 pr-10 text-base text-gray-800 outline-none transition-[border-color,box-shadow] placeholder:text-gray-400 focus:border-accent-300 focus:ring-3 focus:ring-accent-500/20 md:text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 [&::-webkit-search-cancel-button]:hidden"
          />
          {search ? (
            <button type="button" onClick={() => { setSearch(""); update({ q: "" }); }} aria-label="Clear search text"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700 dark:hover:text-white">
              <FaTimes className="size-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {batch ? (
            <span className="inline-flex h-9 items-center gap-1 rounded-lg bg-accent-50 pl-3 pr-1 text-xs font-semibold text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">
              <span>Batch …{batch.slice(-6)}</span>
              <button type="button" aria-label="Clear batch filter" onClick={() => update({ batch: "" })}
                className="flex size-7 items-center justify-center rounded text-accent-600 transition-colors hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 dark:hover:bg-accent-500/25">
                <FaTimes className="size-3" aria-hidden="true" />
              </button>
            </span>
          ) : null}
          <OrderDateFilter value={dates} onChange={(next) => update({ from: next.from, to: next.to })} />
          <button
            type="button"
            onClick={refreshAll}
            aria-label="Refresh list"
            title="Refresh list"
            className="shine flex size-9 max-md:size-10 items-center justify-center rounded-md border border-accent-100 bg-accent-50 text-accent-600 transition-[background-color,color,transform] hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 active:scale-90 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400"
          >
            <FaSync className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
        <p aria-live="polite">
          {isPending ? "Loading shipments…" : !data ? "" : (
            <>
              <span className="font-semibold text-gray-800 dark:text-white/90">{rows.length}</span>
              {" "}shipment{rows.length === 1 ? "" : "s"}{hasNextPage ? " loaded" : ""}
            </>
          )}
        </p>
        <p role="status" className="font-medium text-accent-700 dark:text-accent-400">{note}</p>
      </div>

      {/* A failed refresh or Load more keeps the rows already loaded */}
      {isError && data ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
          <span>{getApiErrorMessage(error, isFetchNextPageError ? "Could not load more shipments." : "Could not refresh the shipments.")}</span>
          <button type="button" onClick={() => (isFetchNextPageError ? fetchNextPage() : refetch())}
            className="h-9 max-md:h-10 rounded bg-white px-3 text-xs font-semibold text-error-700 ring-1 ring-inset ring-error-200 transition-colors hover:bg-error-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-error-500/30 dark:bg-transparent dark:text-error-400 dark:ring-error-500/30 dark:hover:bg-error-500/15">
            Try again
          </button>
        </div>
      ) : null}

      {isMobile ? list : (
        <div role="tabpanel" id={panelId} aria-labelledby={tabId(tab.key)}>{list}</div>
      )}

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

      {shipmentId ? <ShipmentDetailModal shipmentId={shipmentId} onClose={close} /> : null}
    </div>
  );
}
