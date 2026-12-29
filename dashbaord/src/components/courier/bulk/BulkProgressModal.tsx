import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { FiChevronRight, FiDownload } from "react-icons/fi";
import { Modal } from "../../ui/modal";
import { usePermission } from "../../../hooks/usePermission";
import { courierApi, courierErrorOf } from "../api";
import type { CourierError } from "../api";
import { ck } from "../queryKeys";
import { QUIET_BUTTON } from "../courierUi";
import { useFocusTrap } from "../useFocusTrap";
import { courierErrorText, providerName, unknownBookingLabel } from "../shipmentMeta";
import type { BatchStatus, BatchView } from "../types";
import { downloadCsv, failuresCsv } from "./bulkCsv";

type Props = {
  batchId: string;
  onClose: () => void;
  // Opens this modal again from the "booking continues" toast; without it the toast has no View button
  onReopen?: () => void;
};

const POLL_MS = 2000;
const LIVE: BatchStatus[] = ["queued", "running"];
const isLive = (status?: BatchStatus) => LIVE.includes(status ?? "queued");
const toastIdOf = (batchId: string) => `bulk-${batchId}`;

const PRIMARY = "shine inline-flex h-9 items-center gap-2 rounded bg-accent-500 px-3 text-sm font-semibold text-white transition-[color,background-color,transform] hover:bg-accent-600 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";
const SOFT = "shine inline-flex h-9 items-center gap-2 rounded border border-accent-100 bg-accent-50 px-3 text-sm font-semibold text-accent-600 transition-[color,background-color,transform] hover:bg-accent-100 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400";
const FIX_LINK = "inline-flex shrink-0 items-center gap-1 text-sm font-medium text-accent-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:text-accent-400";

/** Bar position: everything that is no longer waiting for its chunk */
const doneOf = (b: BatchView) => b.counts.booked + b.counts.failed + b.counts.skipped + b.counts.checking;

// "7 booked, 2 still checking, 1 skipped": built from the counts, so it never claims more than is true
const tallyOf = (b: BatchView): string => {
  const { booked, failed, skipped, checking } = b.counts;
  const parts = [`${booked} booked`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (checking > 0) parts.push(`${checking} still checking`);
  if (skipped > 0) parts.push(`${skipped} skipped`);
  return parts.join(", ");
};

// A failed batch is one whose chunks could not all be queued. Orders may already be booked, here or in an earlier round.
const hasStarted = (b: BatchView): boolean => b.counts.booked > 0 || b.counts.checking > 0;

const summaryOf = (b: BatchView): string | null => {
  if (b.status === "completed" || b.status === "completed_with_errors") {
    const { booked, failed, skipped, checking } = b.counts;
    if (booked === b.total && failed === 0 && skipped === 0 && checking === 0) return `All ${booked} booked.`;
    return `${tallyOf(b)}.`;
  }
  if (b.status === "failed") {
    return hasStarted(b) ? `Could not queue every order. ${tallyOf(b)}.` : "Could not start this batch.";
  }
  return null;
};

// What the live region says: only when the status changes, never on a count change
const announcementOf = (b: BatchView): string => {
  if (b.status === "queued") return "Booking queued";
  if (b.status === "running") return "Booking in progress";
  if (b.status === "completed" || b.status === "completed_with_errors") return `Done: ${tallyOf(b)}`;
  if (b.status === "failed") return hasStarted(b) ? `Could not queue every order: ${tallyOf(b)}` : "Could not start this batch";
  return "Booking stopped";
};

// H6 refusals ride SHIPMENT_NOT_ELIGIBLE with the reason (BATCH_RUNNING, NO_FAILED_ITEMS) in data.reasons[0]
const retryProblemOf = (e: CourierError): string => {
  const first = Array.isArray(e.data?.reasons) ? (e.data.reasons as unknown[])[0] : null;
  const message = first && typeof (first as { message?: unknown }).message === "string" ? (first as { message: string }).message : null;
  if (e.code === "SHIPMENT_NOT_ELIGIBLE") return message ?? e.message;
  return courierErrorText(e.code, e.message);
};

const Chip = ({ children }: { children: ReactNode }) => (
  <li className="rounded bg-gray-100 px-2 py-1 text-xs font-medium tabular-nums text-gray-700 dark:bg-white/5 dark:text-gray-300">
    {children}
  </li>
);

/** Live progress of one bulk booking: bar, counts, failures, Retry failed and the failures CSV */
export default function BulkProgressModal({ batchId, onClose, onReopen }: Props) {
  const titleId = useId();
  const queryClient = useQueryClient();

  // Runs before the body's effect moves focus in, so it records the button that opened it
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    return () => {
      if (back && back.isConnected) back.focus();
    };
  }, []);

  // Opened again (from the toast or any other path): the "booking continues" toast is no longer needed
  useEffect(() => {
    toast.dismiss(toastIdOf(batchId));
  }, [batchId]);

  const close = useCallback(() => {
    const b = queryClient.getQueryData<BatchView>(ck.batch(batchId));
    if (b && isLive(b.status)) {
      const id = toastIdOf(batchId);
      // The socket keeps patching the cached batch after the modal is gone; clear the toast once it finishes
      const hash = queryClient.getQueryCache().find({ queryKey: ck.batch(batchId), exact: true })?.queryHash;
      const stop = queryClient.getQueryCache().subscribe((event) => {
        if (event.query.queryHash !== hash) return;
        const data = event.query.state.data as BatchView | undefined;
        if (event.type === "removed" || (data && !isLive(data.status))) {
          stop();
          toast.dismiss(id);
        }
      });
      const dismiss = (toastId: string) => { stop(); toast.dismiss(toastId); };
      toast((t) => (
        <span className="flex items-center gap-3 text-sm text-gray-800">
          Booking {b.total} orders…
          {onReopen ? (
            <button
              type="button"
              className="font-semibold text-accent-600 underline-offset-2 hover:underline"
              onClick={() => { dismiss(t.id); onReopen(); }}
            >
              View
            </button>
          ) : null}
          <button type="button" className="text-gray-500 hover:text-gray-800" onClick={() => dismiss(t.id)}>
            Dismiss
          </button>
        </span>
      ), { id, duration: Infinity });
    }
    onClose();
  }, [batchId, onClose, onReopen, queryClient]);

  return (
    <Modal isOpen onClose={close} ariaLabelledBy={titleId} className="max-w-xl">
      <Progress batchId={batchId} titleId={titleId} />
    </Modal>
  );
}

