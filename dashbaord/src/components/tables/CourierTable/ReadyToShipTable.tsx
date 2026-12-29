import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Link, useSearchParams } from "react-router";
import moment from "moment";
import { FaEye, FaSearch, FaSync, FaTimes } from "react-icons/fa";
import { TbAlertTriangle, TbRotateClockwise, TbTruckDelivery } from "react-icons/tb";
import { usePermission } from "../../../hooks/usePermission";
import useIsMobile from "../../../hooks/useIsMobile";
import useDebounce from "../../../hooks/useDebounce";
import { getApiErrorMessage } from "../../../utils/apiError";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import MobileCardRow from "../../common/MobileCardRow";
import Tooltip from "../../ui/tooltip/Tooltip";
import BookOrderModal from "../../courier/booking/BookOrderModal";
import BulkBookBar from "../../courier/bulk/BulkBookBar";
import BulkConfirmModal, { type BulkProblem } from "../../courier/bulk/BulkConfirmModal";
import BulkProgressModal from "../../courier/bulk/BulkProgressModal";
import CourierPicker from "../../courier/booking/CourierPicker";
import { useCouriers } from "../../courier/hooks/useCouriers";
import { courierApi, courierErrorOf } from "../../courier/api";
import { ck } from "../../courier/queryKeys";
import { BOOKABLE_STATUSES, courierErrorText } from "../../courier/shipmentMeta";
import type { BulkOptions, ReadyOrder, ReadyQuery } from "../../courier/types";
import OrderDateFilter from "../OrderTable/OrderDateFilter";
import OrderStickerModal from "../OrderTable/OrderStickerModal";
import { dateRangeParams, type DateRange } from "../OrderTable/orderDates";
import Cod from "./Cod";

type BookableStatus = (typeof BOOKABLE_STATUSES)[number];
type Payment = "cod" | "paid";

const PAGE_SIZE = 50;
const STATUS_LABELS: Record<BookableStatus, string> = {
  Confirmed: "Confirmed",
  Packaging: "Packaging",
  CourierPending: "Courier pending",
};
const PAYMENT_OPTIONS: { value: Payment | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "cod", label: "COD" },
  { value: "paid", label: "Paid" },
];

const COLUMNS = ["Invoice", "Customer", "Phone", "Address", "COD", "Items", "Action"] as const;
// Customer and Address share what is left; the rest are sized to their content
const COLUMN_WIDTHS: Record<(typeof COLUMNS)[number], number | undefined> = {
  Invoice: 190, Customer: undefined, Phone: 130, Address: undefined, COD: 100, Items: 72, Action: 280,
};
const NUMERIC = new Set<string>(["COD", "Items"]);
const CELL = "px-4 py-3 align-middle overflow-hidden";
const HEAD = "px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Row actions (ui-redesign.md): 40 px tall, 4 px radius, one soft tone per action
const ACTION = "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 !rounded text-xs font-semibold transition-[background-color,color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30";
const BOOK = `${ACTION} px-4 bg-accent-500 text-white hover:bg-accent-600`;
const RETRY = `${ACTION} px-4 bg-warning-50 text-warning-700 hover:bg-warning-100 dark:bg-warning-500/15 dark:text-warning-400 dark:hover:bg-warning-500/25`;
const VIEW = `${ACTION} size-10 bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-900 dark:bg-white/5 dark:text-gray-400 dark:hover:bg-white/10`;

type Booking = { orderId: string; invoiceId: string | null; retryShipmentId: string | null };

const invoiceOf = (row: ReadyOrder) => row.invoiceId || `Order ${row.orderId.slice(-6)}`;

// Bulk booking (H4): at most the courier's bulkMax a batch (500 for Steadfast); Book rows ride as new bookings,
// Retry rows as retries
const DEFAULT_MAX_BULK = 500;
const capText = (max: number) => `Only the first ${max} can be booked at once`;
const isSelectable = (row: ReadyOrder) => row.eligible || Boolean(row.retryShipmentId);
const CHECKBOX = "size-4 shrink-0 cursor-pointer rounded border-gray-300 accent-accent-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600";

