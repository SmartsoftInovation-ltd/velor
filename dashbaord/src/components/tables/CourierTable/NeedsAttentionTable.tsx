import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { FaSync } from "react-icons/fa";
import { FiCheckCircle, FiExternalLink, FiEye, FiFileText, FiRefreshCw } from "react-icons/fi";
import { TbRotateClockwise } from "react-icons/tb";
import { usePermission } from "../../../hooks/usePermission";
import useIsMobile from "../../../hooks/useIsMobile";
import { getApiErrorMessage } from "../../../utils/apiError";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import BookOrderModal from "../../courier/booking/BookOrderModal";
import ResolveBookingDialog from "../../courier/booking/ResolveBookingDialog";
import ShipmentDetailModal from "../../courier/ShipmentDetailModal";
import DateTimeStamp from "../../courier/DateTimeStamp";
import { useShipmentParam } from "../../courier/useShipmentParam";
import { courierApi, courierErrorOf } from "../../courier/api";
import { ck } from "../../courier/queryKeys";
import {
  REFRESH_GAP_MS, checkText, courierErrorText, problemText, providerStatusLabel, retryAtOf, unknownBookingLabel,
} from "../../courier/shipmentMeta";
import type { AttentionItem, AttentionReason, Shipment } from "../../courier/types";

const PAGE_SIZE = 50;
const PORTAL_URL = "https://steadfast.com.bd/login";
const STALLED_FALLBACK = "Steadfast has this invoice but sent no consignment id. Check the parcel in the Steadfast portal.";

// The H18 order: the groups appear in it, whatever order the rows arrive in
const REASONS: { reason: AttentionReason; label: string; option: string; chip: string }[] = [
  { reason: "failed", label: "Booking failed", option: "Booking failed", chip: "bg-error-50 text-error-700 ring-error-600/20 dark:bg-error-500/15 dark:text-error-400" },
  { reason: "stalled", label: "Stalled", option: "Stalled", chip: "bg-warning-50 text-warning-700 ring-warning-600/20 dark:bg-warning-500/15 dark:text-warning-400" },
  { reason: "unknown", label: "Checking with Steadfast", option: "Checking with Steadfast", chip: "bg-blue-light-50 text-blue-light-700 ring-blue-light-600/20 dark:bg-blue-light-500/15 dark:text-blue-light-400" },
  { reason: "exception", label: "Exception", option: "Exception", chip: "bg-orange-50 text-orange-700 ring-orange-600/20 dark:bg-orange-500/15 dark:text-orange-400" },
  { reason: "provider-cancel-request", label: "Customer or hub asked to cancel", option: "Customer/hub asked to cancel", chip: "bg-purple-50 text-purple-700 ring-purple-600/20 dark:bg-purple-500/15 dark:text-purple-400" },
  { reason: "stale", label: "Not updated for 45+ days", option: "Not updated for 45+ days", chip: "bg-gray-100 text-gray-700 ring-gray-500/20 dark:bg-white/5 dark:text-gray-300" },
];

// Row actions (action-buttons skill): 4 px radius; white with a border for plain ones, one soft tone for the main one
const ACTION = "shine inline-flex h-9 shrink-0 items-center justify-center gap-1.5 !rounded px-3 text-xs font-semibold transition-[background-color,color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 max-md:h-11 max-md:px-4";
const PLAIN = `${ACTION} border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5`;
const MAIN = `${ACTION} border border-accent-100 bg-accent-50 text-accent-700 hover:bg-accent-100 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400`;
const WARN = `${ACTION} bg-warning-50 text-warning-700 hover:bg-warning-100 dark:bg-warning-500/15 dark:text-warning-400 dark:hover:bg-warning-500/25`;
const CHIP = "inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset";

type Note = { text: string; bad: boolean };
type Booking = { orderId: string; invoice: string; shipmentId: string };

