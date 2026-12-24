import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject, ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import moment from "moment";
import { FaCheck, FaRegCopy } from "react-icons/fa";
import { FiExternalLink, FiFileText, FiRefreshCw } from "react-icons/fi";
import { TbSticker2 } from "react-icons/tb";
import { Modal } from "../ui/modal";
import { OptionsMenu } from "../common/OptionsMenu";
import { taka } from "../tables/OrderTable/orderMeta";
import { usePermission } from "../../hooks/usePermission";
import { courierApi, courierErrorOf } from "./api";
import type { CourierError } from "./api";
import { ck } from "./queryKeys";
import BookOrderModal from "./booking/BookOrderModal";
import TrackingTimeline from "./TrackingTimeline";
import { PILL, courierErrorText, providerStatusLabel, returnProgressLabel, shipmentStatusMeta } from "./shipmentMeta";
import type { CheckResult, Shipment } from "./types";

type Props = { shipmentId: string; onClose: () => void };

/** The query param that opens a shipment's detail, so the back button closes it */
export const SHIPMENT_PARAM = "shipment";

type OpenedHere = { shipmentOpenedHere?: boolean } | null;

/**
 * Reads and writes `?shipment=<id>`. Opening pushes a history entry; closing goes back
 * when this screen pushed it, and otherwise (a pasted link) drops the param in place.
 */
export function useShipmentParam() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const openedHere = Boolean((location.state as OpenedHere)?.shipmentOpenedHere);

  const open = useCallback((id: string) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set(SHIPMENT_PARAM, id);
      return next;
    }, { state: { shipmentOpenedHere: true } });
  }, [setParams]);

  const close = useCallback(() => {
    if (openedHere) {
      navigate(-1);
      return;
    }
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete(SHIPMENT_PARAM);
      return next;
    }, { replace: true });
  }, [openedHere, navigate, setParams]);

  return { shipmentId: params.get(SHIPMENT_PARAM), open, close };
}

const REFRESH_GAP_MS = 60000;

const PRIMARY = "shine inline-flex h-9 items-center gap-2 rounded bg-accent-500 px-3 text-sm font-semibold text-white transition-[color,background-color,transform] hover:bg-accent-600 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";
const SOFT = "shine inline-flex h-9 items-center gap-2 rounded border border-accent-100 bg-accent-50 px-3 text-sm font-semibold text-accent-600 transition-[color,background-color,transform] hover:bg-accent-100 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400";
const QUIET = "shine inline-flex h-8 items-center gap-1.5 rounded bg-gray-100 px-2.5 text-xs font-medium text-gray-700 transition-[color,background-color,transform] hover:bg-gray-200 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10";
const MENU_LINK = "shine flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs font-medium text-gray-700 transition-colors hover:bg-accent-50 hover:text-accent-700 focus-visible:bg-accent-50 focus-visible:text-accent-700 focus-visible:outline-none max-md:py-2.5 dark:text-gray-200 dark:hover:bg-accent-500/15 dark:hover:text-accent-300 dark:focus-visible:bg-accent-500/15 dark:focus-visible:text-accent-300";
const MENU_ICON = "flex size-7 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-500 dark:bg-white/5 dark:text-gray-400";

const DELIVERY_LABELS: Record<Shipment["deliveryType"], string> = { home: "Home delivery", hub: "Hub pick-up" };