// H4 sends each skipped order's sentence; this copy of the single-booking reasons is only a fallback
const SKIP_TEXT: Record<string, string> = {
  NOT_FOUND: "Order not found.",
  ALREADY_SHIPPED: "This order already has an active shipment.",
  ORDER_STATUS: "The order's status can't be booked.",
  NO_INVOICE: "This order has no invoice number.",
  UNPAID_ONLINE_ORDER: "An online-payment order must be paid before it ships.",
  INVALID_AMOUNT: "The order's amount is not a valid COD amount.",
  INVALID_FIELDS: "Fix the shipping details on the order first.",
  RETURN_RECEIVED: "A return of this order was already received into stock. Create a new order to send it again.",
  UNCONFIRMED_ELSEWHERE: "Another courier could not confirm an earlier booking of this order. Check it with that courier first.",
};

const NOTHING_BOOKED = "Nothing was booked. Your selection is kept.";
const MAY_HAVE_STARTED = "Some orders may have been sent. Check Shipments before booking again.";

// Only a coded 4xx or 503 is H4 refusing before anything is queued (not eligible, rate limit,
// disabled, suspended). Any other 5xx may follow a queued chunk: a 502 COURIER_UNAVAILABLE can come
// after chunk 0 was queued and claimed, and a proxy 502/504 or no answer may have reached H4 at all
const bulkProblemOf = (error: unknown, rows: ReadyOrder[]): BulkProblem => {
  const e = courierErrorOf(error);
  if (e.status === null) return { message: "No answer from the server.", note: MAY_HAVE_STARTED };
  if (!e.code) return { message: e.message || "The server did not finish the request.", note: MAY_HAVE_STARTED };
  if (e.code === "SHIPMENT_NOT_ELIGIBLE") {
    // F15: H4 puts the reasons in data.skipped, not data.reasons
    const skipped = Array.isArray(e.data?.skipped) ? (e.data.skipped as { orderId?: unknown; reason?: unknown; message?: unknown }[]) : [];
    const invoices = new Map(rows.map((r) => [r.orderId, invoiceOf(r)]));
    const reasons = skipped.slice(0, 3).map((s) => {
      const orderId = String(s.orderId ?? "");
      const code = typeof s.reason === "string" ? s.reason : "";
      const text = typeof s.message === "string" && s.message ? s.message : SKIP_TEXT[code] ?? "Not ready to book.";
      return { orderId, invoice: invoices.get(orderId) ?? `Order ${orderId.slice(-6)}`, text };
    });
    return { message: "None of these orders can be booked now.", reasons };
  }
  // H4's enqueue failure is a 502 COURIER_UNAVAILABLE whose own message is the honest one (nothing retries by itself)
  const message = e.code === "COURIER_UNAVAILABLE" ? e.message || "Could not queue the booking. Try again." : courierErrorText(e.code, e.message);
  const refusedBeforeQueue = e.status !== null && ((e.status >= 400 && e.status < 500) || e.status === 503);
  // After a possible queue the headline is the warning; the server's own words sit below it
  return refusedBeforeQueue ? { message, note: NOTHING_BOOKED } : { message: MAY_HAVE_STARTED, note: message };
};

// The most specific thing wrong with a row: a field message beats the general reason
// A retry row seen without the Retry button gets neutral copy, not "Retry it"
const RETRY_TEXT = "The last booking failed";
const reasonOf = (row: ReadyOrder) => {
  const fieldMessages = Object.values(row.fields ?? {}).flat().filter(Boolean);
  // The tooltip of a retry row keeps the field messages: they say what to fix before the retry works
  if (row.retryShipmentId) return { text: RETRY_TEXT, all: [RETRY_TEXT, ...fieldMessages].join("\n") };
  const reasonMessages = row.reasons.map((r) => r.message).filter(Boolean);
  return {
    text: fieldMessages[0] ?? reasonMessages[0] ?? "Not ready to book",
    all: [...reasonMessages, ...fieldMessages].join("\n"),
  };
};

const formatDate = (value: string | null) => (value && moment(value).isValid() ? moment(value).format("DD MMM YYYY") : "—");
const formatTime = (value: string | null) => (value && moment(value).isValid() ? moment(value).format("hh:mm:ss A") : "");

const InvoiceCell = ({ row }: { row: ReadyOrder }) => (
  <div className="min-w-0">
    <Link
      to={`/orderdetails/${row.orderId}`}
      className="block truncate rounded font-mono text-sm font-semibold text-gray-800 hover:text-accent-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 dark:text-white/90 dark:hover:text-accent-400"
    >
      {invoiceOf(row)}
    </Link>
    <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-300">{formatDate(row.createdAt)}</p>
    <p className="text-[11px] text-gray-400 dark:text-gray-500">{formatTime(row.createdAt)}</p>
  </div>
);