/** Seconds left on each action's cooldown, keyed "<action>:<shipmentId>"; one timer, only while one is running */
const useCooldowns = () => {
  const [until, setUntil] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const running = Object.keys(until).length > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      setUntil((prev) => {
        const live = Object.entries(prev).filter(([, at]) => at > t);
        return live.length === Object.keys(prev).length ? prev : Object.fromEntries(live);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);
  const start = useCallback((key: string, at: number) => {
    setNow(Date.now());
    setUntil((prev) => ({ ...prev, [key]: at }));
  }, []);
  const secondsLeft = (key: string) => (until[key] ? Math.max(0, Math.ceil((until[key] - now) / 1000)) : 0);
  return { start, secondsLeft };
};

const metaOf = (reason: AttentionReason) => REASONS.find((r) => r.reason === reason)!;

// An unconfirmed booking is named after its own courier ("Checking with Pathao")
const rowLabel = (item: AttentionItem) => (item.reason === "unknown" ? unknownBookingLabel(item.provider) : metaOf(item.reason).label);
// A group of one courier's unconfirmed bookings says which; a mixed group stays neutral
const groupLabel = (reason: AttentionReason, items: AttentionItem[]) => {
  if (reason !== "unknown") return metaOf(reason).label;
  const providers = new Set(items.map((i) => i.provider));
  return providers.size === 1 ? unknownBookingLabel(items[0].provider) : "Checking with the courier";
};

const Why = ({ item }: { item: AttentionItem }) => {
  const sub = "text-xs text-gray-500 dark:text-gray-400";
  switch (item.reason) {
    case "failed":
      return <p className="text-sm text-gray-700 dark:text-gray-300">{item.error?.message || courierErrorText(item.error?.code)}</p>;
    case "stalled":
      return <p className="text-sm text-gray-700 dark:text-gray-300">{item.error?.message || STALLED_FALLBACK}</p>;
    case "unknown":
      return (
        <div className="text-sm text-gray-700 dark:text-gray-300">
          <p className={sub}>Since</p>
          <DateTimeStamp iso={item.since} />
          <p className={sub}>({item.tries} {item.tries === 1 ? "try" : "tries"})</p>
        </div>
      );
    case "exception":
      return <p className="text-sm text-gray-700 dark:text-gray-300">{providerStatusLabel(item.providerStatus)}</p>;
    case "provider-cancel-request": {
      const req = item.flags.providerCancelRequest;
      return (
        <div className="text-sm text-gray-700 dark:text-gray-300">
          {req?.reason ? <p>&ldquo;{req.reason}&rdquo;</p> : <p>Steadfast asked to cancel this parcel</p>}
          {req?.note ? <p className={sub}>{req.note}</p> : null}
        </div>
      );
    }
    case "stale":
      return (
        <div className="text-sm text-gray-700 dark:text-gray-300">
          <p className={sub}>Last update</p>
          <DateTimeStamp iso={item.lastSyncedAt ?? item.createdAt} />
        </div>
      );
  }
};

type RowActionsProps = {
  item: AttentionItem;
  canRetry: boolean;
  busy: boolean;
  secondsLeft: (key: string) => number;
  onCheck: (item: AttentionItem) => void;
  onRefresh: (item: AttentionItem) => void;
  onRetry: (item: AttentionItem) => void;
  onResolve: (item: AttentionItem) => void;
  onOpen: (id: string) => void;
};

const RowActions = ({ item, canRetry, busy, secondsLeft, onCheck, onRefresh, onRetry, onResolve, onOpen }: RowActionsProps) => {
  const label = item.invoice;
  const wait = (action: string, text: string) => {
    const s = secondsLeft(`${action}:${item.id}`);
    return { s, text: s > 0 ? `${text} in ${s} s` : text };
  };
  const open = (
    <button type="button" className={PLAIN} aria-label={`Open ${label}`} onClick={() => onOpen(item.id)}>
      <FiEye className="size-3.5" aria-hidden="true" />
      Open
    </button>
  );
  const check = () => {
    const w = wait("check", "Check again");
    const text = busy ? "Checking…" : w.text;
    return (
      <button type="button" className={MAIN} aria-label={`${text} ${label}`}
        disabled={busy || w.s > 0} onClick={() => onCheck(item)}>
        <FiRefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
        {text}
      </button>
    );
  };
  const refresh = () => {
    if (!item.actions.canRefresh) return null;
    const w = wait("refresh", "Refresh");
    const text = busy ? "Refreshing…" : w.text;
    return (
      <button type="button" className={MAIN} aria-label={`${text} ${label}`} disabled={busy || w.s > 0} onClick={() => onRefresh(item)}>
        <FiRefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
        {text}
      </button>
    );
  };

  switch (item.reason) {
    case "failed":
      return (
        <>
          <Link to={`/orderdetails/${item.orderId}`} className={PLAIN} aria-label={`Fix ${label}`}>
            <FiFileText className="size-3.5" aria-hidden="true" />
            Fix
          </Link>
          {canRetry && item.actions.canRetry ? (
            <button type="button" className={WARN} aria-label={`Retry ${label}`} onClick={() => onRetry(item)}>
              <TbRotateClockwise className="size-4" aria-hidden="true" />
              Retry
            </button>
          ) : null}
        </>
      );
    case "stalled":
      return <>{check()}{open}</>;
    case "unknown":
      // A courier that can't be asked about an invoice (Pathao) is resolved by staff instead of checked;
      // an answer from before these flags existed keeps Check again
      return (
        <>
          {canRetry && item.actions.canResolve ? (
            <button type="button" className={MAIN} aria-label={`Resolve ${label}`} onClick={() => onResolve(item)}>
              <FiCheckCircle className="size-3.5" aria-hidden="true" />
              Resolve
            </button>
          ) : null}
          {item.actions.canCheck !== false ? check() : null}
          {open}
        </>
      );
    case "exception":
    case "stale":
      return <>{refresh()}{open}</>;
    case "provider-cancel-request":
      return (
        <a href={PORTAL_URL} target="_blank" rel="noopener noreferrer" className={PLAIN}>
          <FiExternalLink className="size-3.5" aria-hidden="true" />
          Open Steadfast portal<span className="sr-only"> for {label} (opens in a new tab)</span>
        </a>
      );
  }
};

const SkeletonGroups = () => (
  <div role="status" aria-busy="true" aria-label="Loading shipments that need attention" className="animate-pulse space-y-6">
    {[0, 1].map((g) => (
      <div key={g} className="space-y-2">
        <div className="h-5 w-48 rounded bg-gray-100 dark:bg-white/5" />
        <div className="h-16 rounded-xl bg-gray-100 dark:bg-white/5" />
        <div className="h-16 rounded-xl bg-gray-100 dark:bg-white/5" />
      </div>
    ))}
  </div>
);

// count is the group's real total (attentionByReason), not the rows loaded so far; undefined until it arrives
const Group = ({ label, count, children }: { label: string; count: number | undefined; children: ReactNode }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-sm font-semibold text-gray-800 dark:text-white/90">{count === undefined ? label : `${label} (${count})`}</h2>
      {children}
    </section>
  );
};

