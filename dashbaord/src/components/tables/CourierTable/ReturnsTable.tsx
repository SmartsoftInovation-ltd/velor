import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { FaSync } from "react-icons/fa";
import { FiEye, FiInbox, FiPackage } from "react-icons/fi";
import { getApiErrorMessage } from "../../../utils/apiError";
import useIsMobile from "../../../hooks/useIsMobile";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import DateTimeStamp from "../../courier/DateTimeStamp";
import ShipmentDetailModal from "../../courier/ShipmentDetailModal";
import ReceiveReturnModal from "../../courier/returns/ReceiveReturnModal";
import { courierApi } from "../../courier/api";
import { ck } from "../../courier/queryKeys";
import {
  PILL, RETURN_STAGE_LABELS, TONE_CLASSES, returnProgressOf, returnProgressText, returnStageOf, type ReturnStage, type Tone,
} from "../../courier/shipmentMeta";
import type { ReturnItem, ReturnsTab, ReturnsView } from "../../courier/types";
import { useShipmentParam } from "../../courier/useShipmentParam";
import OrderDateFilter from "../OrderTable/OrderDateFilter";
import { dateRangeParams, type DateRange } from "../OrderTable/orderDates";

const PAGE_SIZE = 25;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const TABS: { key: ReturnsTab; label: string; empty: { title: string; hint: string } }[] = [
  { key: "recalls", label: "Recalls", empty: { title: "No recalls", hint: "Parcels you ask Steadfast to bring back show up here." } },
  { key: "coming-back", label: "Coming back", empty: { title: "Nothing on its way back", hint: "Cancelled and partly delivered parcels appear while they travel back to you." } },
  { key: "to-receive", label: "To receive", empty: { title: "Nothing waiting to be received", hint: "Parcels that reached you appear here until you add them to stock." } },
  { key: "received", label: "Received", empty: { title: "Nothing received yet", hint: "Returns you have added to stock appear here." } },
];

const TYPE_LABELS: Record<ReturnItem["type"], string> = { recall: "Recall", cancelled: "Cancelled parcel", partial: "Partly delivered", exchange: "Exchange" };
const STAGE_TONES: Record<string, Tone> = { requested: "neutral", "coming-back": "info", "to-receive": "warning", received: "success" };

// Row actions (action-buttons skill): 4 px radius; white with a border for plain ones, one soft tone for Receive
const ACTION = "shine inline-flex h-9 shrink-0 items-center justify-center gap-1.5 !rounded px-3 text-xs font-semibold transition-[background-color,color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 max-md:h-11 max-md:px-4";
const PLAIN = `${ACTION} border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5`;
const MAIN = `${ACTION} border border-accent-100 bg-accent-50 text-accent-700 hover:bg-accent-100 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400`;
const GRID = "grid grid-cols-[minmax(0,9rem)_minmax(0,12rem)_minmax(0,10rem)_minmax(0,10rem)_minmax(8.5rem,1fr)_auto] items-center gap-4";

// Pathao's shared return stages, should the list send one as is, read as our four
const PROGRESS_TO_STAGE: Record<string, ReturnStage> = { created: "coming-back", processing: "coming-back", in_transit: "coming-back", received: "to-receive" };

/** The list's own stage first; an unknown word falls back to what the shipment carries */
const stageOf = (item: ReturnItem): string | null => {
  const stage = item.stage;
  if (stage && stage in RETURN_STAGE_LABELS) return stage;
  if (stage && PROGRESS_TO_STAGE[stage]) return PROGRESS_TO_STAGE[stage];
  return returnStageOf(item) ?? stage;
};

/** The courier's own step under the pill (Pathao: "Return in transit"); none once received */
const ProgressNote = ({ item }: { item: ReturnItem }) => {
  if (item.returnReceivedAt) return null;
  const text = returnProgressText(returnProgressOf(item));
  return text ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{text}</p> : null;
};

