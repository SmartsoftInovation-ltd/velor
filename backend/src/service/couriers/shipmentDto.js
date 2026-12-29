// Pure: Shipment / ShipmentEvent document -> the client shape (internal-api-contracts
// section 2, dashboard `Shipment` type). Built field by field, so internals such as
// codOverride, error.httpStatus and sync never reach the client.
const { getProvider } = require("./providers");
const { publicErrorCode } = require("./courierErrors");

// No consignment yet, so the provider has no status to bucket
const PRE_BOOKING = ["booking", "unknown_booking", "failed"];
// A booking still waiting on its result (the same list as shipment.service SETTLEABLE)
const SETTLEABLE = ["booking", "unknown_booking"];
const RECALLABLE = ["booked", "in_transit", "on_hold"];

const iso = (d) => (d ? new Date(d).toISOString() : null);
const str = (v) => (v === null || v === undefined ? null : String(v));

const providerCancelRequestOf = (r) =>
  r
    ? { reason: r.reason ?? null, note: r.note ?? null, verifyStatus: r.verifyStatus ?? null, requestedAt: iso(r.requestedAt) }
    : null;

// Only a booked, active parcel with a consignment id has anything to refresh. The one rule
// behind actions.canRefresh and the H12 refresh itself.
const isRefreshable = (s) => Boolean(s.active && s.consignmentId && !PRE_BOOKING.includes(s.status));

// The one recall rule (H15): an undelivered parcel with no request and no return under way. The
// permission and the provider capability are checked by the caller; the service adds `active`.
const isRecallable = (s) => RECALLABLE.includes(s.status) && !s.returnRequest && !s.returnProgress;

const providerFor = (s) => {
  try {
    return getProvider(s.provider || "steadfast");
  } catch {
    return null;
  }
};
// A webhook courier (Pathao) reports returns as events and flags; a polled one by its status
const isWebhookCourier = (provider) => Boolean(provider) && provider.capabilities().statusSource === "webhook";

// The courier's own return stage names folded into one set the dashboard shows:
// "processing" (return opened), "in_transit" (on its way back), "received" (back at the merchant)
const NEUTRAL_STAGE = Object.freeze({
  processing: "processing", created: "processing", rider_assigned: "in_transit", in_transit: "in_transit", received: "received",
});
// The courier's raw stage: stored on the shipment (Pathao), else read from the return status text (Steadfast)
const rawReturnStageOf = (s, provider = providerFor(s)) => {
  if (s.returnProgress?.stage) return s.returnProgress.stage;
  if (!provider || !s.returnProgress?.providerStatus) return null;
  const mapped = provider.mapStatus(s.returnProgress.providerStatus);
  return mapped.returnProgress?.stage ?? mapped.returnStage ?? null;
};
const returnStageOf = (s, provider = providerFor(s)) => NEUTRAL_STAGE[rawReturnStageOf(s, provider)] ?? null;

// A webhook courier's parcel whose goods come back: a return, a paid return, a partial delivery or
// an exchange (flag awaitsReturn, set by the worker, or read from the stored event), or one with a
// return stage. A plain cancel (Pathao's pickup-cancelled) has nothing to bring back.
const webhookReturnExpected = (s, provider) => {
  if (s.flags?.awaitsReturn || s.returnProgress?.stage) return true;
  const mapped = provider.mapStatus(s.providerStatus);
  return Boolean(mapped.flags?.awaitsReturn || mapped.returnStage);
};

// The one stock-in rule (H16): a parcel that came back (cancelled or part-delivered, or a completed
// recall; for a webhook courier, one whose goods come back) and has not been received yet. A parcel
// already finished when it was migrated is never receivable: the old return screen handled it, so
// stock must not come back twice (final I3).
const isReceivable = (s) => {
  if (s.returnReceivedAt || s.importedFinal) return false;
  if (s.returnRequest?.status === "completed") return true;
  const provider = providerFor(s);
  if (isWebhookCourier(provider)) return webhookReturnExpected(s, provider);
  return ["cancelled", "partially_delivered"].includes(s.status);
};

// The bucket a status implies, when the stored courier status text does not say (unknown text,
// or an event such as a payment invoice that names no bucket)
const STATUS_BUCKET = Object.freeze({
  booked: "booked", in_transit: "in_transit", on_hold: "in_transit", awaiting_approval: "awaiting_approval",
  delivered: "final", partially_delivered: "final", cancelled: "final", exception: "exception",
});
const bucketOf = (s, provider) => {
  if (PRE_BOOKING.includes(s.status)) return null;
  const stage = returnStageOf(s, provider);
  if (stage === "received") return "returned";
  const mapped = provider.mapStatus(s.providerStatus);
  if (mapped.recognised !== false && mapped.bucket) return mapped.bucket;
  if (stage) return "returning";
  return STATUS_BUCKET[s.status] ?? "exception";
};

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// The charge quoted before booking beside the one the courier reports (PFR-MN1)
const feesOf = (s) => {
  const quoted = num(s.quote?.finalPrice);
  const actual = num(s.deliveryCharge);
  return {
    quoted,
    quotedAt: iso(s.quote?.at),
    codPercentage: num(s.quote?.codPercentage),
    actual,
    difference: quoted !== null && actual !== null ? Math.round((actual - quoted) * 100) / 100 : null,
  };
};