function Progress({ batchId, titleId }: { batchId: string; titleId: string }) {
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const inFlight = useRef(false);
  const canBook = usePermission("courier-delivery", "add");
  const [problem, setProblem] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useFocusTrap(rootRef);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  // Polling keeps the bar moving when a socket message is missed; the socket patches the same cache entry
  const { data: b, error, isLoading, refetch } = useQuery({
    queryKey: ck.batch(batchId),
    queryFn: () => courierApi.batch(batchId),
    // no data yet (a 404 or a failed first load) is not "live": Try again refetches by hand
    refetchInterval: (q) => (q.state.data && isLive(q.state.data.status) ? POLL_MS : false),
  });

  const status = b?.status;
  useEffect(() => {
    const current = queryClient.getQueryData<BatchView>(ck.batch(batchId));
    if (current && status) setAnnouncement(announcementOf(current));
    // a retry refusal (e.g. BATCH_RUNNING) is stale once the batch moves on
    setProblem(null);
  }, [status, batchId, queryClient]);

  const retry = useMutation({
    mutationFn: () => courierApi.retryFailed(batchId),
    onMutate: () => setProblem(null),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ck.batch(batchId) }),
    onError: (err) => setProblem(retryProblemOf(courierErrorOf(err))),
    onSettled: () => { inFlight.current = false; },
  });

  const startRetry = () => {
    // a double click lands before React re-renders the disabled button
    if (inFlight.current) return;
    inFlight.current = true;
    retry.mutate();
  };

  const loadError = error ? courierErrorOf(error) : null;
  let body: ReactNode;

  if (isLoading) {
    body = (
      <div aria-busy="true" className="animate-pulse space-y-3">
        <span className="sr-only">Loading the batch</span>
        <div className="h-2 rounded-full bg-gray-100 dark:bg-white/5" />
        <div className="h-16 rounded bg-gray-100 dark:bg-white/5" />
      </div>
    );
  } else if (!b && loadError?.status === 404) {
    body = (
      <p className="text-sm text-gray-700 dark:text-gray-300">Batch not found</p>
    );
  } else if (!b) {
    body = (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p className="text-error-600 dark:text-error-400">{loadError?.message || "Could not load the batch."}</p>
        <button type="button" className={QUIET_BUTTON} onClick={() => refetch()}>Try again</button>
      </div>
    );
  } else {
    const done = doneOf(b);
    const percent = b.total > 0 ? Math.min(100, (done / b.total) * 100) : 0;
    const live = isLive(b.status);
    const summary = summaryOf(b);
    const canRetry = !live && b.failed.length > 0 && canBook;

    body = (
      <div className="space-y-5">
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {summary ?? (b.status === "queued" ? "Waiting to start" : `Booking with ${providerName(b.provider ?? "steadfast")}`)}
            </p>
            <p className="font-mono text-sm tabular-nums text-gray-900 dark:text-white/90" aria-hidden="true">
              {done} / {b.total}
            </p>
          </div>
          <div
            role="progressbar"
            aria-label="Processed so far"
            aria-valuemin={0}
            aria-valuemax={b.total}
            aria-valuenow={done}
            aria-valuetext={`${done} of ${b.total} done`}
            className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-white/5"
          >
            <div
              className="h-full rounded-full bg-accent-500 transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>

        <ul aria-label="Counts" className="flex flex-wrap gap-2">
          <Chip>{b.counts.booked} booked</Chip>
          <Chip>{b.counts.failed} failed</Chip>
          <Chip>{b.counts.checking} checking</Chip>
          <Chip>{b.counts.pending} pending</Chip>
          {b.counts.skipped > 0 ? <Chip>{b.counts.skipped} skipped</Chip> : null}
        </ul>

        {problem ? (
          <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400">
            {problem}
          </p>
        ) : null}

        {b.failed.length > 0 ? (
          <section className="space-y-2">
            <h3 className="text-sm font-medium text-gray-900 dark:text-white/90">Failed</h3>
            <ul aria-label="Failed orders" className="divide-y divide-gray-100 rounded-lg border border-gray-100 dark:divide-white/[0.05] dark:border-white/[0.05]">
              {b.failed.map((f) => {
                const text = courierErrorText(f.code, f.message ?? undefined);
                return (
                  <li key={f.orderId} className="flex items-start justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-mono text-sm text-gray-900 dark:text-white/90">{f.invoice ?? "No invoice"}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-300">{text}</p>
                      {f.message && f.message !== text ? (
                        <p className="text-sm text-error-700 dark:text-error-400">{f.message}</p>
                      ) : null}
                    </div>
                    <Link to={`/orderdetails/${f.orderId}`} className={FIX_LINK}>
                      Fix<span className="sr-only"> {f.invoice ?? "order"}</span>
                      <FiChevronRight className="size-4" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {b.checking.length > 0 ? (
          <ul aria-label="Checking orders" className="space-y-1">
            {b.checking.map((c) => (
              <li key={c.orderId} className="flex items-center justify-between gap-3 text-sm">
                <span className="font-mono text-gray-900 dark:text-white/90">{c.invoice ?? "No invoice"}</span>
                <span className="text-gray-500 dark:text-gray-400">{unknownBookingLabel(b.provider ?? "steadfast")}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {b.skipped.length > 0 ? (
          <details className="text-sm text-gray-600 dark:text-gray-300">
            <summary className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500">
              {b.skipped.length} skipped (already booked or not ready)
            </summary>
            <ul className="mt-2 space-y-1 pl-4">
              {b.skipped.map((s) => (
                <li key={s.orderId}>
                  <Link to={`/orderdetails/${s.orderId}`} className="text-accent-600 underline-offset-2 hover:underline dark:text-accent-400">
                    Open order
                  </Link>
                  <span className="text-gray-500 dark:text-gray-400"> · {courierErrorText(s.code, "Not ready to book")}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-4 dark:border-white/[0.05]">
          {canRetry ? (
            <button type="button" className={PRIMARY} disabled={retry.isPending} onClick={startRetry}>
              Retry failed
            </button>
          ) : null}
          {b.failed.length > 0 ? (
            <button
              type="button"
              className={SOFT}
              onClick={() => downloadCsv(`steadfast-failures-${batchId}.csv`, failuresCsv(b.failed))}
            >
              <FiDownload className="size-4" aria-hidden="true" />
              Download failures CSV
            </button>
          ) : null}
          {!live ? (
            <Link to={`/courier/shipments?batch=${batchId}`} className={SOFT}>View shipments</Link>
          ) : null}
          {live ? <p className="text-sm text-gray-500 dark:text-gray-400">You can close this; booking continues.</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="space-y-5 p-5 sm:p-6">
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pr-12 text-lg font-semibold text-gray-900 focus:outline-none dark:text-white/90">
        {b ? `Booking ${b.total} orders with ${providerName(b.provider ?? "steadfast")}` : "Bulk booking"}
      </h2>
      {body}
      <p data-testid="bulk-live" aria-live="polite" className="sr-only">{announcement}</p>
    </div>
  );
}