const StagePill = ({ stage }: { stage: string | null }) => {
  if (!stage) return <span className="text-sm text-gray-400">—</span>;
  const tone = TONE_CLASSES[STAGE_TONES[stage] ?? "neutral"];
  const label = RETURN_STAGE_LABELS[stage as keyof typeof RETURN_STAGE_LABELS] ?? "Needs attention";
  return (
    <span className={`${PILL} ${tone.pill}`}>
      <span className={`size-1.5 rounded-full ${tone.dot}`} aria-hidden="true" />
      {label}
    </span>
  );
};

/** The returns list: four tabs by where the parcel is on its way back, newest first */
export default function ReturnsTable() {
  const isMobile = useIsMobile();
  const baseId = useId();
  const [params, setParams] = useSearchParams();
  const { shipmentId, open, close } = useShipmentParam();

  const tab = TABS.find((t) => t.key === params.get("tab")) ?? TABS[2];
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

  const query = useMemo(() => ({ tab: tab.key, ...dateRangeParams(dates) }), [tab.key, dates]);
  const {
    data, isPending, isError, error, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ck.returns(query),
    queryFn: ({ pageParam }) => courierApi.returns({ ...query, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ReturnsView) => last.nextCursor ?? undefined,
    staleTime: 15_000,
  });
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);

  // The counts come with every tab's answer; keep the last ones while another tab loads
  const lastCounts = useRef<ReturnsView["counts"] | null>(null);
  const fresh = data?.pages[0]?.counts;
  if (fresh) lastCounts.current = fresh;
  const counts = fresh ?? lastCounts.current;

  // Tabs: roving tabIndex; arrows move focus, Enter / Space select (each pick is a fetch)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = TABS.indexOf(tab);
  const [focusIndex, setFocusIndex] = useState(selectedIndex);
  useEffect(() => setFocusIndex(selectedIndex), [selectedIndex]);
  const tabId = (key: string) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = TABS.length - 1;
    const move = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      setFocusIndex(move);
      tabRefs.current[move]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      update({ tab: TABS[index].key === "to-receive" ? "" : TABS[index].key });
    }
  };

  const [receiving, setReceiving] = useState<ReturnItem | null>(null);
  const [announce, setAnnounce] = useState("");

  const actions = (item: ReturnItem) => (
    <>
      {item.actions.canReceive ? (
        <button type="button" className={MAIN} aria-label={`Receive ${item.invoice}`} onClick={() => setReceiving(item)}>
          <FiPackage className="size-3.5" aria-hidden="true" />
          Receive
        </button>
      ) : null}
      <button type="button" className={PLAIN} aria-label={`Open ${item.invoice}`} onClick={() => open(item.id)}>
        <FiEye className="size-3.5" aria-hidden="true" />
        Open
      </button>
    </>
  );

  const card = (item: ReturnItem) => (
    <article aria-label={`Return ${item.invoice}`} className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className="truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90">{item.invoice}</p>
        <div className="text-right"><StagePill stage={stageOf(item)} /><ProgressNote item={item} /></div>
      </div>
      <p className="text-sm text-gray-700 dark:text-gray-300">{item.recipient.name || "—"}</p>
      <div className="flex items-end justify-between gap-3 text-sm text-gray-600 dark:text-gray-400">
        <span>{TYPE_LABELS[item.type] ?? item.type}</span>
        <DateTimeStamp iso={item.lastSyncedAt ?? item.createdAt} className="text-right text-xs" />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/[0.05]">{actions(item)}</div>
    </article>
  );

  const error_ = (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
      <span>{getApiErrorMessage(error, isFetchNextPageError ? "Could not load more returns." : data ? "Could not refresh the returns." : "Could not load the returns.")}</span>
      <button type="button" onClick={() => (isFetchNextPageError ? fetchNextPage() : refetch())}
        className="h-9 max-md:h-10 rounded bg-white px-3 text-xs font-semibold text-error-700 ring-1 ring-inset ring-error-200 transition-colors hover:bg-error-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-error-500/30 dark:bg-transparent dark:text-error-400 dark:ring-error-500/30">
        Try again
      </button>
    </div>
  );

  const list = isError && !data ? null : isPending ? (
    <div role="status" aria-busy="true" aria-label="Loading returns" className="animate-pulse space-y-2">
      {[0, 1, 2].map((i) => <div key={i} className="h-16 rounded-xl bg-gray-100 dark:bg-white/5" />)}
    </div>
  ) : rows.length === 0 ? (
    <ListEmptyState icon={<FiInbox />} title={tab.empty.title} hint={dates.from || dates.to ? "Nothing in this date range." : tab.empty.hint} />
  ) : isMobile ? (
    <MobileCardList items={rows} getKey={(i) => i.id} renderCard={card} />
  ) : (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div role="table" aria-label="Returns" className="min-w-[56rem]">
        <div role="row" className={`${GRID} border-b border-gray-100 px-4 py-2.5 text-xs font-semibold text-gray-500 dark:border-white/[0.05] dark:text-gray-400`}>
          <span role="columnheader">Invoice</span><span role="columnheader">Customer</span><span role="columnheader">Type</span>
          <span role="columnheader">Status</span><span role="columnheader">Updated</span><span role="columnheader" className="text-right">Action</span>
        </div>
        <div role="rowgroup" className="divide-y divide-gray-100 dark:divide-white/[0.06]">
          {rows.map((item) => (
            <div key={item.id} role="row" className={`${GRID} px-4 py-3`}>
              <p role="cell" className="truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90">{item.invoice}</p>
              <p role="cell" className="truncate text-sm text-gray-700 dark:text-gray-300">{item.recipient.name || "—"}</p>
              <p role="cell" className="text-sm text-gray-700 dark:text-gray-300">{TYPE_LABELS[item.type] ?? item.type}</p>
              <div role="cell"><StagePill stage={stageOf(item)} /><ProgressNote item={item} /></div>
              <div role="cell"><DateTimeStamp iso={item.lastSyncedAt ?? item.createdAt} className="text-xs font-semibold text-gray-600 dark:text-gray-300" /></div>
              <div role="cell" className="flex items-center justify-end gap-1.5">{actions(item)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200 dark:border-white/[0.06]">
        <div role="tablist" aria-label="Returns" className="-mb-px flex min-w-0 gap-1 overflow-x-auto">
          {TABS.map((t, i) => {
            const selected = t === tab;
            const n = counts?.[t.key];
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
                onClick={() => update({ tab: t.key === "to-receive" ? "" : t.key })}
                onKeyDown={(e) => onTabKey(e, i)}
                onFocus={() => setFocusIndex(i)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500/40 ${
                  selected
                    ? "border-accent-500 text-accent-700 dark:text-accent-400"
                    : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white"
                }`}
              >
                {t.label}
                {n !== undefined ? (
                  <span className={`rounded px-1.5 text-xs tabular-nums ${selected ? "bg-accent-50 text-accent-700 dark:bg-accent-500/15 dark:text-accent-400" : "bg-gray-100 text-gray-500 dark:bg-white/5 dark:text-gray-400"}`}>
                    {n}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="mb-2 flex items-center gap-2">
          <OrderDateFilter value={dates} onChange={(next) => update({ from: next.from, to: next.to })} />
          <button
            type="button"
            onClick={() => refetch()}
            aria-label="Reload the list"
            title="Reload the list"
            className="shine flex size-9 max-md:size-10 items-center justify-center rounded-md border border-accent-100 bg-accent-50 text-accent-600 transition-[background-color,color,transform] hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 active:scale-90 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400"
          >
            <FaSync className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* What a receive answered; always mounted so screen readers pick it up */}
      <p role="status" aria-live="polite" className="min-h-5 text-sm font-medium text-accent-700 dark:text-accent-400">{announce}</p>

      {isError ? error_ : null}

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

      {receiving ? <ReceiveReturnModal shipment={receiving} onClose={() => setReceiving(null)} onDone={setAnnounce} /> : null}
      {shipmentId ? <ShipmentDetailModal shipmentId={shipmentId} onClose={close} /> : null}
    </div>
  );
}
