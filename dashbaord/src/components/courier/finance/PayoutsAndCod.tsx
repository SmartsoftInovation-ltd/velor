import { useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import moment from "moment";
import { FiDownload, FiEye, FiInbox } from "react-icons/fi";
import useIsMobile from "../../../hooks/useIsMobile";
import { getApiErrorMessage } from "../../../utils/apiError";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import OrderDateFilter from "../../tables/OrderTable/OrderDateFilter";
import { dateRangeParams, NO_DATES, type DateRange } from "../../tables/OrderTable/orderDates";
import { courierApi } from "../api";
import DateTimeStamp from "../DateTimeStamp";
import { Taka, takaRounded, unreconciledText } from "../money";
import { ck } from "../queryKeys";
import { shortText } from "../returns/returnsUi";
import StatCard from "../StatCard";
import type { CodRow, Payout, PayoutsQuery } from "../types";
import { HEAD, MONO, NUM, PANEL, Pill, StatusPill } from "./financeUi";
import PayoutDetailModal from "./PayoutDetailModal";

const PAGE_SIZE = 25;
const FIELD = "h-9 rounded-lg border border-gray-200 bg-white px-2.5 text-sm text-gray-800 focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";
// Row actions (action-buttons skill): 4 px radius, white with a border
const PLAIN = "shine inline-flex h-9 shrink-0 items-center justify-center gap-1.5 !rounded border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-600 transition-[background-color,color,transform] hover:bg-gray-50 hover:text-gray-900 active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 max-md:h-11 max-md:px-4 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5";
const MAIN = "shine inline-flex h-9 items-center justify-center gap-1.5 rounded border border-accent-100 bg-accent-50 px-3 text-xs font-semibold text-accent-700 transition-[background-color,transform] hover:bg-accent-100 active:scale-95 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 max-md:h-11 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400";
const MORE = "shine h-10 rounded border border-gray-200 bg-white px-5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5";
const PAYOUT_GRID = "grid grid-cols-[minmax(0,10rem)_minmax(0,7rem)_minmax(0,6rem)_minmax(0,6rem)_minmax(0,6rem)_minmax(8.5rem,1fr)_auto] items-center gap-4";
const COD_GRID = "grid grid-cols-[minmax(0,10rem)_minmax(0,10rem)_minmax(0,6rem)_minmax(0,6rem)_minmax(0,7rem)_minmax(0,10rem)] items-center gap-4";

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : takaRounded(n));

const Dash = () => <span className="text-sm text-gray-400"><span aria-hidden="true">—</span><span className="sr-only">not reported</span></span>;
const PayoutStatus = ({ status }: { status: Payout["status"] }) => (
  <Pill tone={status === "paid" ? "success" : "warning"}>{status === "paid" ? "Paid" : "Ready"}</Pill>
);

const LoadMore = ({ label, busy, onClick }: { label: string; busy: boolean; onClick: () => void }) => (
  <div className="flex justify-center py-3">
    <button type="button" onClick={onClick} disabled={busy} aria-label={label} className={MORE}>{busy ? "Loading…" : "Load more"}</button>
  </div>
);

