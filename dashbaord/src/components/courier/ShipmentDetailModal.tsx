import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FaCheck, FaRegCopy } from "react-icons/fa";
import { FiExternalLink, FiFileText, FiRefreshCw } from "react-icons/fi";
import { TbArrowBackUp, TbPackageImport, TbSticker2, TbTruckReturn } from "react-icons/tb";
import { Modal } from "../ui/modal";
import { OptionsMenu, OptionsMenuItem } from "../common/OptionsMenu";
import { takaRounded } from "./money";
import { usePermission } from "../../hooks/usePermission";
import { courierApi, courierErrorOf } from "./api";
import { useCopyCode } from "./hooks/useCopyCode";
import { ck } from "./queryKeys";
import BookOrderModal from "./booking/BookOrderModal";
import ResolveBookingDialog from "./booking/ResolveBookingDialog";
import TrackingTimeline from "./TrackingTimeline";
import DateTimeStamp from "./DateTimeStamp";
import { MENU_ICON, MENU_LINK, QUIET_BUTTON } from "./courierUi";
import { useFocusTrap } from "./useFocusTrap";
import Alert from "../ui/alert/Alert";
import {
  PILL, REFRESH_GAP_MS, RETURN_STAGE_LABELS, RETURN_TYPE_LABELS, STEADFAST_PORTAL_URL, checkText, courierLabelOf, feesOf, problemText,
  retryAtOf, providerStatusLabel, returnProgressOf, returnProgressText, returnStageOf, shipmentStatusMeta, unknownBookingLabel,
} from "./shipmentMeta";
import CancelRequestModal from "./returns/CancelRequestModal";
import RecallModal from "./returns/RecallModal";
import ReceiveReturnModal from "./returns/ReceiveReturnModal";
import type { Shipment } from "./types";

type Props = { shipmentId: string; onClose: () => void };

const PRIMARY = "shine inline-flex h-9 items-center gap-2 rounded bg-accent-500 px-3 text-sm font-semibold text-white transition-[color,background-color,transform] hover:bg-accent-600 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";
const SOFT = "shine inline-flex h-9 items-center gap-2 rounded border border-accent-100 bg-accent-50 px-3 text-sm font-semibold text-accent-600 transition-[color,background-color,transform] hover:bg-accent-100 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400";

const RECALL_HELP = "Delivered parcels can't be recalled. Handle the customer's return as usual and record the stock here when it arrives.";

// Service alerts that need staff to act, shown as a banner with the server's own instruction as the message
const SERVICE_ALERT_TITLES: Record<string, (courier: string) => string> = {
  PATHAO_EXTRA_CONSIGNMENT: (courier) => `${courier} has a second parcel for this order`,
  COURIER_NOT_FOUND: (courier) => `${courier} can't find this parcel`,
};

const DELIVERY_LABELS: Record<Shipment["deliveryType"], string> = { home: "Home delivery", hub: "Hub pick-up" };

/** Seconds left until `until`; ticks once a second and stops by itself */
const useCountdown = () => {
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= until) setUntil(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  const start = useCallback((at: number) => {
    setNow(Date.now());
    setUntil(at);
  }, []);
  return { secondsLeft: until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000)), start };
};