// The desktop list is one table: a header row, then a rowgroup per reason whose first row holds the group's heading
const ATTENTION_GRID = "grid grid-cols-[minmax(0,10rem)_minmax(0,12rem)_minmax(0,1fr)_auto] items-center gap-4";

const GroupRows = ({ label, count, children }: { label: string; count: number | undefined; children: ReactNode }) => {
  const id = useId();
  return (
    <div role="rowgroup" aria-labelledby={id} className="divide-y divide-gray-100 border-b border-gray-100 last:border-b-0 dark:divide-white/[0.06] dark:border-white/[0.06]">
      <div role="row" className="bg-gray-50 px-4 py-2 dark:bg-white/[0.02]">
        <div role="cell" aria-colspan={4}>
          <h2 id={id} className="text-sm font-semibold text-gray-800 dark:text-white/90">{count === undefined ? label : `${label} (${count})`}</h2>
        </div>
      </div>
      {children}
    </div>
  );
};

export default function NeedsAttentionTable() {
  const isMobile = useIsMobile();
  const canBook = usePermission("courier-delivery", "add");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { shipmentId, open, close } = useShipmentParam();
  const baseId = useId();
  const cooldowns = useCooldowns();

  const reasonParam = params.get("reason");
  const reason = REASONS.find((r) => r.reason === reasonParam)?.reason;
  const setReason = (value: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set("reason", value);
      else next.delete("reason");
      return next;
    }, { replace: true });

  const query = useMemo(() => ({ ...(reason && { reason }) }), [reason]);
  const {
    data, isPending, isError, error, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ck.attention(query),
    queryFn: ({ pageParam }) => courierApi.attention({ ...query, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 15_000,
  });
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);
  // Group totals: every group's own count, whichever pages are loaded
  const { data: totals } = useQuery({ queryKey: ck.counts({}), queryFn: () => courierApi.counts({}), staleTime: 15_000 });
  const groups = useMemo(
    () => REASONS.map((r) => ({ ...r, items: rows.filter((row) => row.reason === r.reason) })).filter((g) => g.items.length > 0),
    [rows],
  );

  const [note, setNote] = useState<Note | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [resolving, setResolving] = useState<AttentionItem | null>(null);
  // Row ids with a call in flight: a second click is ignored until the first answers
  const inFlight = useRef(new Set<string>());
  const [busyIds, setBusyIds] = useState<string[]>([]);

  const settled = () => {
    queryClient.invalidateQueries({ queryKey: ck.attentionAll() });
    queryClient.invalidateQueries({ queryKey: ck.countsAll() });
  };

  const run = async (item: AttentionItem, action: "check" | "refresh", work: () => Promise<{ text: string; hold: boolean }>) => {
    const key = `${action}:${item.id}`;
    if (inFlight.current.has(item.id)) return;
    inFlight.current.add(item.id);
    setBusyIds((ids) => [...ids, item.id]);
    setNote(null);
    try {
      const { text, hold } = await work();
      // only an answer that used the server's one-minute slot starts the countdown
      if (hold) cooldowns.start(key, Date.now() + REFRESH_GAP_MS);
      setNote({ text: `${item.invoice}: ${text}`, bad: false });
      settled();
    } catch (err) {
      const e = courierErrorOf(err);
      if (e.code === "REFRESH_TOO_SOON") {
        cooldowns.start(key, retryAtOf(e));
        setNote(null);
      } else {
        setNote({ text: `${item.invoice}: ${problemText(e)}`, bad: true });
      }
    } finally {
      inFlight.current.delete(item.id);
      setBusyIds((ids) => ids.filter((id) => id !== item.id));
    }
  };

  const onCheck = (item: AttentionItem) =>
    run(item, "check", async () => {
      const r = await courierApi.check(item.id);
      return { text: checkText(r), hold: r.httpStatus === 200 };
    });
  const onRefresh = (item: AttentionItem) =>
    run(item, "refresh", async () => {
      await courierApi.refresh(item.id);
      return { text: "Updated just now", hold: true };
    });

  const rowProps = {
    canRetry: canBook,
    secondsLeft: cooldowns.secondsLeft,
    onCheck,
    onRefresh,
    onRetry: (item: AttentionItem) => setBooking({ orderId: item.orderId, invoice: item.invoice, shipmentId: item.id }),
    onResolve: setResolving,
    onOpen: open,
  };

  const row = (item: AttentionItem) => {
    const busy = busyIds.includes(item.id);
    const meta = metaOf(item.reason);
    if (isMobile) {
      return (
        <article aria-label={`Shipment ${item.invoice}`} className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90">{item.invoice}</p>
            <span className={`${CHIP} ${meta.chip}`}>{rowLabel(item)}</span>
          </div>
          <p className="text-sm text-gray-700 dark:text-gray-300">{item.recipient.name || "—"}</p>
          <Why item={item} />
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/[0.05]">
            <RowActions item={item} busy={busy} {...rowProps} />
          </div>
        </article>
      );
    }
    return (
      <div role="row" className={`${ATTENTION_GRID} px-4 py-3`}>
        <p role="cell" className="truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90">{item.invoice}</p>
        <p role="cell" className="truncate text-sm text-gray-700 dark:text-gray-300">{item.recipient.name || "—"}</p>
        <div role="cell" className="min-w-0"><Why item={item} /></div>
        <div role="cell" className="flex items-center justify-end gap-1.5"><RowActions item={item} busy={busy} {...rowProps} /></div>
      </div>
    );
  };

  const list = isError && !data ? (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
      <span>{getApiErrorMessage(error, "Could not load the shipments that need attention.")}</span>
      <button type="button" onClick={() => refetch()}
        className="h-9 max-md:h-10 rounded bg-white px-3 text-xs font-semibold text-error-700 ring-1 ring-inset ring-error-200 transition-colors hover:bg-error-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-error-500/30 dark:bg-transparent dark:text-error-400 dark:ring-error-500/30">
        Try again
      </button>
    </div>
  ) : isPending ? (
    <SkeletonGroups />
  ) : rows.length === 0 ? (
    <ListEmptyState
      icon={<FiCheckCircle />}
      title="All clear"
      hint={reason ? "Nothing needs attention under this reason." : "Nothing needs attention."}
    />
  ) : (
    isMobile ? (
      <div className="space-y-6">
        {groups.map((g) => (
          <Group key={g.reason} label={groupLabel(g.reason, g.items)} count={totals?.attentionByReason?.[g.reason]}>
            <MobileCardList items={g.items} getKey={(i) => i.id} renderCard={row} />
          </Group>
        ))}
      </div>
    ) : (
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
        <div role="table" aria-label="Needs attention" className="min-w-[48rem]">
          <div role="row" className={`${ATTENTION_GRID} border-b border-gray-100 px-4 py-2.5 text-xs font-semibold text-gray-500 dark:border-white/[0.05] dark:text-gray-400`}>
            <span role="columnheader">Invoice</span><span role="columnheader">Customer</span><span role="columnheader">Reason</span>
            <span role="columnheader" className="text-right">Action</span>
          </div>
          {groups.map((g) => (
            <GroupRows key={g.reason} label={groupLabel(g.reason, g.items)} count={totals?.attentionByReason?.[g.reason]}>
              {g.items.map((item) => <Fragment key={item.id}>{row(item)}</Fragment>)}
            </GroupRows>
          ))}
        </div>
      </div>
    )
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor={`${baseId}-reason`} className="text-xs font-semibold text-gray-600 dark:text-gray-300">Reason</label>
          <select
            id={`${baseId}-reason`}
            value={reason ?? ""}
            onChange={(e) => setReason(e.target.value)}
            className="h-11 min-w-0 rounded-lg border border-gray-200 bg-white px-3 text-base font-semibold text-gray-700 outline-none focus:ring-3 focus:ring-accent-500/20 md:h-10 md:text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
          >
            <option value="">All</option>
            {REASONS.map((r) => <option key={r.reason} value={r.reason}>{r.option}</option>)}
          </select>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          aria-label="Reload the list"
          title="Reload the list"
          className="shine flex size-10 items-center justify-center rounded-md border border-accent-100 bg-accent-50 text-accent-600 transition-[background-color,color,transform] hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 active:scale-90 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400"
        >
          <FaSync className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      </div>

      {/* What a Check again or Refresh answered; always mounted so screen readers pick it up */}
      <p aria-live="polite" role="status" className="min-h-5 text-sm font-medium text-accent-700 dark:text-accent-400">
        {note && !note.bad ? note.text : ""}
      </p>
      {/* A failed action is announced at once */}
      {note?.bad ? (
        <p role="alert" className="text-sm font-medium text-error-600 dark:text-error-400">{note.text}</p>
      ) : null}

      {/* A failed refresh or Load more keeps the rows already loaded */}
      {isError && data ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
          <span>{getApiErrorMessage(error, isFetchNextPageError ? "Could not load more." : "Could not refresh the list.")}</span>
          <button type="button" onClick={() => (isFetchNextPageError ? fetchNextPage() : refetch())}
            className="h-9 max-md:h-10 rounded bg-white px-3 text-xs font-semibold text-error-700 ring-1 ring-inset ring-error-200 transition-colors hover:bg-error-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-error-500/30 dark:bg-transparent dark:text-error-400 dark:ring-error-500/30">
            Try again
          </button>
        </div>
      ) : null}

      {list}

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

      {booking ? (
        <BookOrderModal
          orderId={booking.orderId}
          invoiceId={booking.invoice}
          retryShipmentId={booking.shipmentId}
          onBooked={() => setNote({ text: `${booking.invoice}: Booked`, bad: false })}
          onClose={() => {
            setBooking(null);
            settled();
          }}
        />
      ) : null}
      {resolving ? (
        <ResolveBookingDialog
          shipment={resolving}
          onClose={() => setResolving(null)}
          onResolved={(next: Shipment) => {
            const text = next.status === "booking" || next.status === "unknown_booking" ? unknownBookingLabel(next.provider) : "Booked";
            setNote({ text: `${resolving.invoice}: ${text}`, bad: false });
            settled();
          }}
        />
      ) : null}
      {shipmentId ? <ShipmentDetailModal shipmentId={shipmentId} onClose={close} /> : null}
    </div>
  );
}