const ReasonChip = ({ row, id }: { row: ReadyOrder; id?: string }) => {
  const reason = reasonOf(row);
  return (
    <span
      id={id}
      title={reason.all || reason.text}
      className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-warning-50 px-2.5 py-1 text-xs font-medium text-warning-700 ring-1 ring-inset ring-warning-500/20 dark:bg-warning-500/15 dark:text-warning-400"
    >
      <TbAlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{reason.text}</span>
    </span>
  );
};

const RowActions = ({ row, canBook, onBook, tooltips, reasonId, stale }: {
  row: ReadyOrder;
  canBook: boolean;
  stale: boolean;
  onBook: (booking: Booking) => void;
  tooltips: boolean;
  reasonId?: string;
}) => {
  const invoice = invoiceOf(row);
  if (canBook && row.retryShipmentId) {
    return (
      <button type="button" className={`${RETRY} disabled:cursor-not-allowed disabled:opacity-50`} disabled={stale} aria-label={`Retry ${invoice}`}
        onClick={() => onBook({ orderId: row.orderId, invoiceId: row.invoiceId, retryShipmentId: row.retryShipmentId })}>
        <TbRotateClockwise className="size-4" aria-hidden="true" />
        Retry
      </button>
    );
  }
  if (canBook && row.eligible) {
    return (
      <button type="button" className={`${BOOK} disabled:cursor-not-allowed disabled:opacity-50`} disabled={stale} aria-label={`Book ${invoice}`}
        onClick={() => onBook({ orderId: row.orderId, invoiceId: row.invoiceId, retryShipmentId: null })}>
        <TbTruckDelivery className="size-4" aria-hidden="true" />
        Book
      </button>
    );
  }
  const view = (
    <Link to={`/orderdetails/${row.orderId}`} className={VIEW} aria-label={`View order ${invoice}`}>
      <FaEye className="size-3.5" aria-hidden="true" />
    </Link>
  );
  return (
    <>
      {!row.eligible ? <ReasonChip row={row} id={reasonId} /> : null}
      {tooltips ? <Tooltip text="View order">{view}</Tooltip> : view}
    </>
  );
};

const RowCheckbox = ({ row, checked, onToggle, reasonId, stale }: {
  row: ReadyOrder;
  stale: boolean;
  checked: boolean;
  onToggle: (row: ReadyOrder) => void;
  reasonId: string;
}) => {
  const selectable = isSelectable(row);
  return (
    <input
      type="checkbox"
      className={CHECKBOX}
      aria-label={`Select order ${invoiceOf(row)}`}
      checked={selectable && checked}
      disabled={!selectable || stale}
      aria-describedby={selectable ? undefined : reasonId}
      onChange={() => onToggle(row)}
    />
  );
};

const SelectAll = ({ selected, selectable, onToggle, label, stale, max }: {
  stale: boolean;
  max: number;
  selected: number;
  selectable: number;
  onToggle: () => void;
  label?: string;
}) => {
  const ref = useRef<HTMLInputElement | null>(null);
  const full = selected > 0 && selected >= Math.min(selectable, max);
  const partial = selected > 0 && !full;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  const input = (
    <input
      ref={ref}
      type="checkbox"
      className={CHECKBOX}
      aria-label={label ? undefined : "Select all loaded"}
      checked={full}
      disabled={selectable === 0 || stale}
      onChange={onToggle}
    />
  );
  if (!label) return input;
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300">
      {input}
      {label}
    </label>
  );
};

const SkeletonRows = () => (
  <div role="status" aria-busy="true" aria-label="Loading orders" className="animate-pulse space-y-2">
    {Array.from({ length: 6 }).map((_, i) => (
      <div key={i} className="h-16 rounded-xl bg-gray-100 dark:bg-white/5" />
    ))}
  </div>
);