/** Keeps Tab inside this dialog; keys from a dialog stacked on top (the booking modal) are left alone */
const useFocusTrap = (inside: MutableRefObject<HTMLElement | null>) => {
  useEffect(() => {
    const dialog = inside.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const from = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
      if (from !== dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener("keydown", onKey);
    return () => dialog.removeEventListener("keydown", onKey);
  }, [inside]);
};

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

const retryAtOf = (e: CourierError): number => {
  const at = typeof e.data?.retryAt === "string" ? Date.parse(e.data.retryAt) : NaN;
  return Number.isNaN(at) ? Date.now() + REFRESH_GAP_MS : at;
};

const problemText = (e: CourierError): string => {
  if (e.code === "SHIPMENT_NOT_ELIGIBLE" && Array.isArray(e.data?.reasons)) {
    const messages = (e.data.reasons as unknown[])
      .map((r) => (r && typeof (r as { message?: unknown }).message === "string" ? (r as { message: string }).message : null))
      .filter((m): m is string => Boolean(m));
    if (messages.length) return messages.join(" ");
  }
  return courierErrorText(e.code, e.message);
};

const checkText = (r: CheckResult): string => {
  if (r.httpStatus === 202) return "Already being checked";
  if (r.result === "adopted" || r.result === "retried_booked") return "Booked";
  if (r.result === "failed") return "Booking failed";
  const status = r.shipment?.status;
  if (!status || status === "booking" || status === "unknown_booking") return "Still checking with Steadfast";
  return shipmentStatusMeta(status).label;
};

const Stamp = ({ iso }: { iso: string | null }) => {
  const m = iso ? moment(iso) : null;
  if (!m || !m.isValid()) return <>—</>;
  return (
    <time dateTime={iso ?? undefined}>
      <span className="block">{m.format("DD MMM YYYY")}</span>
      <span className="block text-[11px] text-gray-400 dark:text-gray-500">{m.format("hh:mm:ss A")}</span>
    </time>
  );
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

const flagPills = (s: Shipment): string[] => {
  const pills: string[] = [];
  if (s.flags.cancelRequested) pills.push("Cancel requested");
  if (s.flags.providerCancelRequest) pills.push("Steadfast asked to cancel");
  const progress = returnProgressLabel(s.flags.returnProgress);
  if (progress) pills.push(progress);
  else if (s.flags.returnStatus) pills.push(`Return ${s.flags.returnStatus}`);
  if (s.flags.stale) pills.push("Not updated for a while");
  return pills;
};

/** One shipment in a side panel: status, ids, details, timeline, and Refresh / Retry / Check again */
export default function ShipmentDetailModal({ shipmentId, onClose }: Props) {
  const titleId = useId();
  // Escape inside the Options menu closes the menu only, not the whole panel
  const escapeInMenu = useRef(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      escapeInMenu.current = event.target instanceof Element && Boolean(event.target.closest('[role="menu"]'));
      setTimeout(() => { escapeInMenu.current = false; }, 0);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const close = useCallback(() => {
    if (escapeInMenu.current) return;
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
  const [copyNote, setCopyNote] = useState("");
  const [retrying, setRetrying] = useState(false);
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

  useEffect(() => {
    if (!copyNote) return;
    const t = setTimeout(() => setCopyNote(""), 2000);
    return () => clearTimeout(t);
  }, [copyNote]);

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

  const copy = (code: string) => {
    const failed = () => setCopyNote("Couldn't copy. Select the code and copy it.");
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(code).then(() => setCopyNote("Copied"), failed);
  };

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
        <button type="button" className={QUIET} aria-label="Close shipment" onClick={onClose}>Close</button>
      </div>
    );
  } else if (!s) {
    body = (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p className="text-error-600 dark:text-error-400">Could not load the shipment.</p>
        <button type="button" className={QUIET} onClick={() => refetch()}>Try again</button>
      </div>
    );
  } else {
    const secondary = s.providerStatus ? providerStatusLabel(s.providerStatus) : null;
    const canCheck = canEdit && !settled;
    const pills = flagPills(s);
    const busy = refresh.isPending || check.isPending;

    body = (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {meta ? (
              <span className={`${PILL} ${meta.pill}`}>
                <span className={`size-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                {meta.label}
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
                  {code ? (
                    <Link role="menuitem" tabIndex={-1} to={`/orderdetails/${s.orderId}`} className={MENU_LINK} onClick={run(() => undefined)}>
                      <span className={MENU_ICON}><TbSticker2 className="size-3.5" aria-hidden="true" /></span>
                      Print sticker
                    </Link>
                  ) : null}
                  <Link role="menuitem" tabIndex={-1} to={`/orderdetails/${s.orderId}`} className={MENU_LINK} onClick={run(() => undefined)}>
                    <span className={MENU_ICON}><FiFileText className="size-3.5" aria-hidden="true" /></span>
                    Open order
                  </Link>
                </>
              )}
            </OptionsMenu>
          </div>
        </div>

        <p role="status" aria-label="Result" className="text-sm text-accent-700 empty:hidden dark:text-accent-400">{result}</p>
        {problem ? (
          <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400">
            {problem}
          </p>
        ) : null}

        {s.error?.message ? (
          <p className={`rounded-lg px-3 py-2 text-sm ${s.status === "failed"
            ? "bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-400"
            : "bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"}`}
          >
            {s.error.message}
          </p>
        ) : null}
        {!settled ? <p className="text-sm text-gray-600 dark:text-gray-300">Checking with Steadfast. This finishes by itself.</p> : null}
        {s.serviceAlert?.message ? (
          <p className="text-sm text-warning-700 dark:text-warning-400">Steadfast says: {s.serviceAlert.message}</p>
        ) : null}
        {pills.length ? (
          <ul aria-label="Flags" className="flex flex-wrap gap-2">{pills.map((p) => <Pill key={p}>{p}</Pill>)}</ul>
        ) : null}

        {code || consignment ? (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-xl border border-gray-100 p-3 dark:border-white/[0.05]">
            {code ? (
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">Tracking code</p>
                <p className="mt-0.5 inline-flex items-center gap-2 font-mono text-sm text-gray-900 dark:text-white/90">
                  {code}
                  <button type="button" className={QUIET} aria-label="Copy tracking code" onClick={() => copy(code)}>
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
                Open in Steadfast<span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
          </div>
        ) : null}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Info label="Recipient">{s.recipient.name || "—"}</Info>
          <Info label="Phone"><span className="font-mono">{s.recipient.phone || "—"}</span></Info>
          <Info label="Address" wide>{s.recipient.address || "—"}</Info>
          <Info label="Order">
            <Link
              to={`/orderdetails/${s.orderId}`}
              className="font-medium text-accent-600 underline-offset-2 hover:underline dark:text-accent-400"
            >
              Open order<span className="sr-only"> {s.invoice}</span>
            </Link>
          </Info>
          <Info label="Delivery type">{DELIVERY_LABELS[s.deliveryType] ?? s.deliveryType}</Info>
          <Info label="Cash on delivery">{taka(Math.round(s.codAmount))}</Info>
          <Info label="Collected">{s.codCollected === null ? "—" : taka(Math.round(s.codCollected))}</Info>
          <Info label="Delivery charge">{s.deliveryCharge === null ? "— (reported on delivery)" : taka(s.deliveryCharge)}</Info>
          <Info label="Booked by">{s.createdBy?.name ?? "—"}</Info>
          <Info label="Created"><Stamp iso={s.createdAt} /></Info>
        </dl>

        <TrackingTimeline shipmentId={shipmentId} />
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
