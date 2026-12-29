import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject, ReactNode } from "react";
import { Link } from "react-router";
import toast from "react-hot-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FiAlertCircle, FiCheck, FiCopy, FiPrinter } from "react-icons/fi";
import { Modal } from "../../ui/modal";
import { usePermission } from "../../../hooks/usePermission";
import { takaRounded } from "../money";
import { courierApi, courierErrorOf } from "../api";
import { useCopyCode } from "../hooks/useCopyCode";
import { ck } from "../queryKeys";
import { courierErrorText, providerName, unknownBookingLabel } from "../shipmentMeta";
import { useFocusTrap } from "../useFocusTrap";
import { useCouriers } from "../hooks/useCouriers";
import PathaoBookingFields from "../pathao/PathaoBookingFields";
import { codRoundingNote, initialPathaoForm, pathaoErrors, pathaoOverrides } from "../pathao/pathaoBookingForm";
import type { PathaoForm } from "../pathao/pathaoBookingForm";
import type {
  BookOverrides, BookResult, BookingPreview, DeliveryType, EligibilityReason, FieldErrors, PathaoBookingDefaults, Shipment,
} from "../types";
import CourierPicker from "./CourierPicker";
import {
  ADDRESS_MAX, NOTE_MAX, clientErrors, codChanged, fieldMessage, initialForm, overridesFrom,
} from "./bookingForm";
import type { BookingForm } from "./bookingForm";

type Props = {
  orderId: string | null;
  retryShipmentId?: string | null;
  invoiceId?: string | null;
  onClose: () => void;
  onBooked?: (s: Shipment) => void;
  onPrintSticker?: (orderId: string) => void;
  /** The courier chosen outside (Ready to Ship); without one the modal picks, or the server books its default */
  provider?: string | null;
};

// Our own limiter, not a Steadfast state, so it is not a CourierErrorCode (Ruling: local copy)
const LOCAL_LIMIT_TEXT = "Too many bookings at once. Try again in a few seconds.";
// A courier that can look an invoice up settles a slow booking itself; one that can't waits for its own confirmation
const slowText = (label: string) => `${label} is slow to answer; we'll finish this automatically`;
const waitText = (label: string) => `${label} is slow to answer; we'll wait for it to confirm the booking`;

// Field errors these keys belong to show under their own control; every other key
// (name, phone, address, invoice) has no input here and goes in the shipping list.
const BASE_INPUT_KEYS = ["codAmount", "codReason", "note"];
const STEADFAST_INPUT_KEYS = [...BASE_INPUT_KEYS, "deliveryType"];
const LOCATION_INPUT_KEYS = [...BASE_INPUT_KEYS, "storeId", "weightKg", "itemQuantity", "itemType", "deliverySpeed",
  "destination", "destination.cityId", "destination.zoneId", "destination.areaId"];

// A preview for a courier with locations that came without its booking block: Pathao's own defaults
const PATHAO_FALLBACK: PathaoBookingDefaults = {
  storeId: null, weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 1, destination: null,
};

