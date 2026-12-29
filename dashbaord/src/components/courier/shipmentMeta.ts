import { PILL } from "../tables/OrderTable/orderMeta";
import type { CourierError } from "./api";
import type {
  CheckResult, CourierErrorCode, Shipment, ShipmentBucket, ShipmentStatus, SteadfastReturnStatus, SteadfastStatus,
} from "./types";

export { PILL };

export type Tone = "neutral" | "info" | "brand" | "warning" | "success" | "danger" | "attention" | "purple";

// Same classes as the order status pills (orderMeta STATUS_TONES) so shipments look like orders
export const TONE_CLASSES: Record<Tone, { pill: string; dot: string }> = {
  neutral: { pill: "bg-gray-100 text-gray-700 ring-gray-500/20 dark:bg-white/5 dark:text-gray-300", dot: "bg-gray-500" },
  info: { pill: "bg-blue-light-50 text-blue-light-700 ring-blue-light-500/20 dark:bg-blue-light-500/15 dark:text-blue-light-400", dot: "bg-blue-light-500" },
  brand: { pill: "bg-brand-50 text-brand-700 ring-brand-500/20 dark:bg-brand-500/15 dark:text-brand-400", dot: "bg-brand-500" },
  warning: { pill: "bg-warning-50 text-warning-700 ring-warning-500/20 dark:bg-warning-500/15 dark:text-warning-400", dot: "bg-warning-500" },
  success: { pill: "bg-accent-50 text-accent-700 ring-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400", dot: "bg-accent-500" },
  danger: { pill: "bg-error-50 text-error-700 ring-error-500/20 dark:bg-error-500/15 dark:text-error-400", dot: "bg-error-500" },
  attention: { pill: "bg-orange-50 text-orange-700 ring-orange-500/20 dark:bg-orange-500/15 dark:text-orange-400", dot: "bg-orange-500" },
  purple: { pill: "bg-theme-purple-500/10 text-theme-purple-500 ring-theme-purple-500/20 dark:bg-theme-purple-500/15", dot: "bg-theme-purple-500" },
};

export const SHIPMENT_STATUSES: ShipmentStatus[] = ["booking", "booked", "unknown_booking", "failed", "in_transit", "on_hold",
  "awaiting_approval", "delivered", "partially_delivered", "cancelled", "exception"];

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  booking: "Booking…",
  booked: "Booked",
  unknown_booking: "Checking with Steadfast",
  failed: "Booking failed",
  in_transit: "In transit",
  on_hold: "On hold",
  awaiting_approval: "Awaiting confirmation",
  delivered: "Delivered",
  partially_delivered: "Partially delivered",
  cancelled: "Cancelled",
  exception: "Needs attention",
};

export const SHIPMENT_STATUS_TONES: Record<ShipmentStatus, Tone> = {
  booking: "neutral",
  booked: "brand",
  unknown_booking: "warning",
  failed: "danger",
  in_transit: "info",
  on_hold: "neutral",
  awaiting_approval: "warning",
  delivered: "success",
  partially_delivered: "purple",
  cancelled: "danger",
  exception: "attention",
};

export const PROVIDER_NAMES: Record<Shipment["provider"], string> = { steadfast: "Steadfast", pathao: "Pathao" };

/** The courier's display name; a neutral phrase for an unknown provider */
export const providerName = (provider?: string | null): string =>
  has(PROVIDER_NAMES, provider) ? PROVIDER_NAMES[provider as Shipment["provider"]] : "the courier";

/** The unknown_booking text with the provider injected (SHIPMENT_STATUS_LABELS keeps the Steadfast default) */
export const unknownBookingLabel = (provider?: string | null): string => `Checking with ${providerName(provider)}`;

export const SHIPMENT_BUCKET_LABELS: Record<ShipmentBucket, string> = {
  booked: "Booked",
  in_transit: "In transit",
  awaiting_approval: "Awaiting confirmation",
  final: "Completed",
  returning: "Returning",
  returned: "Returned",
  exception: "Needs attention",
};

export const SHIPMENT_BUCKET_TONES: Record<ShipmentBucket, Tone> = {
  booked: "brand",
  in_transit: "info",
  awaiting_approval: "warning",
  final: "success",
  returning: "purple",
  returned: "neutral",
  exception: "attention",
};

