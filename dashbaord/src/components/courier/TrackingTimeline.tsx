import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import moment from "moment";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import { providerStatusLabel, shipmentStatusMeta } from "./shipmentMeta";
import type { ShipmentEvent } from "./types";

type Props = { shipmentId: string; limit?: number };

const INTERNAL_SOURCES = ["system", "dashboard", "bulk"];
const INTERNAL_TYPES = ["note", "booking", "cod_override"];

/** Our own bookkeeping (who booked, notes, COD changes) rather than news from Steadfast */
const isInternal = (e: ShipmentEvent) => INTERNAL_SOURCES.includes(e.source) && INTERNAL_TYPES.includes(e.type);

// A dashboard booking reads as "booking"; any other dashboard row was a staff action
const sourceChip = (e: ShipmentEvent): string => {
  if (e.source === "dashboard") return e.type === "booking" ? "booking" : "staff";
  return e.source;
};

const QUIET = "shine inline-flex h-8 items-center rounded bg-gray-100 px-2.5 text-xs font-medium text-gray-700 transition-[color,background-color,transform] hover:bg-gray-200 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10";

const Stamp = ({ iso }: { iso: string }) => {
  const m = moment(iso);
  if (!m.isValid()) return <span className="text-xs text-gray-500">—</span>;
  return (
    <time dateTime={iso} className="block w-24 shrink-0">
      <span className="block text-xs font-semibold text-gray-600 dark:text-gray-300">{m.format("DD MMM YYYY")}</span>
      <span className="block text-[11px] text-gray-400 dark:text-gray-500">{m.format("hh:mm:ss A")}</span>
    </time>
  );
};

const Row = ({ event }: { event: ShipmentEvent }) => {
  const status = event.status ? shipmentStatusMeta(event.status) : null;
  const provider = event.providerStatus ? providerStatusLabel(event.providerStatus) : null;
  return (
    <li className="relative flex gap-3 py-3 pl-5 before:absolute before:left-[5px] before:top-0 before:h-full before:w-px before:bg-gray-200 first:before:top-4 last:before:h-4 dark:before:bg-white/10">
      <span
        aria-hidden="true"
        className={`absolute left-0 top-4 size-[11px] rounded-full ring-2 ring-white dark:ring-gray-900 ${status ? status.dot : "bg-gray-300 dark:bg-gray-600"}`}
      />
      <Stamp iso={event.occurredAt} />
      <div className="min-w-0 flex-1 space-y-1">
        {status || provider ? (
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
            {status ? <span className="font-medium text-gray-900 dark:text-white/90">{status.label}</span> : null}
            {provider ? <span className="text-xs text-gray-500 dark:text-gray-400">{provider}</span> : null}
          </p>
        ) : null}
        {event.text ? <p className="text-sm text-gray-700 dark:text-gray-300">{event.text}</p> : null}
        <p className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600 dark:bg-white/5 dark:text-gray-400">
            {sourceChip(event)}
          </span>
          {event.actor?.name ? <span>by {event.actor.name}</span> : null}
        </p>
      </div>
    </li>
  );
};

/** One shipment's history, newest first; Steadfast updates by default, our own rows on request */
const TrackingTimeline = ({ shipmentId, limit = 20 }: Props) => {
  const checkboxId = useId();
  const [showInternal, setShowInternal] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ck.events(shipmentId),
    queryFn: () => courierApi.events(shipmentId),
    staleTime: 15000,
  });

  // The API gives oldest first
  const rows = useMemo(() => {
    const items = (data?.items ?? []).filter((e) => showInternal || !isInternal(e));
    return [...items].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  }, [data, showInternal]);
  const shown = showAll ? rows : rows.slice(0, limit);

  let body;
  if (isLoading) {
    body = (
      <div aria-busy="true" className="animate-pulse space-y-4 py-2">
        <span className="sr-only">Loading the timeline</span>
        {[0, 1, 2].map((i) => (
          <div key={i} data-skeleton-row className="flex gap-3">
            <div className="h-8 w-24 rounded bg-gray-100 dark:bg-white/5" />
            <div className="h-8 flex-1 rounded bg-gray-100 dark:bg-white/5" />
          </div>
        ))}
      </div>
    );
  } else if (!data && isError) {
    body = (
      <div className="flex flex-wrap items-center gap-3 py-2 text-sm">
        <p className="text-error-600 dark:text-error-400">Could not load the timeline.</p>
        <button type="button" className={QUIET} onClick={() => refetch()}>Try again</button>
      </div>
    );
  } else if (rows.length === 0) {
    body = <p className="py-2 text-sm text-gray-500 dark:text-gray-400">No updates from Steadfast yet</p>;
  } else {
    body = (
      <>
        <ol aria-label="Shipment timeline">
          {shown.map((e) => <Row key={e.id} event={e} />)}
        </ol>
        {!showAll && rows.length > limit ? (
          <button type="button" className={`${QUIET} mt-1`} onClick={() => setShowAll(true)}>
            Show all ({rows.length})
          </button>
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby={`${checkboxId}-title`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${checkboxId}-title`} className="text-sm font-semibold text-gray-900 dark:text-white/90">Timeline</h3>
        <label htmlFor={checkboxId} className="inline-flex cursor-pointer items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
          <input
            id={checkboxId}
            type="checkbox"
            checked={showInternal}
            onChange={(e) => setShowInternal(e.target.checked)}
            className="size-4 rounded border-gray-300 accent-accent-500"
          />
          Show internal events
        </label>
      </div>
      {body}
    </section>
  );
};

export default TrackingTimeline;
