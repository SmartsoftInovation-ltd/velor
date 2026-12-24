import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useInRouterContext } from "react-router";
import moment from "moment";
import { FaCheck, FaRegCopy } from "react-icons/fa";
import { TbSticker2, TbTimeline } from "react-icons/tb";
import { Field } from "../order/OrderViewParts";
import { taka } from "../tables/OrderTable/orderMeta";
import { usePermission } from "../../hooks/usePermission";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import BookOrderModal from "./booking/BookOrderModal";
import ShipmentDetailModal, { useShipmentParam } from "./ShipmentDetailModal";
import { BOOKABLE_STATUSES, PILL, providerStatusLabel, shipmentStatusMeta } from "./shipmentMeta";

const QUIET = "inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-all active:scale-95 bg-gray-100 text-gray-700 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10";
const PRIMARY = "inline-flex h-9 items-center gap-2 rounded bg-accent-500 px-3 text-sm font-semibold text-white transition-all hover:bg-accent-600 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500";

type Props = {
  orderId: string;
  invoiceId?: string | null;
  orderStatus?: string | null;
  onPrintSticker?: () => void;
};

const VIEW = "shine inline-flex size-10 items-center justify-center rounded bg-gray-100 p-0 text-gray-600 transition-[color,background-color,transform] hover:bg-gray-200 hover:text-gray-900 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 max-md:size-11 dark:bg-white/5 dark:text-gray-400 dark:hover:bg-white/10";

/** Opens the shipment's detail through ?shipment=<id>, so Back closes it */
const ViewTimeline = ({ shipmentId }: { shipmentId: string }) => {
  const { shipmentId: openId, open, close } = useShipmentParam();
  return (
    <>
      <button type="button" className={VIEW} aria-label="View timeline" title="View timeline" onClick={() => open(shipmentId)}>
        <TbTimeline className="size-4" aria-hidden="true" />
      </button>
      {openId ? <ShipmentDetailModal shipmentId={openId} onClose={close} /> : null}
    </>
  );
};

const Notice = ({ tone, children }: { tone: "danger" | "warning"; children: string }) => (
  <p
    role="alert"
    className={tone === "danger"
      ? "rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400"
      : "rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"}
  >
    {children}
  </p>
);