// The courier's payment for this parcel: a Steadfast payout, or a Pathao payment invoice
const payoutOf = (s) => {
  const reference = s.payout?.paymentId ?? s.payment?.invoiceId ?? null;
  const paidAt = s.payout?.paidAt ?? s.payment?.paidAt ?? null;
  return reference || paidAt ? { reference: str(reference), paidAt: iso(paidAt) } : null;
};

const returnProgressOf = (s, provider) => {
  const r = s.returnProgress;
  if (!r) return null;
  return {
    stage: returnStageOf(s, provider),
    providerStage: rawReturnStageOf(s, provider),
    providerStatus: r.providerStatus ?? null,
    returnConsignmentId: r.returnConsignmentId ?? null,
    returnType: r.returnType ?? null,
    reason: r.reason ?? null,
    at: iso(r.at),
  };
};

const latest = (...dates) => dates.filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] ?? null;

// H14's cancel request is a Steadfast record only (courierReturn.service refuses other couriers):
// offered for no other courier (review L5)
const CANCEL_REQUEST_PROVIDERS = ["steadfast"];

// Server-side action rules; the dashboard only shows what these allow.
const actionsOf = (s, provider, can) => {
  const caps = provider.capabilities();
  return {
    // Every courier reads its status on demand (Pathao: order info), once a minute per parcel
    canRefresh: isRefreshable(s) && Boolean(can("courier-delivery", "edit")),
    canRetry: s.status === "failed" && Boolean(can("courier-delivery", "add")),
    canCancelRequest: CANCEL_REQUEST_PROVIDERS.includes(provider.name) && s.status === "booked" && !s.cancelRequest
      && Boolean(can("courier-delivery", "edit")),
    canRecall: Boolean(caps.returnRequest === "recall" && isRecallable(s) && can("courier-return", "add")),
    canReceive: isReceivable(s) && Boolean(can("courier-return", "edit")),
    // "Check again" asks the courier by invoice; without that lookup staff resolve it (Task 11)
    canCheck: SETTLEABLE.includes(s.status) && Boolean(caps.invoiceLookup) && Boolean(can("courier-delivery", "edit")),
    canResolve: s.status === "unknown_booking" && !caps.invoiceLookup && Boolean(can("courier-delivery", "add")),
  };
};

// orderDeleted is emitted only when the caller checked it (H9), so a list never claims `false` unchecked
const toShipmentDto = (shipment, { provider = getProvider(shipment.provider), can = () => false, orderDeleted } = {}) => {
  const s = shipment;
  return {
    id: String(s._id),
    orderId: str(s.order?._id ?? s.order),
    invoice: s.invoice,
    provider: s.provider,
    status: s.status,
    bucket: bucketOf(s, provider),
    providerStatus: s.providerStatus ?? null,
    consignmentId: s.consignmentId ?? null,
    trackingCode: s.trackingCode ?? null,
    trackingUrl: s.trackingLink ?? null,
    // The courier booked it but saving failed (review H2): staff confirm it with "I found it"
    pendingConsignmentId: s.pendingBooking?.consignmentId ?? null,
    recipient: { name: s.recipient?.name ?? null, phone: s.recipient?.phone ?? null, address: s.recipient?.address ?? null },
    codAmount: s.codAmount,
    codCollected: s.codCollected ?? null,
    deliveryCharge: s.deliveryCharge ?? null,
    deliveryType: s.deliveryType ?? "home",
    fees: feesOf(s),
    payout: payoutOf(s),
    flags: {
      cancelRequested: Boolean(s.cancelRequest),
      providerCancelRequest: providerCancelRequestOf(s.providerCancelRequest),
      returnStatus: s.returnRequest?.status ?? null,
      returnProgress: s.returnProgress?.providerStatus ?? s.returnProgress?.stage ?? null,
      stale: Boolean(s.sync?.stale),
      deliveryFailed: Boolean(s.flags?.deliveryFailed),
      exchange: Boolean(s.flags?.exchange),
      // Goods are on their way back and not yet at the merchant (any courier)
      awaitsReturn: isReceivable(s) && returnStageOf(s, provider) !== "received",
    },
    returnProgress: returnProgressOf(s, provider),
    serviceAlert: s.serviceAlert ? { code: s.serviceAlert.code ?? null, message: s.serviceAlert.message ?? null } : null,
    error: s.error ? { code: publicErrorCode(s.error.code ?? null), message: s.error.message ?? null, fields: s.error.fields ?? null } : null,
    actions: actionsOf(s, provider, can),
    returnReceivedAt: iso(s.returnReceivedAt),
    ...(orderDeleted === undefined ? {} : { orderDeleted: Boolean(orderDeleted) }),
    lastSyncedAt: iso(latest(s.sync?.lastPolledAt, s.sync?.lastWebhookAt) ?? s.bookedAt),
    lastWebhookAt: iso(s.sync?.lastWebhookAt),
    createdAt: iso(s.createdAt),
    createdBy: s.createdBy?.name ? { id: String(s.createdBy._id), name: s.createdBy.name } : null,
  };
};

const toEventDto = (event) => ({
  id: String(event._id),
  type: event.type,
  source: event.source,
  status: event.status ?? null,
  providerStatus: event.providerStatus ?? null,
  text: event.text ?? null,
  occurredAt: iso(event.occurredAt),
  actor: event.actor ? { id: str(event.actor.userId), name: event.actor.name ?? null } : null,
});

module.exports = {
  toShipmentDto, toEventDto, isRefreshable, isRecallable, isReceivable, RECALLABLE, returnStageOf, rawReturnStageOf, NEUTRAL_STAGE,
};
