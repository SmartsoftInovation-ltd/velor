import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import moment from "moment";
import { FiInbox } from "react-icons/fi";
import { usePermission } from "../../../hooks/usePermission";
import ListEmptyState from "../../common/ListEmptyState";
import OrderDateFilter from "../../tables/OrderTable/OrderDateFilter";
import { dateRangeParams, type DateRange } from "../../tables/OrderTable/orderDates";
import { courierApi, courierErrorOf } from "../api";
import { Taka, takaRounded, unreconciledText } from "../money";
import { ck } from "../queryKeys";
import StatCard from "../StatCard";
import type { AttentionReason, Overview, OverviewQuery } from "../types";
import { shortText } from "../returns/returnsUi";
import DailyChart from "./DailyChart";

const REASON_LABELS: Record<AttentionReason, string> = {
  failed: "Booking failed", stalled: "Stalled", unknown: "Checking with Steadfast", exception: "Exception",
  "provider-cancel-request": "Asked to cancel", stale: "Not updated for 45+ days",
};
const PANEL = "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-white/[0.03]";
const ROW_LINK = "flex items-center justify-between gap-3 rounded px-2 py-2.5 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 dark:hover:bg-white/5";
const MONO = "truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90";

const thisMonth = (): DateRange => ({
  from: moment().startOf("month").format("YYYY-MM-DD"),
  to: moment().endOf("month").format("YYYY-MM-DD"),
});

const MAX_DAYS = 366;

const total = (c: Overview["counts"]) => Object.values(c).reduce((a, b) => a + b, 0);

/** A rate or hour figure; a dash with screen reader text when the store has no finished parcels yet */
const Figure = ({ value, suffix }: { value: number | null; suffix: string }) =>
  value === null ? (
    <><span aria-hidden="true">—</span><span className="sr-only"> not available yet</span></>
  ) : <>{value}{suffix}</>;