/** The Steadfast shipment of one order: status, ids, tracking, and Book or Retry */
const ShipmentPanel = ({ orderId, invoiceId, orderStatus, onPrintSticker }: Props) => {
  const headingId = useId();
  const canBook = usePermission("courier-delivery", "add");
  // The detail lives in the URL; outside a router (bare unit renders) there is nothing to open it with
  const inRouter = useInRouterContext();
  const [modal, setModal] = useState<{ retryShipmentId?: string } | null>(null);
  const [copyNote, setCopyNote] = useState("");

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ck.byOrder(orderId),
    queryFn: () => courierApi.byOrder(orderId),
    staleTime: 15000,
  });

  const latest = data?.items?.[0];
  const bookableOrder = (BOOKABLE_STATUSES as readonly string[]).includes(orderStatus ?? "");

  // "Copied" clears after 2 s so a second Copy is announced again
  useEffect(() => {
    if (!copyNote) return;
    const t = setTimeout(() => setCopyNote(""), 2000);
    return () => clearTimeout(t);
  }, [copyNote]);

  const copy = (code: string) => {
    const failed = () => setCopyNote("Couldn't copy. Select the code and copy it.");
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(code).then(() => setCopyNote("Copied"), failed);
  };

  const bookButton = (
    <button type="button" className={PRIMARY} onClick={() => setModal({})}>Book with Steadfast</button>
  );

  let status: ReactNode = null; // the only part announced on change
  let body: ReactNode = null;
  if (isLoading) {
    body = (
      <div aria-busy="true" className="animate-pulse space-y-2.5 py-1">
        <span className="sr-only">Loading the shipment</span>
        <div className="h-4 w-1/3 rounded bg-gray-100 dark:bg-white/5" />
        <div className="h-4 w-2/3 rounded bg-gray-100 dark:bg-white/5" />
        <div className="h-4 w-1/2 rounded bg-gray-100 dark:bg-white/5" />
      </div>
    );
  } else if (!data && isError) {
    body = (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p className="text-error-600 dark:text-error-400">Could not load the shipment.</p>
        <button type="button" className={QUIET} onClick={() => refetch()}>Try again</button>
      </div>
    );
  } else if (!latest || latest.status === "cancelled") {
    status = <p className="text-sm text-gray-500 dark:text-gray-400">Not booked with Steadfast yet.</p>;
    body = (
      <div className="space-y-3">
        {canBook && bookableOrder ? bookButton : null}
        {!bookableOrder ? <p className="text-sm text-gray-500 dark:text-gray-400">Confirm the order to book it.</p> : null}
      </div>
    );
  } else {
    const meta = shipmentStatusMeta(latest.status);
    const unknown = latest.status === "unknown_booking";
    const code = unknown ? null : latest.trackingCode;
    const consignment = unknown ? null : latest.consignmentId;
    const secondary = latest.providerStatus ? providerStatusLabel(latest.providerStatus) : null;
    const synced = latest.lastSyncedAt ? moment(latest.lastSyncedAt) : null;
    status = (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${PILL} ${meta.pill}`}>
            <span className={`size-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
            {meta.label}
          </span>
          {secondary ? <span className="text-xs text-gray-500 dark:text-gray-400">{secondary}</span> : null}
        </div>

        {unknown ? <p className="text-sm text-gray-600 dark:text-gray-300">Checking with Steadfast. This finishes by itself.</p> : null}
        {unknown && latest.error?.message ? <Notice tone="warning">{latest.error.message}</Notice> : null}
        {latest.status === "failed" && latest.error?.message ? <Notice tone="danger">{latest.error.message}</Notice> : null}
      </div>
    );
    body = (
      <div className="space-y-3">
        {latest.serviceAlert?.message ? (
          <p className="text-sm text-warning-700 dark:text-warning-400">Steadfast says: {latest.serviceAlert.message}</p>
        ) : null}

        <dl>
          {consignment ? <Field label="Consignment" value={consignment} mono /> : null}
          {code ? (
            <Field
              label="Tracking code"
              mono
              value={
                <span className="inline-flex items-center gap-2">
                  {code}
                  <button type="button" className={QUIET} aria-label="Copy tracking code" onClick={() => copy(code)}>
                    {copyNote === "Copied" ? <FaCheck className="size-3" aria-hidden="true" /> : <FaRegCopy className="size-3" aria-hidden="true" />}
                    Copy
                  </button>
                </span>
              }
            />
          ) : null}
          <Field label="Cash on delivery" value={taka(Math.round(latest.codAmount))} />
          {latest.deliveryCharge !== null ? <Field label="Delivery charge" value={taka(latest.deliveryCharge)} /> : null}
          {synced ? (
            <Field
              label="Last update"
              value={<span title={synced.format("DD MMM YYYY, hh:mm:ss A")}>{synced.fromNow()}</span>}
            />
          ) : null}
        </dl>

        {latest.trackingUrl && !unknown ? (
          <a
            href={latest.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-sm font-medium text-accent-600 underline-offset-2 hover:underline dark:text-accent-400"
          >
            Open in Steadfast<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}

        {(latest.status === "failed" && latest.actions.canRetry && canBook) || (code && onPrintSticker) || inRouter ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {inRouter ? <ViewTimeline shipmentId={latest.id} /> : null}
            {latest.status === "failed" && latest.actions.canRetry && canBook ? (
              <button type="button" className={PRIMARY} onClick={() => setModal({ retryShipmentId: latest.id })}>Retry</button>
            ) : null}
            {code && onPrintSticker ? (
              <button type="button" className={QUIET} onClick={onPrintSticker}>
                <TbSticker2 className="size-4" aria-hidden="true" /> Print sticker
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div data-testid="shipment-panel" aria-labelledby={headingId} role="group" className="mt-3 border-t border-gray-100 pt-3 dark:border-white/[0.05]">
      <h3 id={headingId} className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Shipment</h3>
      <div aria-live="polite" className="mb-3 empty:hidden">{status}</div>
      {body}
      <span role="status" className="sr-only">{copyNote}</span>
      {modal ? (
        <BookOrderModal
          orderId={orderId}
          retryShipmentId={modal.retryShipmentId}
          invoiceId={invoiceId ?? undefined}
          onClose={() => setModal(null)}
          onBooked={() => { refetch(); }}
          onPrintSticker={onPrintSticker}
        />
      ) : null}
    </div>
  );
};

export default ShipmentPanel;