export default function ReadyToShipTable() {
  const canBook = usePermission("courier-delivery", "add");
  const isMobile = useIsMobile();
  const [params, setParams] = useSearchParams();

  // Filters live in the URL so a filtered view survives reload and can be shared
  const urlQ = params.get("q") ?? "";
  const statusParam = params.get("status");
  const status = (BOOKABLE_STATUSES as readonly string[]).includes(statusParam ?? "") ? (statusParam as BookableStatus) : "";
  const paymentParam = params.get("payment");
  const payment: Payment | "" = paymentParam === "cod" || paymentParam === "paid" ? paymentParam : "";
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

  // The courier the list is checked against and Book / bulk book with. With one courier none is named and the
  // server uses its default, exactly as before couriers were choosable.
  const { couriers, defaultProvider } = useCouriers();
  const [chosenProvider, setChosenProvider] = useState<string | null>(null);
  const provider = couriers.length > 1 ? chosenProvider ?? defaultProvider : null;
  // The courier a bulk batch goes to: the chosen one, or the only one connected
  const courier = couriers.find((c) => c.provider === provider) ?? (couriers.length === 1 ? couriers[0] : null);
  const MAX_BULK = courier?.capabilities.bulkMax ?? DEFAULT_MAX_BULK;

  const query: ReadyQuery = useMemo(() => ({
    ...(urlQ && { q: urlQ }),
    ...dateRangeParams(dates),
    ...(status && { status }),
    ...(payment && { payment }),
    ...(provider && { provider }),
  }), [urlQ, dates, status, payment, provider]);

  const {
    data, isPending, isError, error, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError, isPlaceholderData,
  } = useInfiniteQuery({
    queryKey: ck.ready(query),
    queryFn: ({ pageParam }) => courierApi.ready({ ...query, cursor: pageParam, limit: PAGE_SIZE, sort: "oldest" }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 15_000,
    // A filter change keeps the rows on screen until the new ones arrive; the skeleton is for the first load only
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);

  const [booking, setBooking] = useState<Booking | null>(null);
  const [stickerId, setStickerId] = useState<string | null>(null);

  // Bulk selection: order ids, kept across Load more, dropped on a filter change or when a row leaves the list
  const queryClient = useQueryClient();
  const reasonPrefix = useId();
  const reasonIdOf = (row: ReadyOrder) => `${reasonPrefix}-reason-${row.orderId}`;
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<BulkProblem | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const startLock = useRef(false);
  // What the last Start sent: the confirm keeps showing it if a refetch empties the selection meanwhile
  const sentRows = useRef<ReadyOrder[]>([]);

  useEffect(() => {
    setSelected((prev) => (prev.size === 0 ? prev : new Set()));
    setConfirming(false);
  }, [query]);
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0 || isPlaceholderData) return prev.size === 0 ? prev : new Set();
      const present = new Set(rows.filter(isSelectable).map((r) => r.orderId));
      const kept = [...prev].filter((id) => present.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }, [rows, isPlaceholderData]);

  // Rows of the previous filter (placeholder) are never selectable: nothing is booked from a list the filter no longer shows
  const selectableRows = useMemo(() => (canBook && !isPlaceholderData ? rows.filter(isSelectable) : []), [rows, canBook, isPlaceholderData]);
  const selectedRows = useMemo(() => selectableRows.filter((r) => selected.has(r.orderId)), [selectableRows, selected]);
  // A refetch that empties the selection closes the confirm for good, so a later tick can't reopen it
  useEffect(() => {
    if (selectedRows.length === 0 && !starting && !problem) setConfirming(false);
  }, [selectedRows.length, starting, problem]);

  const capToast = () => toast(capText(MAX_BULK), { id: "bulk-cap" });
  const toggleRow = (row: ReadyOrder) => {
    if (!isSelectable(row) || isPlaceholderData) return;
    if (!selected.has(row.orderId) && selectedRows.length >= MAX_BULK) {
      capToast();
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(row.orderId)) next.delete(row.orderId);
      else next.add(row.orderId);
      return next;
    });
  };
  const toggleAll = () => {
    if (isPlaceholderData) return;
    const full = selectedRows.length > 0 && selectedRows.length >= Math.min(selectableRows.length, MAX_BULK);
    if (full) {
      setSelected(new Set());
      return;
    }
    if (selectableRows.length > MAX_BULK) capToast();
    setSelected(new Set(selectableRows.slice(0, MAX_BULK).map((r) => r.orderId)));
  };
  const clearSelection = () => setSelected(new Set());

  const openConfirm = () => {
    sentRows.current = [];
    setProblem(null);
    setConfirming(true);
  };
  const startBulk = async (options?: BulkOptions) => {
    // a double click lands before React re-renders the disabled Start button
    if (startLock.current) return;
    const batch = selectedRows.slice(0, MAX_BULK);
    if (batch.length === 0) return;
    startLock.current = true;
    sentRows.current = batch;
    setStarting(true);
    setProblem(null);
    try {
      const ids = batch.map((r) => r.orderId);
      // Named only when there is a choice or store-wide options; otherwise the server books its default as before
      const target = provider ?? (options ? courier?.provider ?? null : null);
      const result = target || options ? await courierApi.bulk(ids, target, options) : await courierApi.bulk(ids);
      setConfirming(false);
      // Only the orders that were queued leave the selection; the ones H4 skipped stay selected
      const skippedIds = new Set(result.skipped.map((s) => s.orderId));
      const sentIds = new Set(batch.map((r) => r.orderId));
      setSelected((prev) => new Set([...prev].filter((id) => !sentIds.has(id) || skippedIds.has(id))));
      setBatchId(result.batchId);
      queryClient.invalidateQueries({ queryKey: ck.readyAll() });
      const k = result.skipped.length;
      if (k > 0) toast(`${k} ${k === 1 ? "was" : "were"} skipped (already booked or not ready)`, { id: `bulk-skipped-${result.batchId}` });
    } catch (error) {
      setProblem(bulkProblemOf(error, batch));
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  };

  // Payment radiogroup: arrow keys move and select, only the checked radio is in the Tab order
  const paymentRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onPaymentKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = PAYMENT_OPTIONS.length - 1;
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next: number | null = null;
    if (event.key in step) next = (index + step[event.key] + PAYMENT_OPTIONS.length) % PAYMENT_OPTIONS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next === null) return;
    event.preventDefault();
    update({ payment: PAYMENT_OPTIONS[next].value });
    paymentRefs.current[next]?.focus();
  };

  const filtered = Boolean(urlQ || dates.from || dates.to || status || payment);
  const clearFilters = () => {
    setSearch("");
    update({ q: "", from: "", to: "", status: "", payment: "" });
  };

  // ListEmptyState quotes what was searched; with only filters set, name them instead
  const filterSummary = [
    urlQ,
    status && STATUS_LABELS[status],
    payment && PAYMENT_OPTIONS.find((o) => o.value === payment)?.label,
    (dates.from || dates.to) && [dates.from, dates.to].filter(Boolean).map((d) => moment(d).format("D MMM")).join(" – "),
  ].filter(Boolean).join(" · ");

  const emptyState = filtered ? (
    <ListEmptyState title="No orders ready" search={filterSummary} onClearSearch={clearFilters} />
  ) : (
    <ListEmptyState title="No orders ready" hint="Confirm orders first; they appear here when they can be booked." />
  );

  return (
    <div className="space-y-4">
      {provider ? (
        <div className="max-w-md">
          <CourierPicker value={provider} onChange={setChosenProvider} couriers={couriers} />
        </div>
      ) : null}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="group relative w-full xl:max-w-sm">
          <label htmlFor="ready-search" className="sr-only">Search invoice, name or phone</label>
          <FaSearch className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-400 transition group-focus-within:text-accent-500" aria-hidden="true" />
          <input
            id="ready-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice, name or phone"
            maxLength={100}
            className="h-11 w-full rounded-xl border border-gray-200 bg-white pl-10 pr-10 text-base text-gray-800 outline-none transition placeholder:text-gray-400 focus:border-accent-300 focus:ring-3 focus:ring-accent-500/20 md:text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 [&::-webkit-search-cancel-button]:hidden"
          />
          {search ? (
            <button type="button" onClick={() => { setSearch(""); update({ q: "" }); }} aria-label="Clear search text"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700 dark:hover:text-white">
              <FaTimes className="size-3" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <OrderDateFilter value={dates} onChange={(next) => update({ from: next.from, to: next.to })} />

          <label htmlFor="ready-status" className="sr-only">Status</label>
          <select
            id="ready-status"
            value={status}
            onChange={(e) => update({ status: e.target.value })}
            className="h-9 rounded-lg border-0 bg-gray-100 px-2.5 text-base font-semibold text-gray-700 outline-none transition focus:ring-3 focus:ring-accent-500/20 md:text-xs dark:bg-white/5 dark:text-gray-300"
          >
            <option value="">All bookable</option>
            {BOOKABLE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </select>

          <div role="radiogroup" aria-label="Payment" className="inline-flex rounded-lg bg-gray-100 p-1 dark:bg-white/5">
            {PAYMENT_OPTIONS.map((option, index) => (
              <button
                key={option.label}
                ref={(el) => { paymentRefs.current[index] = el; }}
                type="button"
                role="radio"
                aria-checked={payment === option.value}
                tabIndex={payment === option.value ? 0 : -1}
                onKeyDown={(event) => onPaymentKey(event, index)}
                onClick={() => update({ payment: option.value })}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 ${
                  payment === option.value
                    ? "bg-white text-gray-900 shadow-sm dark:bg-gray-800 dark:text-white"
                    : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => refetch()}
            aria-label="Refresh"
            title="Refresh"
            className="flex size-9 max-md:size-10 items-center justify-center rounded-md border border-accent-100 bg-accent-50 text-accent-600 transition-[background-color,color,transform] hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 active:scale-90 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400"
          >
            <FaSync className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex min-h-4 items-center gap-2">
        <p aria-live="polite" className="text-xs text-gray-500 dark:text-gray-400">
          {isPending ? "Loading orders…" : !data ? "" : (
            <>
              <span className="font-semibold text-gray-800 dark:text-white/90">{rows.length}</span>
              {" "}order{rows.length === 1 ? "" : "s"}{hasNextPage ? " loaded" : ""} · oldest first
            </>
          )}
        </p>
        {isPlaceholderData ? (
          <span role="status" aria-label="Updating orders" className="inline-flex">
            <FaSync className="size-3 animate-spin text-accent-500 motion-reduce:animate-none" aria-hidden="true" />
          </span>
        ) : null}
      </div>

      {/* A failed refresh or Load more keeps the rows already loaded */}
      {isError && data ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
          <span>{getApiErrorMessage(error, isFetchNextPageError ? "Could not load more orders." : "Could not refresh the orders.")}</span>
          <button type="button" onClick={() => (isFetchNextPageError ? fetchNextPage() : refetch())}
            className="h-9 max-md:h-10 rounded bg-white px-3 text-xs font-semibold text-error-700 ring-1 ring-inset ring-error-200 transition-colors hover:bg-error-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-error-500/30 dark:bg-transparent dark:text-error-400 dark:ring-error-500/30 dark:hover:bg-error-500/15">
            Try again
          </button>
        </div>
      ) : null}

      {isPending ? (
        <SkeletonRows />
      ) : isError && !data ? (
        <div className="py-16 text-center">
          <p role="alert" className="mb-4 font-semibold text-error-500">{getApiErrorMessage(error, "Could not load the orders.")}</p>
          <button type="button" onClick={() => refetch()}
            className="rounded bg-accent-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30">
            Try again
          </button>
        </div>
      ) : isMobile ? (
        <div aria-busy={isPlaceholderData || undefined} className={`${selectedRows.length > 0 ? "space-y-3 pb-24" : "space-y-3"} ${isPlaceholderData ? "opacity-60" : ""}`}>
        {canBook && rows.length > 0 ? (
          <SelectAll selected={selectedRows.length} selectable={selectableRows.length} onToggle={toggleAll} label="Select all loaded" stale={isPlaceholderData} max={MAX_BULK} />
        ) : null}
        <MobileCardList
          items={rows}
          getKey={(row) => row.orderId}
          empty={emptyState}
          renderCard={(row) => (
            <article aria-label={`Order ${invoiceOf(row)}`} className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  {canBook ? (
                    <span className="flex h-6 items-center">
                      <RowCheckbox row={row} checked={selected.has(row.orderId)} onToggle={toggleRow} reasonId={reasonIdOf(row)} stale={isPlaceholderData} />
                    </span>
                  ) : null}
                  <InvoiceCell row={row} />
                </div>
                <p className="text-base font-semibold tabular-nums text-gray-900 dark:text-white/90"><Cod value={row.codAmount} /></p>
              </div>
              <div className="divide-y divide-gray-50 dark:divide-white/[0.03]">
                <MobileCardRow label="Customer">{row.recipient.name || "—"}</MobileCardRow>
                <MobileCardRow label="Phone"><span className="font-mono">{row.recipient.phone || "—"}</span></MobileCardRow>
                <MobileCardRow label="Address">{row.recipient.address || "—"}</MobileCardRow>
                <MobileCardRow label="Items">{row.itemsCount}</MobileCardRow>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/[0.05]">
                <RowActions row={row} canBook={canBook} stale={isPlaceholderData} onBook={setBooking} tooltips={false} reasonId={reasonIdOf(row)} />
              </div>
            </article>
          )}
        />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
          <div className="max-w-full overflow-x-auto">
            <table aria-label="Ready to ship" aria-busy={isPlaceholderData || undefined} className={`w-full min-w-[1040px] table-fixed transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
              <caption className="sr-only">Orders ready to ship, oldest first</caption>
              <colgroup>
                {COLUMNS.map((column) => (
                  <col key={column} style={COLUMN_WIDTHS[column] ? { width: COLUMN_WIDTHS[column] } : undefined} />
                ))}
              </colgroup>
              <thead className="border-b border-gray-200 bg-gray-50 dark:border-white/[0.05] dark:bg-white/[0.02]">
                <tr>
                  {COLUMNS.map((column) => (
                    <th key={column} scope="col"
                      className={`${HEAD} ${NUMERIC.has(column) || column === "Action" ? "!text-right" : ""}`}>
                      {column === "Invoice" && canBook ? (
                        <span className="flex items-center gap-3">
                          <SelectAll selected={selectedRows.length} selectable={selectableRows.length} onToggle={toggleAll} stale={isPlaceholderData} max={MAX_BULK} />
                          {column}
                        </span>
                      ) : column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
                {rows.length === 0 ? (
                  <tr>
                    <td className="p-0" colSpan={COLUMNS.length}>{emptyState}</td>
                  </tr>
                ) : rows.map((row) => (
                  <tr key={row.orderId}
                    className={`transition-colors ${selected.has(row.orderId) && canBook ? "bg-accent-50/60 dark:bg-accent-500/[0.06]" : "hover:bg-gray-50 dark:hover:bg-white/[0.02]"}`}>
                    <td className={CELL}>
                      {canBook ? (
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="flex h-5 items-center">
                            <RowCheckbox row={row} checked={selected.has(row.orderId)} onToggle={toggleRow} reasonId={reasonIdOf(row)} stale={isPlaceholderData} />
                          </span>
                          <InvoiceCell row={row} />
                        </div>
                      ) : <InvoiceCell row={row} />}
                    </td>
                    <td className={`${CELL} truncate text-sm text-gray-800 dark:text-white/90`}>{row.recipient.name || "—"}</td>
                    <td className={`${CELL} font-mono text-sm text-gray-600 dark:text-gray-300`}>{row.recipient.phone || "—"}</td>
                    <td className={`${CELL} truncate text-sm text-gray-600 dark:text-gray-300`} title={row.recipient.address ?? undefined}>
                      {row.recipient.address || "—"}
                    </td>
                    <td className={`${CELL} text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-white/90`}><Cod value={row.codAmount} /></td>
                    <td className={`${CELL} text-right text-sm tabular-nums text-gray-600 dark:text-gray-300`}>{row.itemsCount}</td>
                    <td className={`${CELL} !overflow-visible`}>
                      <div className="flex min-w-0 items-center justify-end gap-2">
                        <RowActions row={row} canBook={canBook} stale={isPlaceholderData} onBook={setBooking} tooltips reasonId={reasonIdOf(row)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {hasNextPage && !isError && !isPlaceholderData ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
            className="h-10 rounded border border-gray-200 bg-white px-5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5"
          >
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}

      {canBook ? (
        <BulkBookBar count={selectedRows.length} max={MAX_BULK} onClear={clearSelection} onBook={openConfirm} busy={starting} label={courier?.label} />
      ) : null}

      {confirming && (selectedRows.length > 0 || sentRows.current.length > 0) ? (
        <BulkConfirmModal
          rows={selectedRows.length > 0 ? selectedRows : sentRows.current}
          courier={courier}
          onCancel={() => setConfirming(false)}
          onStart={startBulk}
          starting={starting}
          problem={problem}
        />
      ) : null}
      {batchId ? (
        <BulkProgressModal batchId={batchId} onClose={() => setBatchId(null)} onReopen={() => setBatchId(batchId)} />
      ) : null}

      {booking ? (
        <BookOrderModal
          orderId={booking.orderId}
          invoiceId={booking.invoiceId}
          retryShipmentId={booking.retryShipmentId}
          provider={provider}
          onClose={() => setBooking(null)}
          onPrintSticker={(orderId) => {
            setBooking(null);
            setStickerId(orderId);
          }}
        />
      ) : null}
      <OrderStickerModal orderId={stickerId} onClose={() => setStickerId(null)} />
    </div>
  );
}