const Failure = ({ text, onRetry }: { text: string; onRetry: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
    <span>{text}</span>
    <button type="button" onClick={onRetry} className="h-9 rounded bg-white px-3 text-xs font-semibold ring-1 ring-inset ring-error-200 dark:bg-transparent">Try again</button>
  </div>
);

/** Payouts and COD: what Steadfast owes and has paid, the payment list, and the per-parcel COD report with a CSV export */
export default function PayoutsAndCod() {
  const isMobile = useIsMobile();
  const [range, setRange] = useState<DateRange>(NO_DATES);
  const [status, setStatus] = useState<"" | "ready" | "paid">("");
  const [opened, setOpened] = useState<string | null>(null);
  const dates = useMemo(() => dateRangeParams(range), [range]);

  const payoutQuery = useMemo<PayoutsQuery>(() => ({ ...(status && { status }), ...dates }), [status, dates]);
  const payouts = useInfiniteQuery({
    queryKey: ck.payouts(payoutQuery),
    queryFn: ({ pageParam }) => courierApi.payouts({ ...payoutQuery, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 60_000,
  });
  const cod = useInfiniteQuery({
    queryKey: ck.codReport(dates),
    queryFn: ({ pageParam }) => courierApi.codReport({ ...dates, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 60_000,
  });
  const balance = useQuery({ queryKey: ck.balance(), queryFn: courierApi.balance, staleTime: 60_000, retry: false });

  const payoutRows = useMemo(() => payouts.data?.pages.flatMap((p) => p.items) ?? [], [payouts.data]);
  const codRows = useMemo(() => cod.data?.pages.flatMap((p) => p.items) ?? [], [cod.data]);
  const summary = cod.data?.pages[0]?.summary;
  const lastSyncedAt = payouts.data?.pages[0]?.lastSyncedAt ?? null;
  const filtered = Boolean(status || range.from || range.to);

  // CSV: one export at a time; the ref stops a double click before the disabled state has rendered
  const exporting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportNote, setExportNote] = useState("");
  const exportCsv = async () => {
    if (exporting.current) return;
    exporting.current = true;
    setBusy(true);
    setExportError("");
    setExportNote("");
    try {
      const { blob, truncated, unreconciled } = await courierApi.codReportCsv(dates);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `steadfast-cod-${range.from || "all"}-${range.to || "all"}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      const notes = [];
      if (truncated) notes.push("Truncated: the file stops at the row limit, so narrow the date range and export again.");
      if (unreconciled && unreconciled > 0) {
        notes.push(`The file ends with a note: it excludes ${takaRounded(unreconciled)} from parcels delivered before payout tracking started.`);
      }
      setExportNote(notes.join(" "));
    } catch (e) {
      setExportError(shortText(getApiErrorMessage(e, "Could not export the COD report.")));
    } finally {
      exporting.current = false;
      setBusy(false);
    }
  };

  const open = (p: Payout) => (
    <button type="button" className={PLAIN} aria-label={`Open ${p.paymentId}`} onClick={() => setOpened(p.paymentId)}>
      <FiEye className="size-3.5" aria-hidden="true" />Open
    </button>
  );

  const payoutList = payouts.isPending ? (
    <div role="status" aria-busy="true" aria-label="Loading payouts" className="h-24 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
  ) : payoutRows.length === 0 ? (
    <ListEmptyState
      icon={<FiInbox />}
      title={filtered ? "No payouts match these filters" : "No payouts synced yet (synced nightly)"}
      hint={filtered ? "Clear the status or dates to see every payout." : undefined}
    />
  ) : isMobile ? (
    <MobileCardList items={payoutRows} getKey={(p) => p.paymentId} renderCard={(p) => (
      <article aria-label={`Payout ${p.paymentId}`} className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <p className={MONO}>{shortText(p.paymentId, 40)}</p>
          <PayoutStatus status={p.status} />
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div><dt className={HEAD}>Method</dt><dd className="truncate text-gray-700 dark:text-gray-300">{p.method ? shortText(p.method, 30) : "—"}</dd></div>
          <div><dt className={HEAD}>Amount</dt><dd className={NUM}>{money(p.amount)}</dd></div>
          <div><dt className={HEAD}>Charges</dt><dd className={NUM}>{money(p.charges)}</dd></div>
          <div><dt className={HEAD}>Paid at</dt><dd><DateTimeStamp iso={p.paidAt} className="text-xs font-semibold text-gray-600 dark:text-gray-300" /></dd></div>
        </dl>
        <div className="flex justify-end border-t border-gray-100 pt-3 dark:border-white/[0.05]">{open(p)}</div>
      </article>
    )} />
  ) : (
    <div className={`overflow-x-auto ${PANEL}`}>
      <div role="table" aria-label="Payouts" className="min-w-[52rem]">
        <div role="row" className={`${PAYOUT_GRID} border-b border-gray-100 px-4 py-2.5 ${HEAD} dark:border-white/[0.05]`}>
          <span role="columnheader">Payment</span><span role="columnheader">Method</span><span role="columnheader" className="text-right">Amount</span>
          <span role="columnheader" className="text-right">Charges</span><span role="columnheader">Status</span><span role="columnheader">Paid at</span>
          <span role="columnheader" className="text-right">Action</span>
        </div>
        <div role="rowgroup" className="divide-y divide-gray-100 dark:divide-white/[0.06]">
          {payoutRows.map((p) => (
            <div key={p.paymentId} role="row" className={`${PAYOUT_GRID} px-4 py-3`}>
              <p role="cell" className={MONO}>{shortText(p.paymentId, 40)}</p>
              <p role="cell" className="truncate text-sm text-gray-700 dark:text-gray-300">{p.method ? shortText(p.method, 30) : "—"}</p>
              <p role="cell" className={`${NUM} text-right`}>{money(p.amount)}</p>
              <p role="cell" className={`${NUM} text-right`}>{money(p.charges)}</p>
              <div role="cell"><PayoutStatus status={p.status} /></div>
              <div role="cell"><DateTimeStamp iso={p.paidAt} className="text-xs font-semibold text-gray-600 dark:text-gray-300" /></div>
              <div role="cell" className="flex justify-end">{open(p)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const codCard = (r: CodRow) => (
    <article aria-label={`COD ${r.invoice}`} className="space-y-2">
      <div className="flex items-start justify-between gap-3"><p className={MONO}>{shortText(r.invoice, 40)}</p><StatusPill status={r.status} /></div>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div><dt className={HEAD}>COD</dt><dd className={NUM}>{money(r.cod)}</dd></div>
        <div><dt className={HEAD}>Collected</dt><dd className={NUM}>{collected(r)}</dd></div>
        <div><dt className={HEAD}>Delivery charge</dt><dd className={NUM}>{r.deliveryCharge === null ? <Dash /> : money(r.deliveryCharge)}</dd></div>
        <div><dt className={HEAD}>Payment</dt><dd className="truncate font-mono text-xs text-gray-700 dark:text-gray-300">{r.payment ? shortText(r.payment, 30) : "—"}</dd></div>
      </dl>
    </article>
  );
  // Approval-pending money is not collected until Steadfast confirms
  const collected = (r: CodRow) => (r.status === "awaiting_approval" || r.collected === null ? "—" : money(r.collected));

  const codList = cod.isPending ? (
    <div role="status" aria-busy="true" aria-label="Loading COD report" className="h-24 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
  ) : codRows.length === 0 ? (
    <ListEmptyState icon={<FiInbox />} title="No COD parcels in this range" />
  ) : isMobile ? (
    <MobileCardList items={codRows} getKey={(r) => r.id} renderCard={codCard} />
  ) : (
    <div className={`overflow-x-auto ${PANEL}`}>
      <div role="table" aria-label="COD report" className="min-w-[48rem]">
        <div role="row" className={`${COD_GRID} border-b border-gray-100 px-4 py-2.5 ${HEAD} dark:border-white/[0.05]`}>
          <span role="columnheader">Invoice</span><span role="columnheader">Status</span><span role="columnheader" className="text-right">COD</span>
          <span role="columnheader" className="text-right">Collected</span><span role="columnheader" className="text-right">Delivery charge</span>
          <span role="columnheader">Payment</span>
        </div>
        <div role="rowgroup" className="divide-y divide-gray-100 dark:divide-white/[0.06]">
          {codRows.map((r) => (
            <div key={r.id} role="row" className={`${COD_GRID} px-4 py-3`}>
              <p role="cell" className={MONO}>{shortText(r.invoice, 40)}</p>
              <div role="cell"><StatusPill status={r.status} /></div>
              <p role="cell" className={`${NUM} text-right`}>{money(r.cod)}</p>
              <p role="cell" className={`${NUM} text-right`}>{collected(r)}</p>
              <p role="cell" className={`${NUM} text-right`}>{r.deliveryCharge === null ? <Dash /> : money(r.deliveryCharge)}</p>
              <p role="cell" className="truncate font-mono text-xs text-gray-700 dark:text-gray-300">{r.payment ? shortText(r.payment, 30) : "—"}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <OrderDateFilter value={range} onChange={(next) => { setRange(next); setExportNote(""); setExportError(""); }} />
          <div>
            <label htmlFor="payout-status" className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">Status</label>
            <select id="payout-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={FIELD}>
              <option value="">All</option><option value="ready">Ready</option><option value="paid">Paid</option>
            </select>
          </div>
        </div>
        <button type="button" onClick={exportCsv} disabled={busy} className={MAIN}>
          <FiDownload className="size-3.5" aria-hidden="true" />{busy ? "Exporting…" : "Export CSV"}
        </button>
      </div>
      <div role="status" aria-label="Export result" className={exportNote ? "rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/15 dark:text-warning-400" : "sr-only"}>{exportNote}</div>
      {exportError ? <div role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400">{exportError}</div> : null}

      {cod.isError && !summary ? <Failure text="Could not load the COD summary." onRetry={() => cod.refetch()} /> : null}
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatCard label="Balance">
            {balance.isPending ? <span className="text-base text-gray-400">…</span>
              : balance.isError || !balance.data ? <span className="text-base font-medium text-gray-500 dark:text-gray-400">Balance unavailable</span>
              : <span className={balance.data.balance < 0 ? "text-error-600 dark:text-error-400" : ""}><Taka value={balance.data.balance} /></span>}
          </StatCard>
          {summary ? (
            <>
              <StatCard label="COD booked"><Taka value={summary.booked} /></StatCard>
              <StatCard label="Delivered"><Taka value={summary.delivered} /></StatCard>
              <StatCard label="Paid out"><Taka value={summary.paidOut} /></StatCard>
              <StatCard
                label="Outstanding"
                hint={unreconciledText(summary.unreconciled)
                  ? `Delivered, not yet paid out. Excludes ${unreconciledText(summary.unreconciled)}`
                  : "Delivered, not yet paid out"}
              >
                <Taka value={summary.outstanding} />
              </StatCard>
            </>
          ) : cod.isPending ? (
            <div role="status" aria-busy="true" aria-label="Loading summary" className="col-span-2 grid animate-pulse grid-cols-2 gap-3 lg:col-span-4 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-xl bg-gray-100 dark:bg-white/5" />)}
            </div>
          ) : null}
        </div>
        {summary ? <StatCard label="Awaiting confirmation" hint="Not counted as delivered until Steadfast confirms"><Taka value={summary.awaitingApproval} /></StatCard> : null}
      </div>

      <section aria-labelledby="payouts-h" className="space-y-3">
        <h2 id="payouts-h" className="text-sm font-semibold text-gray-900 dark:text-white/90">Payouts</h2>
        {payouts.isError && payoutRows.length === 0 ? <Failure text="Could not load the payouts." onRetry={() => payouts.refetch()} /> : payoutList}
        {payouts.isFetchNextPageError ? <Failure text="Could not load more payouts." onRetry={() => payouts.fetchNextPage()} /> : null}
        {payouts.hasNextPage ? <LoadMore label="Load more payouts" busy={payouts.isFetchingNextPage} onClick={() => payouts.fetchNextPage()} /> : null}
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Synced nightly at 02:30 and when Steadfast sends a payment webhook.{" "}
          {lastSyncedAt ? `Last sync ${moment(lastSyncedAt).format("DD MMM YYYY, hh:mm:ss A")}.` : "Not synced yet."}
        </p>
      </section>

      <section aria-labelledby="cod-h" className="space-y-3">
        <h2 id="cod-h" className="text-sm font-semibold text-gray-900 dark:text-white/90">COD report</h2>
        {cod.isError && codRows.length === 0 ? null : codList}
        {cod.isFetchNextPageError ? <Failure text="Could not load more COD rows." onRetry={() => cod.fetchNextPage()} /> : null}
        {cod.hasNextPage ? <LoadMore label="Load more COD rows" busy={cod.isFetchingNextPage} onClick={() => cod.fetchNextPage()} /> : null}
      </section>

      {opened ? <PayoutDetailModal paymentId={opened} onClose={() => setOpened(null)} /> : null}
    </div>
  );
}
