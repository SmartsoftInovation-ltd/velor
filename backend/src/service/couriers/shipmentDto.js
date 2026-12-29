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

// The one stock-in rule (H16): a parcel that came back (cancelled or part-delivered, or a completed
// recall) and has not been received yet. A parcel already finished when it was migrated is never
// receivable: the old return screen handled it, so stock must not come back twice (final I3).
const isReceivable = (s) =>
  !s.returnReceivedAt &&
  !s.importedFinal &&
  (["cancelled", "partially_delivered"].includes(s.status) || s.returnRequest?.status === "completed");

// H14's cancel request is a Steadfast record only (courierReturn.service refuses other couriers):
// offered for no other courier (review L5)
const CANCEL_REQUEST_PROVIDERS = ["steadfast"];

// Server-side action rules; the dashboard only shows what these allow.
const actionsOf = (s, provider, can) => {
  const caps = provider.capabilities();
  return {
    // A webhook courier's refresh arrives in Sprint 4
    canRefresh: isRefreshable(s) && caps.statusSource === "poll" && Boolean(can("courier-delivery", "edit")),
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
    bucket: PRE_BOOKING.includes(s.status) ? null : provider.mapStatus(s.providerStatus).bucket,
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
    flags: {
      cancelRequested: Boolean(s.cancelRequest),
      providerCancelRequest: providerCancelRequestOf(s.providerCancelRequest),
      returnStatus: s.returnRequest?.status ?? null,
      returnProgress: s.returnProgress?.providerStatus ?? null,
      stale: Boolean(s.sync?.stale),
    },
    serviceAlert: s.serviceAlert ? { code: s.serviceAlert.code ?? null, message: s.serviceAlert.message ?? null } : null,
    error: s.error ? { code: publicErrorCode(s.error.code ?? null), message: s.error.message ?? null, fields: s.error.fields ?? null } : null,
    actions: actionsOf(s, provider, can),
    returnReceivedAt: iso(s.returnReceivedAt),
    ...(orderDeleted === undefined ? {} : { orderDeleted: Boolean(orderDeleted) }),
    lastSyncedAt: iso(s.sync?.lastPolledAt ?? s.bookedAt),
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

module.exports = { toShipmentDto, toEventDto, isRefreshable, isRecallable, isReceivable, RECALLABLE };