const DELIVERY: { value: DeliveryType; label: string }[] = [
  { value: "home", label: "Home delivery" },
  { value: "hub", label: "Hub pick-up" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const inputClass =
  "h-11 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-800 shadow-theme-xs placeholder:text-gray-400 transition-colors focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30";
const labelClass = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";
const hintClass = "mt-1.5 text-xs text-gray-500 dark:text-gray-400";
const errorClass = "mt-1.5 text-xs text-error-600 dark:text-error-400";
const primaryClass =
  "shine inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-accent-500 px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed disabled:opacity-50";
const quietClass =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed disabled:opacity-50 dark:text-gray-300 dark:hover:bg-white/5";
const softClass =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-accent-50 px-4 text-sm font-medium text-accent-700 transition-colors hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 dark:bg-accent-500/15 dark:text-accent-400 dark:hover:bg-accent-500/25";

type Mode = { kind: "book" } | { kind: "retry"; shipmentId: string };
type Outcome =
  | { kind: "booked"; shipment: Shipment }
  | { kind: "checking"; shipment: Shipment }
  | { kind: "failedExists"; shipmentId: string }
  | { kind: "activeExists" }
  | { kind: "notEligible"; reasons: EligibilityReason[] };
// blocks: Steadfast or the account can't take bookings now, so another click only adds noise
type ApiProblem = { text: string; blocks: boolean };

const reasonsOf = (data: Record<string, unknown> | null): EligibilityReason[] =>
  Array.isArray(data?.reasons)
    ? (data.reasons as unknown[]).filter((r): r is EligibilityReason =>
      Boolean(r) && typeof (r as EligibilityReason).message === "string")
    : [];

const problemFor = (
  status: number | null, code: string | null, message: string, data: Record<string, unknown> | null, provider: string,
): ApiProblem => {
  if (code === "RATE_LIMITED_LOCAL") return { text: LOCAL_LIMIT_TEXT, blocks: false };
  const blocks = status === 502 || status === 503;
  if (code === "COURIER_RATE_LIMITED") {
    const at = typeof data?.retryAt === "string" ? hhmm(data.retryAt) : null;
    return { text: `${courierErrorText(code, undefined, provider)}${at ? ` Booking resumes at ${at}` : ""}`, blocks };
  }
  if (code === "COURIER_SUSPENDED" && typeof data?.alert === "string" && data.alert) {
    return { text: `${providerName(provider)} has paused bookings: ${data.alert}. We'll try again automatically.`, blocks };
  }
  return { text: courierErrorText(code, message, provider), blocks };
};

export default function BookOrderModal(props: Props) {
  const { orderId, onClose } = props;
  const open = Boolean(orderId);
  const titleId = useId();
  // A booking in flight must finish where the user can see its answer
  const busyRef = useRef(false);
  const close = useCallback(() => {
    if (!busyRef.current) onClose();
  }, [onClose]);

  // Runs before the flow's passive effect moves focus in, so it records the trigger
  useLayoutEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    return () => {
      if (back && back.isConnected) back.focus();
    };
  }, [open]);

  return (
    <Modal isOpen={open} onClose={close} ariaLabelledBy={titleId} className="max-w-xl">
      {orderId && (
        <BookingFlow key={orderId} {...props} orderId={orderId} titleId={titleId} busyRef={busyRef} onCancel={close} />
      )}
    </Modal>
  );
}

type FlowProps = Props & { orderId: string; titleId: string; busyRef: MutableRefObject<boolean>; onCancel: () => void };