/** The Courier Overview: this store's own numbers for a date range, no Steadfast call except the balance */
export default function CourierOverview() {
  const canEdit = usePermission("courier-delivery", "edit");
  const [range, setRange] = useState<DateRange>(thisMonth);
  const query = useMemo(() => dateRangeParams(range) as OverviewQuery, [range]);

  const overview = useQuery({ queryKey: ck.overview(query), queryFn: () => courierApi.overview(query), staleTime: 60_000 });
  const balance = useQuery({ queryKey: ck.balance(), queryFn: courierApi.balance, staleTime: 60_000, retry: false });
  const attention = useQuery({
    queryKey: ck.attention({ limit: 5 }), queryFn: () => courierApi.attention({ limit: 5 }), staleTime: 60_000, enabled: canEdit,
  });

  const data = overview.data;
  const counts = data?.counts;
  // Failed bookings never reached Steadfast, so they are not "booked"
  const booked = counts ? total(counts) - counts.failed : 0;
  const empty = !!counts && total(counts) === 0;

  const [rangeError, setRangeError] = useState("");
  // The backend refuses more than 366 days (and to before from); say so here instead of failing on a request that can never work
  const onRange = (next: DateRange) => {
    const def = thisMonth();
    const from = next.from || def.from;
    const to = next.to || def.to;
    if (moment(to, "YYYY-MM-DD").diff(moment(from, "YYYY-MM-DD"), "days") >= MAX_DAYS) {
      setRangeError(`The range can be at most ${MAX_DAYS} days. Pick a shorter one.`);
      return;
    }
    setRangeError("");
    setRange({ from, to });
  };
  // A 400 carries the reason in data.reason; show it, bounded
  const loadError = (() => {
    if (!overview.isError) return "";
    const e = courierErrorOf(overview.error);
    const reason = e.status === 400 && typeof e.data?.reason === "string" ? e.data.reason : "";
    return shortText(reason || (e.status === 400 ? e.message : "") || "Could not load the overview.");
  })();
  const retryable = !(overview.isError && courierErrorOf(overview.error).status === 400);

  const cards = !data || !counts ? (
    <div role="status" aria-busy="true" aria-label="Loading overview" className="grid animate-pulse grid-cols-2 gap-3 lg:grid-cols-6">
      {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="h-24 rounded-xl bg-gray-100 dark:bg-white/5" />)}
    </div>
  ) : (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
      <StatCard label="Booked" hint="Parcels created in this range, every status except failed">{booked}</StatCard>
      <StatCard label="In transit" hint={counts.awaitingApproval ? `${counts.awaitingApproval} awaiting confirmation` : undefined}>{counts.inTransit}</StatCard>
      <StatCard label="Delivered" hint={counts.partiallyDelivered ? `Includes ${counts.partiallyDelivered} partly delivered` : undefined}>
        {counts.delivered + counts.partiallyDelivered}
      </StatCard>
      <StatCard label="Cancelled">{counts.cancelled}</StatCard>
      <StatCard label="Attention" hint="Whole store" to={canEdit ? "/courier/attention" : undefined}>{data.attention}</StatCard>
      <StatCard label="Balance">
        {balance.isPending ? <span className="text-base text-gray-400">…</span>
          : balance.isError || !balance.data ? <span className="text-base font-medium text-gray-500 dark:text-gray-400">Balance unavailable</span>
          : <span className={balance.data.balance < 0 ? "text-error-600 dark:text-error-400" : ""}>{takaRounded(balance.data.balance)}</span>}
      </StatCard>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500 dark:text-gray-400">Cards and rates count parcels created in the range.</p>
        <OrderDateFilter value={range} onChange={onRange} />
      </div>
      {rangeError ? <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400">{rangeError}</p> : null}

      {overview.isError && !data ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-400">
          <span>{loadError}</span>
          {retryable ? <button type="button" onClick={() => overview.refetch()} className="h-9 rounded bg-white px-3 text-xs font-semibold ring-1 ring-inset ring-error-200 dark:bg-transparent">Try again</button> : null}
        </div>
      ) : cards}

      {data ? (
        <>
          <p data-testid="summary-line" className="text-sm text-gray-700 dark:text-gray-300">
            Success rate <strong className="font-semibold tabular-nums"><Figure value={data.successRate} suffix="%" /></strong>
            <span aria-hidden="true"> · </span>
            Avg. time to deliver <strong className="font-semibold tabular-nums"><Figure value={data.avgHoursToDeliver} suffix=" h" /></strong>
            <span aria-hidden="true"> · </span>
            COD outstanding <strong className="font-semibold tabular-nums"><Taka value={data.cod.outstanding} /></strong>
          </p>
          {unreconciledText(data.cod.unreconciled) ? (
            <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">COD outstanding excludes {unreconciledText(data.cod.unreconciled)}</p>
          ) : null}

          <section aria-labelledby="overview-daily" className={PANEL}>
            <h2 id="overview-daily" className="text-sm font-semibold text-gray-900 dark:text-white/90">Daily shipments</h2>
            <p className="mb-3 mt-1 text-xs text-gray-500 dark:text-gray-400">
              Booked counts parcels by the day they were booked. Delivered and cancelled count by the day Steadfast gave the final result,
              so the daily totals will not add up to the cards. Attention covers the whole store, not the range.
            </p>
            {empty ? <ListEmptyState icon={<FiInbox />} title="No shipments in this range" hint="Pick a wider range, or book a parcel from Ready to Ship." /> : <DailyChart daily={data.daily} />}
          </section>

          <div className={`grid gap-4 ${canEdit ? "lg:grid-cols-2" : ""}`}>
            {canEdit ? (
              <section aria-labelledby="overview-attention" className={PANEL}>
                <h2 id="overview-attention" className="mb-2 text-sm font-semibold text-gray-900 dark:text-white/90">Needs attention</h2>
                {attention.isPending ? <p className="px-2 py-3 text-sm text-gray-500">Loading…</p>
                  : attention.isError ? <p className="px-2 py-3 text-sm text-gray-500 dark:text-gray-400">Could not load this list.</p>
                  : attention.data.items.length === 0 ? <p className="px-2 py-3 text-sm text-gray-500 dark:text-gray-400">Nothing needs attention</p>
                  : (
                    <ul className="divide-y divide-gray-100 dark:divide-white/[0.06]">
                      {attention.data.items.slice(0, 5).map((item) => (
                        <li key={item.id}>
                          <Link to={`/courier/attention?shipment=${encodeURIComponent(item.id)}`} className={ROW_LINK}>
                            <span className={MONO}>{shortText(item.invoice, 40)}</span>
                            <span className="shrink-0 text-xs text-gray-600 dark:text-gray-400">{REASON_LABELS[item.reason] ?? "Needs attention"}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
              </section>
            ) : null}
            <section aria-labelledby="overview-recent" className={PANEL}>
              <h2 id="overview-recent" className="mb-2 text-sm font-semibold text-gray-900 dark:text-white/90">Recently delivered</h2>
              {data.recentDelivered.length === 0 ? <p className="px-2 py-3 text-sm text-gray-500 dark:text-gray-400">No deliveries in this range</p> : (
                <ul className="divide-y divide-gray-100 dark:divide-white/[0.06]">
                  {data.recentDelivered.map((r) => (
                    <li key={r.id}>
                      <Link to={`/courier/shipments?shipment=${encodeURIComponent(r.id)}`} className={ROW_LINK}>
                        <span className="min-w-0">
                          <span className={`block ${MONO}`}>{shortText(r.invoice, 40)}</span>
                          <span className="block truncate text-xs text-gray-600 dark:text-gray-400">{r.recipientName ? shortText(r.recipientName, 40) : "—"}</span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-sm font-semibold tabular-nums text-gray-800 dark:text-white/90"><Taka value={r.codAmount} /></span>
                          <time dateTime={r.finalAt} title={moment(r.finalAt).format("DD MMM YYYY, hh:mm:ss A")} className="block text-xs text-gray-500 dark:text-gray-400">
                            {moment(r.finalAt).fromNow()}
                          </time>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