export const PROVIDER_STATUS_LABELS: Record<SteadfastStatus, string> = {
  in_review: "In review",
  pending: "With Steadfast",
  hold: "On hold",
  delivered_approval_pending: "Delivered (awaiting confirmation)",
  partial_delivered_approval_pending: "Partly delivered (awaiting confirmation)",
  cancelled_approval_pending: "Cancelled (awaiting confirmation)",
  unknown_approval_pending: "Unknown outcome (awaiting confirmation)",
  delivered: "Delivered",
  partial_delivered: "Partly delivered",
  cancelled: "Cancelled",
  exceptional: "Lost, damaged or exceptional",
  unknown: "Unknown: ask Steadfast support",
};

// Stock-in is a manual confirmation (Q4)
export const RETURN_PROGRESS_LABELS: Record<SteadfastReturnStatus, string> = {
  cancelled_return_proccessing: "Return processing",
  cancelled_return_rider_assigned: "Return rider assigned",
  cancelled_return_received: "Returned to you: confirm stock-in",
  partial_delivered_return_proccessing: "Partial return processing",
  partial_delivered_return_rider_assigned: "Partial return rider assigned",
  partial_delivered_return_received: "Partial return received: confirm stock-in",
};

/** Where staff finish a cancel or answer a Steadfast cancel request (the backend sends the same pair after a cancel request) */
export const STEADFAST_PORTAL_URL = "https://steadfast.com.bd/login";
export const STEADFAST_PORTAL_PHONE = "09678045045";

export type ReturnStage = "requested" | "coming-back" | "to-receive" | "received";
export const RETURN_STAGE_LABELS: Record<ReturnStage, string> = {
  requested: "Requested",
  "coming-back": "Coming back",
  "to-receive": "To receive",
  received: "Received",
};

/** Where a parcel is on its way back, from what the shipment carries (the Returns list sends its own `stage`) */
export const returnStageOf = (s: Pick<Shipment, "flags" | "returnReceivedAt">): ReturnStage | null => {
  if (s.returnReceivedAt) return "received";
  const { returnProgress, returnStatus } = s.flags;
  if (returnProgress) return returnProgress.endsWith("_return_received") ? "to-receive" : "coming-back";
  if (returnStatus === "completed") return "to-receive";
  if (returnStatus === "approved" || returnStatus === "processing") return "coming-back";
  if (returnStatus === "pending") return "requested";
  return null;
};

export const COURIER_ERROR_TEXT: Record<CourierErrorCode, string> = {
  SHIPMENT_EXISTS: "This order already has an active shipment.",
  SHIPMENT_NOT_ELIGIBLE: "This order can't be booked yet.",
  COURIER_VALIDATION_FAILED: "Steadfast can't accept these details. Fix the highlighted fields.",
  COURIER_AUTH_FAILED: "Steadfast rejected the API key or secret key. Check both in Courier Settings.",
  COURIER_ACCOUNT_RESTRICTED: "Your Steadfast account is inactive or its KYC needs to be submitted. Finish it in the Steadfast portal.",
  COURIER_RATE_LIMITED: "Steadfast has paused this key after too many attempts. Try again in 60 minutes.",
  COURIER_SUSPENDED: "Steadfast has temporarily suspended bookings. We'll retry when it's back.",
  COURIER_UNAVAILABLE: "Steadfast didn't answer. We'll check and retry automatically.",
  COURIER_DISABLED: "Courier booking is switched off right now.",
  COURIER_NOT_CONFIGURED: "Connect your Steadfast account in Courier Settings first.",
  RECALL_NOT_ALLOWED: "Steadfast won't accept a return request for this parcel.",
  ACTION_NOT_SUPPORTED: "Steadfast doesn't support this action.",
  REFRESH_TOO_SOON: "Refreshed a moment ago. Try again in a minute.",
  // Our own per-key limiter, not a Steadfast answer
  RATE_LIMITED_LOCAL: "Too many Steadfast requests at once. Try again in a few seconds.",
};

const has = (obj: object, key?: string | null): key is string =>
  typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key);

type Meta = { label: string; tone: Tone; pill: string; dot: string };
const build = (label: string, tone: Tone): Meta => ({ label, tone, ...TONE_CLASSES[tone] });

export const shipmentStatusMeta = (status?: string | null): Meta => {
  const s: ShipmentStatus = has(SHIPMENT_STATUS_LABELS, status) ? (status as ShipmentStatus) : "exception";
  return build(SHIPMENT_STATUS_LABELS[s], SHIPMENT_STATUS_TONES[s]);
};