const Info = ({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) => (
  <div className={wide ? "sm:col-span-2" : undefined}>
    <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
    <dd className="mt-0.5 text-sm tabular-nums text-gray-800 dark:text-white/90">{children}</dd>
  </div>
);

const Pill = ({ children }: { children: ReactNode }) => (
  <li className="rounded-full bg-warning-50 px-2.5 py-1 text-xs font-medium text-warning-700 dark:bg-warning-500/15 dark:text-warning-400">
    {children}
  </li>
);

const flagPills = (s: Shipment, courier: string): string[] => {
  const pills: string[] = [];
  if (s.flags.cancelRequested) pills.push("Cancel requested");
  if (s.flags.providerCancelRequest) pills.push(`${courier} asked to cancel`);
  if (s.flags.deliveryFailed) pills.push("Delivery attempt failed");
  if (s.flags.exchange) pills.push("Exchange");
  const progress = returnProgressText(returnProgressOf(s));
  if (progress) pills.push(progress);
  else if (s.flags.returnStatus) pills.push(`Return ${s.flags.returnStatus}`);
  else if (s.flags.awaitsReturn && !s.returnReceivedAt) pills.push("Parcel coming back");
  if (s.flags.stale) pills.push("Not updated for a while");
  return pills;
};

/** Actual vs quoted delivery charge, in words: "৳10 more than quoted" */
const FeeGap = ({ difference }: { difference: number }) => (
  <span className="ml-2 inline-flex rounded-full bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-700 dark:bg-warning-500/15 dark:text-warning-400">
    {`${takaRounded(Math.abs(difference))} ${difference > 0 ? "more" : "less"} than quoted`}
  </span>
);

/** One shipment in a side panel: status, ids, details, timeline, and Refresh / Retry / Check again */
export default function ShipmentDetailModal({ shipmentId, onClose }: Props) {
  const titleId = useId();
  // Escape closes this panel only when nothing sits on top of it: inside the Options menu it
  // closes the menu, and with a child modal open (cancel, recall, receive, book) it closes that
  const holdEscape = useRef(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const inMenu = event.target instanceof Element && Boolean(event.target.closest('[role="menu"]'));
      const dialogs = document.querySelectorAll('[role="dialog"]');
      const mine = document.querySelector(`[role="dialog"][aria-labelledby="${titleId}"]`);
      holdEscape.current = inMenu || (mine !== null && dialogs[dialogs.length - 1] !== mine);
      setTimeout(() => { holdEscape.current = false; }, 0);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [titleId]);

  const close = useCallback(() => {
    if (holdEscape.current) return;
    onClose();
  }, [onClose]);

  // Runs before the body's effect moves focus in, so it records the button that opened it
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    return () => {
      if (back && back.isConnected) back.focus();
    };
  }, []);

  return (
    <Modal
      isOpen
      onClose={close}
      ariaLabelledBy={titleId}
      className="max-w-2xl max-md:h-dvh max-md:max-h-dvh max-md:rounded-none lg:mr-0 lg:ml-auto lg:my-0 lg:h-[calc(100dvh-2rem)] lg:max-h-none"
    >
      <Detail shipmentId={shipmentId} titleId={titleId} onClose={onClose} />
    </Modal>
  );
}