function BookingFlow({
  orderId, retryShipmentId, invoiceId, onClose, onBooked, onPrintSticker, titleId, busyRef, onCancel, provider: givenProvider,
}: FlowProps) {
  const queryClient = useQueryClient();
  const canEditCod = usePermission("courier-delivery", "edit");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const stateHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const inFlight = useRef(false);
  useFocusTrap(rootRef);

  // gcTime 0 + no focus refetch: every opening starts from a fresh preview, and a
  // refetch never resets what the user has typed
  // A caller that already knows the failed booking (the Ready row's Retry, the shipment
  // panel) opens straight on the Retry form, never on a "can't be booked yet" detour
  const [mode, setMode] = useState<Mode>(
    retryShipmentId ? { kind: "retry", shipmentId: retryShipmentId } : { kind: "book" },
  );
  // Retry mode previews the failed shipment's re-send (same invoice, the store's current
  // defaults), so the form confirms exactly what the retry will send
  const retryId = mode.kind === "retry" ? mode.shipmentId : null;

  // The courier: staff's pick here, else the one chosen outside, else (with a choice to make) the remembered or
  // default one. With one courier none is sent and the server books its default, as before couriers were choosable.
  const { couriers, defaultProvider, settled: couriersKnown } = useCouriers();
  const [chosen, setChosen] = useState<string | null>(null);
  const pickable = couriers.length > 1;
  const provider = chosen ?? givenProvider ?? (pickable ? defaultProvider : null);

  // A retry books with the failed shipment's own courier, so it names none
  const previewQuery = useQuery({
    queryKey: retryId ? [...ck.preview(orderId), "retry", retryId] : provider ? [...ck.preview(orderId), provider] : ck.preview(orderId),
    queryFn: () => {
      if (retryId) return courierApi.preview(orderId, undefined, retryId);
      return provider ? courierApi.preview(orderId, undefined, null, provider) : courierApi.preview(orderId);
    },
    // Wait for the courier list only while it decides which courier to preview
    enabled: Boolean(retryId || provider) || couriersKnown,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const preview = previewQuery.data;
  // An answer from before couriers were choosable names none: that was Steadfast
  const courier = preview?.provider ?? (retryId ? null : provider) ?? "steadfast";
  const label = preview?.label ?? couriers.find((c) => c.provider === courier)?.label ?? providerName(courier);
  const withLocations = Boolean(preview?.capabilities?.locations);

  const [edits, setEdits] = useState<BookingForm | null>(null);
  const [pathaoEdits, setPathaoEdits] = useState<PathaoForm | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [serverFields, setServerFields] = useState<FieldErrors>({});
  const [announce, setAnnounce] = useState("");

  const initial = useMemo(() => (preview ? initialForm(preview) : null), [preview]);
  const form = edits ?? initial;
  const pathaoInitial = useMemo(
    () => (preview?.capabilities?.locations ? initialPathaoForm(preview.booking ?? PATHAO_FALLBACK) : null),
    [preview],
  );
  const pathaoForm = pathaoEdits ?? pathaoInitial;

  const invalidate = () => {
    for (const queryKey of [ck.readyAll(), ck.byOrder(orderId), ["order", orderId], ["orders"]]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };

  const mutation = useMutation({
    mutationFn: (overrides: BookOverrides): Promise<BookResult> => {
      if (mode.kind === "retry") return courierApi.retry(mode.shipmentId, overrides);
      return provider ? courierApi.book(orderId, overrides, provider) : courierApi.book(orderId, overrides);
    },
    onSuccess: (result) => {
      if (result.httpStatus === 202) {
        if (preview?.capabilities?.invoiceLookup === false) {
          // Nothing can ask this courier about the invoice: the booking waits for its confirmation, and booking
          // again now could make a second parcel (PFR-SH5), so the modal stays on a notice with Book off
          toast(waitText(label));
          setOutcome({ kind: "checking", shipment: result.shipment });
          setAnnounce(unknownBookingLabel(courier));
          return;
        }
        // The courier took the request but has not confirmed it; the reconcile job settles it
        toast(slowText(label));
        onClose();
        return;
      }
      setOutcome({ kind: "booked", shipment: result.shipment });
      setAnnounce(result.shipment.trackingCode ? `Booked. Tracking ${result.shipment.trackingCode}` : "Booked");
      onBooked?.(result.shipment);
    },
    onError: (error) => {
      const { status, code, message, data } = courierErrorOf(error);
      if (code === "SHIPMENT_EXISTS") {
        const shipmentId = typeof data?.shipmentId === "string" ? data.shipmentId : null;
        setOutcome(data?.status === "failed" && shipmentId ? { kind: "failedExists", shipmentId } : { kind: "activeExists" });
        return;
      }
      if (code === "SHIPMENT_NOT_ELIGIBLE") {
        setOutcome({ kind: "notEligible", reasons: reasonsOf(data) });
        return;
      }
      if (code === "COURIER_VALIDATION_FAILED") {
        const fields = data?.fields && typeof data.fields === "object" ? (data.fields as FieldErrors) : {};
        setServerFields(fields);
        setAnnounce(courierErrorText(code, undefined, courier));
        return;
      }
      const next = problemFor(status, code, message, data, courier);
      setProblem(next);
      setAnnounce(next.text);
    },
    onSettled: () => {
      inFlight.current = false;
      busyRef.current = false;
      invalidate();
    },
  });
  const pending = mutation.isPending;

  // Focus follows the state, so a screen reader hears the new heading
  const stateKey = previewQuery.isPending ? "loading"
    : previewQuery.isError ? "preview-error"
      : outcome ? outcome.kind
        : preview && !preview.eligible ? `ineligible-${mode.kind}`
          : `form-${mode.kind}`;
  useEffect(() => {
    (stateHeadingRef.current ?? titleRef.current)?.focus();
  }, [stateKey]);

  const errors: FieldErrors = {
    ...(form && initial ? clientErrors(form, initial) : {}),
    ...(pathaoForm ? pathaoErrors(pathaoForm) : {}),
  };
  const inputKeys = withLocations ? LOCATION_INPUT_KEYS : STEADFAST_INPUT_KEYS;
  const fields: FieldErrors = { ...(preview?.fields ?? {}), ...serverFields };
  const shippingIssues = Object.keys(fields).filter((key) => !inputKeys.includes(key))
    .map((key) => fieldMessage(fields, key)).filter((m): m is string => Boolean(m));
  const messageFor = (key: string) => fieldMessage(errors, key) ?? fieldMessage(fields, key);

  const blockedByPreview = !preview?.eligible;
  const canSubmit = Boolean(form && initial) && !pending && !blockedByPreview && !problem?.blocks
    && Object.keys(errors).length === 0 && shippingIssues.length === 0;

  const submit = () => {
    if (inFlight.current || !canSubmit || !form || !initial) return;
    inFlight.current = true;
    busyRef.current = true;
    setProblem(null);
    setAnnounce(`Booking with ${label}…`);
    mutation.mutate({
      ...overridesFrom(form, initial),
      ...(pathaoForm && pathaoInitial ? pathaoOverrides(pathaoForm, pathaoInitial) : {}),
    });
  };

  const set = (patch: Partial<BookingForm>) => {
    if (!form) return;
    setEdits({ ...form, ...patch });
    // A server message about a field is stale once the field changes
    setServerFields((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(patch)) delete next[key];
      return next;
    });
  };

  const setPathao = (patch: Partial<PathaoForm>) => {
    if (!pathaoForm) return;
    setPathaoEdits({ ...pathaoForm, ...patch });
    setServerFields((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(prev)) {
        if (Object.keys(patch).some((k) => key === k || key.startsWith(`${k}.`))) delete next[key];
      }
      return next;
    });
  };

  // Another courier previews afresh: its own defaults, nothing typed for the last one carries over
  const chooseCourier = (next: string) => {
    if (next === provider) return;
    setChosen(next);
    setEdits(null);
    setPathaoEdits(null);
    setServerFields({});
    setProblem(null);
    setOutcome(null);
  };

  const switchToRetry = (shipmentId: string) => {
    setMode({ kind: "retry", shipmentId });
    setOutcome(null);
    setProblem(null);
    setServerFields({});
    // The retry preview brings its own starting values
    setEdits(null);
    setPathaoEdits(null);
  };

  const { note: copyNote, copy } = useCopyCode();
  useEffect(() => {
    if (copyNote) setAnnounce(copyNote);
  }, [copyNote]);

  // The order list opens the modal without knowing about a failed booking: when the
  // preview names one (and nothing else blocks the order), go straight to Retry
  const previewRetryId = mode.kind === "book" && !retryShipmentId && preview && !preview.eligible
    && preview.retryShipmentId && preview.reasons.every((r) => r.code === "RETRY_EXISTING")
    ? preview.retryShipmentId : null;
  useEffect(() => {
    if (previewRetryId) switchToRetry(previewRetryId);
    // switchToRetry only sets state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewRetryId]);

  // A current server names the courier; then the title carries the invoice too (wireframe §2)
  const titleInvoice = preview?.provider ? preview.invoice ?? invoiceId ?? null : null;
  const title = mode.kind === "retry" ? "Retry booking" : `Book with ${label}${titleInvoice ? ` — ${titleInvoice}` : ""}`;
  const failedId = retryShipmentId ?? preview?.retryShipmentId ?? null;

  let body: ReactNode;
  let footer: ReactNode;
  const closeButton = (label = "Close") => (
    <button type="button" className={quietClass} onClick={onCancel}>{label}</button>
  );

  if (previewQuery.isPending) {
    body = (
      <div aria-busy="true" className="space-y-3">
        <span className="sr-only">Loading the booking preview</span>
        <div className="h-20 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
        <div className="h-11 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
        <div className="h-11 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
      </div>
    );
    footer = closeButton("Cancel");
  } else if (previewQuery.isError) {
    const e = courierErrorOf(previewQuery.error);
    body = (
      <Notice tone="danger" heading="Couldn't load the preview" headingRef={stateHeadingRef}>
        {courierErrorText(e.code, e.message, courier)}
      </Notice>
    );
    footer = closeButton();
  } else if (outcome?.kind === "booked") {
    const s = outcome.shipment;
    body = (
      <div className="space-y-4">
        <div className="rounded-2xl border border-gray-200 p-5 dark:border-gray-800">
          <div className="flex items-start justify-between gap-4">
            <h3 ref={stateHeadingRef} tabIndex={-1} className="text-sm font-medium text-gray-500 focus:outline-none dark:text-gray-400">
              <span className="inline-flex items-center gap-1.5 text-accent-700 dark:text-accent-400">
                <FiCheck aria-hidden className="size-4" />Booked
              </span>
              {" · Tracking "}
              <code className="mt-2 block font-mono text-2xl font-medium tracking-wide text-gray-900 tabular-nums dark:text-white/90">
                {s.trackingCode ?? "—"}
              </code>
            </h3>
            {s.trackingCode && (
              <button type="button" className={softClass} onClick={() => copy(s.trackingCode as string)}>
                <FiCopy aria-hidden className="size-4" />Copy
              </button>
            )}
          </div>
          {s.consignmentId && (
            <p className="mt-3 text-xs text-gray-500 tabular-nums dark:text-gray-400">Consignment {s.consignmentId}</p>
          )}
        </div>
        {s.serviceAlert?.message && (
          <p className="rounded-xl bg-warning-50 px-4 py-3 text-sm text-warning-700 dark:bg-warning-500/15 dark:text-warning-400">
            Booked. {label} says: {s.serviceAlert.message.replace(/\.$/, "")}.
          </p>
        )}
      </div>
    );
    footer = (
      <>
        {closeButton("Done")}
        {onPrintSticker && (
          <button type="button" className={primaryClass} onClick={() => onPrintSticker(orderId)}>
            <FiPrinter aria-hidden className="size-4" />Print sticker
          </button>
        )}
      </>
    );
  } else if (outcome?.kind === "checking") {
    body = (
      <Notice tone="warning" heading={unknownBookingLabel(courier)} headingRef={stateHeadingRef}>
        {`We sent this order to ${label} but have no answer yet. Don't book it again: ${label} usually confirms within a few minutes. If it doesn't within 30 minutes, the order shows in Needs attention.`}
      </Notice>
    );
    footer = (
      <>
        {closeButton()}
        <button type="button" className={primaryClass} disabled>Book</button>
      </>
    );
  } else if (outcome?.kind === "failedExists") {
    body = (
      <Notice tone="warning" heading="This order has a failed booking" headingRef={stateHeadingRef}>
        {`Retry it with the same invoice, so ${label} can't book the parcel twice.`}
      </Notice>
    );
    footer = (
      <>
        {closeButton()}
        <button type="button" className={primaryClass} onClick={() => switchToRetry(outcome.shipmentId)}>Retry booking</button>
      </>
    );
  } else if (outcome?.kind === "activeExists") {
    body = (
      <Notice tone="neutral" heading="Already booked" headingRef={stateHeadingRef}>
        {`This order already has an active ${label} shipment.`}{" "}
        <Link to={`/orderdetails/${orderId}`} className="font-medium text-accent-700 underline underline-offset-2 dark:text-accent-400">
          Open the order
        </Link>
      </Notice>
    );
    footer = closeButton();
  } else if (outcome?.kind === "notEligible" || (preview && !preview.eligible)) {
    const reasons = outcome?.kind === "notEligible" ? outcome.reasons : preview?.reasons ?? [];
    // Only when the failed booking is the sole blocker; with another reason the retry would be refused too
    const canRetry = mode.kind === "book" && outcome == null && failedId && reasons.length > 0 && reasons.every((r) => r.code === "RETRY_EXISTING");
    body = (
      <Notice tone="warning" heading="This order can't be booked yet" headingRef={stateHeadingRef}>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {reasons.map((r) => <li key={`${r.code}-${r.message}`}>{r.message}</li>)}
        </ul>
        {canRetry && (
          <button type="button" className={`${softClass} mt-4`} onClick={() => switchToRetry(failedId)}>Retry booking</button>
        )}
      </Notice>
    );
    footer = (
      <>
        {closeButton()}
        <button type="button" className={primaryClass} disabled>Book</button>
      </>
    );
  } else if (form && initial && preview) {
    body = (
      <BookingFields
        preview={preview}
        invoiceId={invoiceId ?? null}
        form={form}
        initial={initial}
        canEditCod={canEditCod}
        disabled={pending}
        messageFor={messageFor}
        onChange={set}
        shippingIssues={shippingIssues}
        problem={problem}
        showDelivery={!withLocations}
        codNote={withLocations ? codRoundingNote(preview.codOriginal ?? preview.codAmount ?? 0) : null}
        courierFields={pathaoForm ? (
          <PathaoBookingFields
            provider={courier}
            form={pathaoForm}
            onChange={setPathao}
            messageFor={messageFor}
            codAmount={form.codAmount.trim() === "" || !Number.isFinite(Number(form.codAmount)) ? null : Number(form.codAmount)}
            disabled={pending}
          />
        ) : null}
      />
    );
    footer = (
      <>
        <button type="button" className={quietClass} onClick={onCancel} disabled={pending}>Cancel</button>
        <button type="button" className={primaryClass} onClick={submit} disabled={!canSubmit}>
          {pending ? "Booking…" : "Book"}
        </button>
      </>
    );
  }

  return (
    <div ref={rootRef} className="p-6 sm:p-8">
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pr-12 text-lg font-semibold text-gray-900 focus:outline-none dark:text-white/90">
        {title}
      </h2>
      <p role="status" aria-live="polite" className="sr-only">{announce}</p>
      {pickable && mode.kind === "book" && !outcome && provider && (
        <div className="mt-6">
          <CourierPicker value={provider} onChange={chooseCourier} couriers={couriers} disabled={pending} />
        </div>
      )}
      <div className="mt-6">{body}</div>
      <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">{footer}</div>
    </div>
  );
}

type Tone = "neutral" | "warning" | "danger";
const NOTICE_TONES: Record<Tone, string> = {
  neutral: "border-gray-200 dark:border-gray-800",
  warning: "border-warning-200 bg-warning-50/60 dark:border-warning-500/20 dark:bg-warning-500/10",
  danger: "border-error-200 bg-error-50/60 dark:border-error-500/20 dark:bg-error-500/10",
};

function Notice({ tone, heading, headingRef, children }: {
  tone: Tone; heading: string; headingRef: MutableRefObject<HTMLHeadingElement | null>; children: ReactNode;
}) {
  return (
    <div role={tone === "danger" ? "alert" : undefined} className={`rounded-2xl border p-5 ${NOTICE_TONES[tone]}`}>
      <h3 ref={headingRef} tabIndex={-1} className="text-base font-medium text-gray-900 focus:outline-none dark:text-white/90">{heading}</h3>
      <div className="mt-2 text-sm text-gray-600 dark:text-gray-400">{children}</div>
    </div>
  );
}

type FieldsProps = {
  preview: BookingPreview;
  invoiceId: string | null;
  form: BookingForm;
  initial: BookingForm;
  canEditCod: boolean;
  disabled: boolean;
  messageFor: (key: string) => string | null;
  onChange: (patch: Partial<BookingForm>) => void;
  shippingIssues: string[];
  problem: ApiProblem | null;
  /** Home delivery / Hub pick-up: Steadfast's choice; a courier with locations asks for the place instead */
  showDelivery?: boolean;
  /** The courier's own controls (Pathao: store, location, weight, quote), shown above the COD */
  courierFields?: ReactNode;
  /** Said under the COD, e.g. the amount before a courier rounded it to whole taka */
  codNote?: string | null;
};

function BookingFields({
  preview, invoiceId, form, initial, canEditCod, disabled, messageFor, onChange, shippingIssues, problem, showDelivery = true,
  courierFields = null, codNote = null,
}: FieldsProps) {
  const id = useId();
  const payload = preview.payload ?? {};
  const str = (key: string) => (typeof payload[key] === "string" ? (payload[key] as string) : null);
  const name = str("recipient_name");
  const phone = str("recipient_phone");
  const address = str("recipient_address");
  const items = typeof payload.total_lot === "number" ? payload.total_lot
    : typeof payload.item_quantity === "number" ? payload.item_quantity : null;
  const computed = preview.codOriginal ?? preview.codAmount;
  const changed = codChanged(form, initial);

  const codError = messageFor("codAmount");
  const reasonError = messageFor("codReason");
  const noteError = messageFor("note");
  const deliveryError = messageFor("deliveryType");

  return (
    <div className="space-y-6">
      <dl className="grid gap-3 rounded-2xl bg-gray-50 p-4 text-sm dark:bg-white/[0.03] sm:grid-cols-[96px_1fr]">
        <dt className="text-gray-500 dark:text-gray-400">Invoice</dt>
        <dd className="flex flex-wrap items-baseline gap-x-2 text-gray-900 dark:text-white/90">
          <span className="font-mono tabular-nums">{preview.invoice ?? invoiceId ?? "—"}</span>
          {items !== null && <span className="text-gray-500 dark:text-gray-400">{`${items} ${items === 1 ? "item" : "items"}`}</span>}
        </dd>
        <dt className="text-gray-500 dark:text-gray-400">Recipient</dt>
        <dd className="text-gray-900 tabular-nums dark:text-white/90">{name || phone ? [name ?? "—", phone ?? "—"].join(" · ") : "—"}</dd>
        <dt className="text-gray-500 dark:text-gray-400">Address</dt>
        <dd className="text-gray-900 dark:text-white/90">
          {address ?? "—"}
          {address && <span className="ml-2 font-mono text-xs text-gray-400 tabular-nums">{`${address.length}/${ADDRESS_MAX}`}</span>}
        </dd>
      </dl>

      {shippingIssues.length > 0 && (
        <div role="alert" aria-labelledby={`${id}-fix`} className="rounded-2xl border border-error-200 bg-error-50/60 p-4 text-sm dark:border-error-500/20 dark:bg-error-500/10">
          <p id={`${id}-fix`} className="flex items-center gap-2 font-medium text-error-700 dark:text-error-400">
            <FiAlertCircle aria-hidden className="size-4" />Fix the shipping info first
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-error-700 dark:text-error-400">
            {shippingIssues.map((m) => <li key={m}>{m}</li>)}
          </ul>
          <p className="mt-2 text-gray-600 dark:text-gray-400">Edit the order's shipping details, then open this again.</p>
        </div>
      )}

      {courierFields}

      <div>
        {canEditCod ? (
          <>
            <label htmlFor={`${id}-cod`} className={labelClass}>Cash to collect (COD)</label>
            <input
              id={`${id}-cod`}
              type="number"
              inputMode="decimal"
              min={0}
              max={1_000_000}
              step="0.01"
              value={form.codAmount}
              disabled={disabled}
              onChange={(e) => onChange({ codAmount: e.target.value })}
              aria-invalid={Boolean(codError)}
              aria-describedby={`${id}-cod-hint${codError ? ` ${id}-cod-error` : ""}`}
              className={`${inputClass} tabular-nums`}
            />
            <p id={`${id}-cod-hint`} className={hintClass}>{`computed ${takaRounded(computed)}`}</p>
            {codNote && <p className={hintClass}>{codNote}</p>}
            {codError && <p id={`${id}-cod-error`} className={errorClass}>{codError}</p>}
          </>
        ) : (
          <>
            <p className={labelClass}>Cash to collect (COD)</p>
            <p className="text-base font-medium text-gray-900 tabular-nums dark:text-white/90">{form.codAmount.trim() === "" ? "—" : takaRounded(Number(form.codAmount))}</p>
            {codNote && <p className={hintClass}>{codNote}</p>}
          </>
        )}
      </div>

      {canEditCod && changed && (
        <div>
          <label htmlFor={`${id}-reason`} className={labelClass}>Reason for the change</label>
          <input
            id={`${id}-reason`}
            type="text"
            required
            value={form.codReason}
            disabled={disabled}
            onChange={(e) => onChange({ codReason: e.target.value })}
            aria-invalid={Boolean(reasonError)}
            aria-describedby={reasonError ? `${id}-reason-error` : undefined}
            placeholder="bKash advance received"
            className={inputClass}
          />
          {reasonError && <p id={`${id}-reason-error`} className={errorClass}>{reasonError}</p>}
        </div>
      )}

      <div>
        <div className="flex items-baseline justify-between">
          <label htmlFor={`${id}-note`} className={labelClass}>Note</label>
          <span id={`${id}-note-count`} className="font-mono text-xs text-gray-400 tabular-nums">{`${form.note.length}/${NOTE_MAX}`}</span>
        </div>
        <textarea
          id={`${id}-note`}
          rows={2}
          value={form.note}
          disabled={disabled}
          onChange={(e) => onChange({ note: e.target.value })}
          aria-invalid={Boolean(noteError)}
          aria-describedby={`${id}-note-count${noteError ? ` ${id}-note-error` : ""}`}
          className={`${inputClass} h-auto min-h-20 py-2.5`}
        />
        {noteError && <p id={`${id}-note-error`} className={errorClass}>{noteError}</p>}
      </div>

      {showDelivery && <div>
        <p id={`${id}-delivery`} className={labelClass}>Delivery</p>
        <div role="radiogroup" aria-labelledby={`${id}-delivery`} aria-describedby={deliveryError ? `${id}-delivery-error` : undefined} className="grid grid-cols-2 gap-3">
          {DELIVERY.map((d) => (
            <label
              key={d.value}
              className={`flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-accent-500/30 ${
                form.deliveryType === d.value
                  ? "border-accent-400 bg-accent-50/60 text-gray-900 dark:border-accent-500/40 dark:bg-accent-500/10 dark:text-white/90"
                  : "border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
              }`}
            >
              <input
                type="radio"
                name={`${id}-delivery-type`}
                value={d.value}
                checked={form.deliveryType === d.value}
                disabled={disabled}
                onChange={() => onChange({ deliveryType: d.value })}
                className="size-4 accent-accent-500"
              />
              {d.label}
            </label>
          ))}
        </div>
        {deliveryError && <p id={`${id}-delivery-error`} className={errorClass}>{deliveryError}</p>}
      </div>}

      {problem && (
        <p role="alert" className="flex gap-2 rounded-xl bg-error-50 px-4 py-3 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400">
          <FiAlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{problem.text}</span>
        </p>
      )}
    </div>
  );
}