// Steadfast's own status words, as an order migrated from the old courier screen (or the legacy
// webhook) still stores them in order.courier.status; mirrors the backend status table
const STEADFAST_TO_STATUS: Record<SteadfastStatus | SteadfastReturnStatus, ShipmentStatus> = {
  in_review: "booked",
  pending: "in_transit",
  hold: "on_hold",
  delivered_approval_pending: "awaiting_approval",
  partial_delivered_approval_pending: "awaiting_approval",
  cancelled_approval_pending: "awaiting_approval",
  unknown_approval_pending: "exception",
  delivered: "delivered",
  partial_delivered: "partially_delivered",
  cancelled: "cancelled",
  exceptional: "exception",
  unknown: "exception",
  partial_delivered_return_proccessing: "partially_delivered",
  partial_delivered_return_rider_assigned: "partially_delivered",
  partial_delivered_return_received: "partially_delivered",
  cancelled_return_proccessing: "cancelled",
  cancelled_return_rider_assigned: "cancelled",
  cancelled_return_received: "cancelled",
};

/** Our status for an order's courier.status: ours as is, Steadfast's own word mapped, anything else an exception */
export const courierStatusOf = (status?: string | null): ShipmentStatus => {
  const word = typeof status === "string" ? status.trim().toLowerCase() : null;
  if (has(SHIPMENT_STATUS_LABELS, word)) return word as ShipmentStatus;
  return has(STEADFAST_TO_STATUS, word) ? STEADFAST_TO_STATUS[word as SteadfastStatus] : "exception";
};

export const bucketMeta = (bucket?: string | null): Meta => {
  const b: ShipmentBucket = has(SHIPMENT_BUCKET_LABELS, bucket) ? (bucket as ShipmentBucket) : "exception";
  return build(SHIPMENT_BUCKET_LABELS[b], SHIPMENT_BUCKET_TONES[b]);
};

export const providerStatusLabel = (s?: string | null): string =>
  has(PROVIDER_STATUS_LABELS, s) ? PROVIDER_STATUS_LABELS[s as SteadfastStatus] : "Needs attention";

export const returnProgressLabel = (s?: string | null): string | null =>
  has(RETURN_PROGRESS_LABELS, s) ? RETURN_PROGRESS_LABELS[s as SteadfastReturnStatus] : null;

/** provider: the courier the error came from. Our texts are Steadfast's; for another courier its own
 *  name is put in, and an account stop (auth, restricted, not configured) uses the server's message, which
 *  the provider wrote (the steps differ per courier) */
const SERVER_WORDED = new Set(["COURIER_AUTH_FAILED", "COURIER_ACCOUNT_RESTRICTED", "COURIER_NOT_CONFIGURED", "COURIER_SUSPENDED"]);
export const courierErrorText = (code?: string | null, fallback?: string, provider?: string | null): string => {
  if (!has(COURIER_ERROR_TEXT, code)) return fallback ?? "Something went wrong with the courier. Try again.";
  const text = COURIER_ERROR_TEXT[code as CourierErrorCode];
  if (!provider || provider === "steadfast") return text;
  if (SERVER_WORDED.has(code) && fallback) return fallback;
  return text.replace(/Steadfast/g, providerName(provider));
};

// Order statuses a shipment can be booked from (mirrors the backend's BOOKABLE_ORDER_STATUSES)
export const BOOKABLE_STATUSES = ["Confirmed", "Packaging", "CourierPending"] as const;

/** What a check or "Check again" answered, in one short line */
export const checkText = (r: CheckResult): string => {
  if (r.httpStatus === 202) return "Already being checked";
  if (r.result === "adopted" || r.result === "retried_booked") return "Booked";
  if (r.result === "failed") return "Booking failed";
  const status = r.shipment?.status;
  if (!status || status === "booking" || status === "unknown_booking") return "Still checking with Steadfast";
  return shipmentStatusMeta(status).label;
};

/** One refresh or check per shipment per minute, the server's own gap */
export const REFRESH_GAP_MS = 60000;

/** When a 429 says the shipment can be asked again (a minute from now when it names no time) */
export const retryAtOf = (e: CourierError): number => {
  const at = typeof e.data?.retryAt === "string" ? Date.parse(e.data.retryAt) : NaN;
  return Number.isNaN(at) ? Date.now() + REFRESH_GAP_MS : at;
};

/** A courier error as one sentence: the server's own reasons for a refused action, else our text for its code */
export const problemText = (e: CourierError): string => {
  if (e.code === "SHIPMENT_NOT_ELIGIBLE" && Array.isArray(e.data?.reasons)) {
    const messages = (e.data.reasons as unknown[])
      .map((r) => (r && typeof (r as { message?: unknown }).message === "string" ? (r as { message: string }).message : null))
      .filter((m): m is string => Boolean(m));
    if (messages.length) return messages.join(" ");
  }
  return courierErrorText(e.code, e.message);
};