function Detail({ shipmentId, titleId, onClose }: Props & { titleId: string }) {
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const canBook = usePermission("courier-delivery", "add");
  const canEdit = usePermission("courier-delivery", "edit");
  const [result, setResult] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { note: copyNote, copy } = useCopyCode();
  const [retrying, setRetrying] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [returnModal, setReturnModal] = useState<"cancel" | "recall" | "receive" | null>(null);
  const refreshWait = useCountdown();
  const checkWait = useCountdown();
  useFocusTrap(rootRef);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const { data: s, error, isLoading, refetch } = useQuery({
    queryKey: ck.shipment(shipmentId),
    queryFn: () => courierApi.shipment(shipmentId),
    staleTime: 15000,
  });

  const settle = (next?: Shipment) => {
    if (next) queryClient.setQueryData(ck.shipment(shipmentId), next);
    queryClient.invalidateQueries({ queryKey: ck.events(shipmentId) });
    const orderId = next?.orderId ?? s?.orderId;
    if (orderId) queryClient.invalidateQueries({ queryKey: ck.byOrder(orderId) });
  };

  const failWith = (err: unknown, wait: ReturnType<typeof useCountdown>) => {
    const e = courierErrorOf(err);
    if (e.code === "REFRESH_TOO_SOON") {
      wait.start(retryAtOf(e));
      setProblem(null);
      return;
    }
    setProblem(problemText(e));
  };

  const refresh = useMutation({
    mutationFn: () => courierApi.refresh(shipmentId),
    onMutate: () => { setProblem(null); setResult(""); },
    onSuccess: (r) => {
      settle(r.shipment);
      setResult("Updated just now");
      refreshWait.start(Date.now() + REFRESH_GAP_MS);
    },
    onError: (err) => failWith(err, refreshWait),
  });

  const check = useMutation({
    mutationFn: () => courierApi.check(shipmentId),
    onMutate: () => { setProblem(null); setResult(""); },
    onSuccess: (r) => {
      settle(r.shipment);
      setResult(checkText(r));
      // a 200 holds the server's one-minute slot; a 202 leaves it free
      if (r.httpStatus === 200) checkWait.start(Date.now() + REFRESH_GAP_MS);
    },
    onError: (err) => failWith(err, checkWait),
  });

  const loadError = error ? courierErrorOf(error) : null;
  const meta = s ? shipmentStatusMeta(s.status) : null;
  // booking / unknown_booking are never shown as booked: no ids, no link, no sticker
  const settled = s ? s.status !== "booking" && s.status !== "unknown_booking" : false;
  const code = s && settled ? s.trackingCode : null;
  const consignment = s && settled ? s.consignmentId : null;

  let body: ReactNode;
  if (isLoading) {
    body = (
      <div aria-busy="true" className="animate-pulse space-y-3">
        <span className="sr-only">Loading the shipment</span>
        <div className="h-5 w-1/3 rounded bg-gray-100 dark:bg-white/5" />
        <div className="h-20 rounded bg-gray-100 dark:bg-white/5" />
        <div className="h-32 rounded bg-gray-100 dark:bg-white/5" />
      </div>
    );
  } else if (!s && loadError?.status === 404) {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-gray-700 dark:text-gray-300">Shipment not found</p>
        <button type="button" className={QUIET_BUTTON} aria-label="Close shipment" onClick={onClose}>Close</button>
      </div>
    );
  } else if (!s) {
    body = (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p className="text-error-600 dark:text-error-400">Could not load the shipment.</p>
        <button type="button" className={QUIET_BUTTON} onClick={() => refetch()}>Try again</button>
      </div>
    );
  } else {
    const secondary = s.providerStatus ? providerStatusLabel(s.providerStatus) : null;
    // A courier that can't be asked about an invoice (Pathao) is resolved by staff instead (absent flag: as before)
    const canCheck = canEdit && !settled && s.actions.canCheck !== false;
    const courier = courierLabelOf(s);
    const pills = flagPills(s, courier);
    const returnStage = returnStageOf(s);
    const progress = returnProgressOf(s);
    const progressText = returnProgressText(progress);
    const fees = feesOf(s);
    // A Steadfast payout or a Pathao payment invoice
    const paymentRef = s.payout?.reference ?? null;
    const paidAt = s.payout?.paidAt ?? null;
    // The parcel is back: stock-in is the next step, so it leaves the menu for a button of its own
    const receiveNow = s.actions.canReceive && returnStage === "to-receive";
    const busy = refresh.isPending || check.isPending;

    body = (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {meta ? (
              <span className={`${PILL} ${meta.pill}`}>
                <span className={`size-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                {s.status === "unknown_booking" ? unknownBookingLabel(s.provider) : meta.label}
              </span>
            ) : null}
            {secondary ? <span className="text-xs text-gray-500 dark:text-gray-400">{secondary}</span> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {s.actions.canRefresh ? (
              <button
                type="button"
                className={SOFT}
                disabled={busy || refreshWait.secondsLeft > 0}
                onClick={() => refresh.mutate()}
              >
                <FiRefreshCw className={`size-4 ${refresh.isPending ? "animate-spin" : ""}`} aria-hidden="true" />
                {refreshWait.secondsLeft > 0 ? `Refresh in ${refreshWait.secondsLeft} s` : "Refresh"}
              </button>
            ) : null}
            {s.actions.canRetry && canBook ? (
              <button type="button" className={PRIMARY} onClick={() => setRetrying(true)}>Retry</button>
            ) : null}
            {s.actions.canResolve && canBook ? (
              <button type="button" className={PRIMARY} onClick={() => setResolving(true)}>Resolve</button>
            ) : null}
            {receiveNow ? (
              <button type="button" className={PRIMARY} onClick={() => setReturnModal("receive")}>
                <TbPackageImport className="size-4" aria-hidden="true" />
                Receive returned stock
              </button>
            ) : null}
            {canCheck ? (
              <button
                type="button"
                className={SOFT}
                disabled={busy || checkWait.secondsLeft > 0}
                onClick={() => check.mutate()}
              >
                {checkWait.secondsLeft > 0 ? `Check again in ${checkWait.secondsLeft} s` : "Check again"}
              </button>
            ) : null}
            <OptionsMenu label="Shipment actions">
              {(run) => (
                <>
                  {s.actions.canCancelRequest ? (
                    <OptionsMenuItem tone="danger" icon={<TbArrowBackUp className="size-3.5" aria-hidden="true" />} onClick={run(() => setReturnModal("cancel"))}>
                      Cancel shipment
                    </OptionsMenuItem>
                  ) : null}
                  {s.actions.canRecall ? (
                    <OptionsMenuItem tone="edit" icon={<TbTruckReturn className="size-3.5" aria-hidden="true" />} onClick={run(() => setReturnModal("recall"))}>
                      Recall parcel
                    </OptionsMenuItem>
                  ) : null}
                  {s.actions.canReceive && !receiveNow ? (
                    <OptionsMenuItem icon={<TbPackageImport className="size-3.5" aria-hidden="true" />} onClick={run(() => setReturnModal("receive"))}>
                      Receive return
                    </OptionsMenuItem>
                  ) : null}
                  {code && !s.orderDeleted ? (
                    <Link role="menuitem" tabIndex={-1} to={`/orderdetails/${s.orderId}`} className={MENU_LINK} onClick={run(() => undefined)}>
                      <span className={MENU_ICON}><TbSticker2 className="size-3.5" aria-hidden="true" /></span>
                      Print sticker
                    </Link>
                  ) : null}
                  {s.orderDeleted ? null : (
                    <Link role="menuitem" tabIndex={-1} to={`/orderdetails/${s.orderId}`} className={MENU_LINK} onClick={run(() => undefined)}>
                      <span className={MENU_ICON}><FiFileText className="size-3.5" aria-hidden="true" /></span>
                      Open order
                    </Link>
                  )}
                </>
              )}
            </OptionsMenu>
          </div>
        </div>

        <p role="status" aria-label="Result" className="min-h-5 text-sm text-accent-700 dark:text-accent-400">{result}</p>
        {problem ? (
          <div role="alert">
            <Alert variant="error" title="Could not finish that" message={problem} />
          </div>
        ) : null}

        {s.error?.message ? (
          <Alert variant={s.status === "failed" ? "error" : "warning"} title={s.status === "failed" ? "Booking failed" : "Booking needs a check"} message={s.error.message} />
        ) : null}
        {!settled ? <p className="text-sm text-gray-600 dark:text-gray-300">{`Checking with ${courier}. This finishes by itself.`}</p> : null}
        {s.serviceAlert?.message && s.serviceAlert.code && SERVICE_ALERT_TITLES[s.serviceAlert.code] ? (
          <Alert variant="warning" title={SERVICE_ALERT_TITLES[s.serviceAlert.code](courier)} message={s.serviceAlert.message} />
        ) : s.serviceAlert?.message ? (
          <p className="text-sm text-warning-700 dark:text-warning-400">{courier} says: {s.serviceAlert.message}</p>
        ) : null}
        {pills.length ? (
          <ul aria-label="Flags" className="flex flex-wrap gap-2">{pills.map((p) => <Pill key={p}>{p}</Pill>)}</ul>
        ) : null}

        {s.status === "delivered" && !s.actions.canRecall ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">{RECALL_HELP}</p>
        ) : null}
        {s.flags.providerCancelRequest ? (
          <div className="space-y-1.5 rounded-xl border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800 dark:border-warning-500/20 dark:bg-warning-500/10 dark:text-warning-300">
            <p className="font-medium">{`${courier} cancel request`}</p>
            <p>{s.flags.providerCancelRequest.reason ? `Reason: ${s.flags.providerCancelRequest.reason}` : `${courier} asked to cancel this parcel.`}</p>
            {s.flags.providerCancelRequest.note ? <p>Note: {s.flags.providerCancelRequest.note}</p> : null}
            {s.provider === "steadfast" ? (
              <a href={STEADFAST_PORTAL_URL} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-accent-700 underline-offset-2 hover:underline dark:text-accent-400">
                <FiExternalLink className="size-3.5" aria-hidden="true" />
                Answer in Steadfast portal<span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
          </div>
        ) : null}

        {code || consignment ? (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-xl border border-gray-100 p-3 dark:border-white/[0.05]">
            {code ? (
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">Tracking code</p>
                <p className="mt-0.5 inline-flex items-center gap-2 font-mono text-sm text-gray-900 dark:text-white/90">
                  {code}
                  <button type="button" className={QUIET_BUTTON} aria-label="Copy tracking code" onClick={() => copy(code)}>
                    {copyNote === "Copied" ? <FaCheck className="size-3" aria-hidden="true" /> : <FaRegCopy className="size-3" aria-hidden="true" />}
                    Copy
                  </button>
                </p>
              </div>
            ) : null}
            {consignment ? (
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">Consignment</p>
                <p className="mt-0.5 font-mono text-sm text-gray-900 dark:text-white/90">{consignment}</p>
              </div>
            ) : null}
            {s.trackingUrl ? (
              <a
                href={s.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-accent-600 underline-offset-2 hover:underline dark:text-accent-400"
              >
                <FiExternalLink className="size-3.5" aria-hidden="true" />
                {`Open in ${courier}`}<span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
          </div>
        ) : null}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Info label="Recipient">{s.recipient.name || "—"}</Info>
          <Info label="Phone"><span className="font-mono">{s.recipient.phone || "—"}</span></Info>
          <Info label="Address" wide>{s.recipient.address || "—"}</Info>
          <Info label="Order">
            {s.orderDeleted ? (
              <span className="text-gray-500 dark:text-gray-400">Order deleted</span>
            ) : (
              <Link
                to={`/orderdetails/${s.orderId}`}
                className="font-medium text-accent-600 underline-offset-2 hover:underline dark:text-accent-400"
              >
                Open order<span className="sr-only"> {s.invoice}</span>
              </Link>
            )}
          </Info>
          <Info label="Delivery type">{DELIVERY_LABELS[s.deliveryType] ?? s.deliveryType}</Info>
          <Info label="Cash on delivery">{takaRounded(s.codAmount)}</Info>
          <Info label="Collected">{s.codCollected === null ? "—" : takaRounded(s.codCollected)}</Info>
          <Info label="Delivery charge">
            {fees.delivery === null ? "— (reported on delivery)" : takaRounded(fees.delivery)}
            {fees.quoted !== null ? <span className="text-gray-500 dark:text-gray-400">{` (quoted ${takaRounded(fees.quoted)})`}</span> : null}
            {fees.difference !== null ? <FeeGap difference={fees.difference} /> : null}
          </Info>
          {fees.cod !== null ? <Info label="COD fee">{`~${takaRounded(fees.cod)}`}</Info> : null}
          {paymentRef ? <Info label={s.provider === "steadfast" ? "Payout" : "Payment invoice"}><span className="font-mono">{paymentRef}</span></Info> : null}
          {paymentRef && paidAt ? <Info label="Paid out"><DateTimeStamp iso={paidAt} /></Info> : null}
          {returnStage ? (
            <Info label="Return">
              {RETURN_STAGE_LABELS[returnStage]}
              {progressText && returnStage !== "received" ? <span className="text-gray-500 dark:text-gray-400">{` · ${progressText}`}</span> : null}
            </Info>
          ) : null}
          {progress?.returnType ? <Info label="Return type">{RETURN_TYPE_LABELS[progress.returnType] ?? progress.returnType}</Info> : null}
          {progress?.returnConsignmentId ? (
            <Info label="Return consignment"><span className="font-mono">{progress.returnConsignmentId}</span></Info>
          ) : null}
          {progress?.reason ? <Info label="Return reason" wide>{progress.reason}</Info> : null}
          {progress?.at ? <Info label="Return updated"><DateTimeStamp iso={progress.at} /></Info> : null}
          <Info label="Booked by">{s.createdBy?.name ?? "—"}</Info>
          <Info label="Created"><DateTimeStamp iso={s.createdAt} /></Info>
        </dl>

        <TrackingTimeline shipmentId={shipmentId} courier={courier} />
      </div>
    );
  }

  return (
    <div ref={rootRef} className="space-y-5 p-5 sm:p-6">
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pr-12 text-lg font-semibold text-gray-900 focus:outline-none dark:text-white/90">
        {s ? `Shipment ${s.invoice}` : "Shipment"}
      </h2>
      {body}
      <span role="status" className="sr-only">{copyNote}</span>
      {returnModal && s ? (() => {
        const done = (text: string) => { setProblem(null); setResult(text); settle(); };
        const close = () => setReturnModal(null);
        // The menu item that opened the dialog is gone by the time it closes: go back to the Options button
        const restoreFocus = () => rootRef.current?.querySelector<HTMLElement>('button[aria-label="Shipment actions"]') ?? titleRef.current;
        if (returnModal === "cancel") return <CancelRequestModal shipment={s} onClose={close} onDone={done} restoreFocus={restoreFocus} />;
        if (returnModal === "recall") return <RecallModal shipment={s} onClose={close} onDone={done} restoreFocus={restoreFocus} />;
        return <ReceiveReturnModal shipment={s} onClose={close} onDone={done} restoreFocus={restoreFocus} />;
      })() : null}
      {resolving && s ? (
        <ResolveBookingDialog
          shipment={s}
          onClose={() => setResolving(false)}
          onResolved={(next) => {
            settle(next);
            setProblem(null);
            setResult(next.status === "booking" || next.status === "unknown_booking" ? unknownBookingLabel(next.provider) : "Booked");
          }}
        />
      ) : null}
      {retrying && s ? (
        <BookOrderModal
          orderId={s.orderId}
          retryShipmentId={s.id}
          invoiceId={s.invoice}
          onClose={() => setRetrying(false)}
          onBooked={(next) => settle(next)}
        />
      ) : null}
    </div>
  );
}
