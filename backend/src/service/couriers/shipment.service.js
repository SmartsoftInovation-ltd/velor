// ShipmentService (backend-design section 3): the preview (H2 core, no Steadfast call),
// booking and finalize. Reconcile and retry build on prepareBooking and sendAndSettle so
// the eligibility, mapping and settle rules live in one place.
const { randomUUID } = require("crypto");
const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const { customError } = require("../../lib/CustomError");
const { inTransaction } = require("../../utils/transaction.util");
const { getCourierContext } = require("../../integrations/config");
const { getProvider } = require("./providers");
const integrationState = require("./courierIntegrationState.service");
const { createCallRecorder } = require("./courierApiLog.service");
const {
  INTERNAL_ERROR_CODES, shipmentExists, notEligible, validationFailed, courierDisabled, withShipment,
} = require("./courierErrors");
const {
  bookableStatuses, eligibilityReasons, buildBookingInput, invoiceFor, snapshotFromPayload,
} = require("./bookingInput");
const { computeCodAmount, toCreateOrderPayload } = require("./providers/steadfast/steadfastMapper");

const PROVIDER = "steadfast";

const loadContext = async () => {
  const ctx = await getCourierContext(PROVIDER);
  return { ctx, provider: getProvider(PROVIDER) };
};

// The active shipment holds the per-order lock; the latest failed one is retried in place.
const findBookingState = async (orderId) => {
  const [activeShipment, failedShipment] = await Promise.all([
    Shipment.findOne({ order: orderId, active: true }).lean(),
    Shipment.findOne({ order: orderId, status: "failed" }).sort({ createdAt: -1 }).lean(),
  ]);
  return { activeShipment, failedShipment };
};

// Each Steadfast-side cancel frees the order for a rebook with a new invoice (FR-SH-10).
const nextAttempt = async (orderId) => 1 + (await Shipment.countDocuments({ order: orderId, status: "cancelled" }));

/**
 * Everything a booking needs, without calling Steadfast.
 * opts.attempt: the attempt to build for (retry passes shipment.attempt so the invoice stays the same);
 * opts.ignoreFailed: a retry of the failed shipment itself is not blocked by it.
 * Returns { order, ctx, provider, state, attempt, reasons, eligible, input, codOriginal, mapped }
 * where input/mapped are null when the order is not eligible.
 */
const prepareBooking = async (orderId, overrides = {}, { attempt, ignoreFailed = false } = {}) => {
  const { ctx, provider } = await loadContext();
  const order = await Order.findById(orderId).lean();
  if (!order) throw new customError("Order not found", 404);

  const state = await findBookingState(order._id);
  const reasons = eligibilityReasons(order, {
    bookable: bookableStatuses(ctx.options.bookableFrom),
    activeShipment: state.activeShipment,
    failedShipment: ignoreFailed ? null : state.failedShipment,
  });
  const eligible = reasons.length === 0;
  const resolvedAttempt = attempt ?? (await nextAttempt(order._id));

  let input = null;
  let codOriginal = null;
  let mapped = null;
  if (eligible) {
    ({ input, codOriginal } = buildBookingInput(order, ctx.options, overrides, { attempt: resolvedAttempt }));
    // The mapper is the only source of the create_order body
    mapped = toCreateOrderPayload(input);
  }
  return { order, ctx, provider, state, attempt: resolvedAttempt, reasons, eligible, input, codOriginal, mapped };
};

const previewBooking = async (orderId, overrides = {}) => {
  const p = await prepareBooking(orderId, overrides);
  if (!p.eligible) {
    const cod = computeCodAmount({
      paymentMethod: p.order.paymentMethod,
      paymentStatus: p.order.paymentStatus,
      finalAmount: p.order.finalAmount,
      paidAmount: 0,
    });
    return {
      eligible: false,
      reasons: p.reasons,
      invoice: invoiceFor(p.order, p.attempt),
      codAmount: cod.ok ? cod.codAmount : null,
      codOriginal: null,
      payload: null,
      fields: {},
      warnings: [],
    };
  }
  return {
    eligible: true,
    reasons: [],
    invoice: p.input.invoice,
    codAmount: p.input.codAmount,
    codOriginal: p.codOriginal,
    payload: p.mapped.ok ? p.mapped.payload : null,
    fields: p.mapped.ok ? {} : p.mapped.fields,
    warnings: p.mapped.warnings,
  };
};

// Only a shipment still waiting on its booking result can be settled; anything later
// (booked, failed, cancelled) means another path already settled it.
const SETTLEABLE = ["booking", "unknown_booking"];

const eventActor = (actor) => (actor ? { userId: actor.id ?? null, name: actor.name ?? null } : null);

const eventsFor = (shipment, docs, { actor = null, source = "dashboard", now = () => new Date() } = {}) =>
  docs.map((doc) => ({
    shipment: shipment._id,
    order: shipment.order,
    source,
    occurredAt: now(),
    actor: eventActor(actor),
    ...doc,
  }));

/**
 * The ctx for every Steadfast call made for one shipment (booking now, reconcile and retry
 * later), so each call feeds the store's health and leaves an API log row (F11).
 */
const providerCtx = (ctx, shipmentId = null) => ({
  tenantId: ctx.tenantId,
  baseUrl: ctx.baseUrl,
  credentials: ctx.credentials,
  shipmentId: shipmentId == null ? null : String(shipmentId),
  onAccountEvent: integrationState.accountEventHandler(PROVIDER),
  onCall: createCallRecorder({ shipmentId }),
});

const MARKS = {
  failed: { status: "failed", type: "error", key: "booking:failed", text: (code) => `Booking failed (${code})` },
  unknown: {
    status: "unknown_booking",
    type: "booking",
    key: "booking:unknown",
    text: (code) => `Booking result unknown (${code}); it will be reconciled`,
  },
};

/**
 * Settles a booking that did not finish as failed or unknown_booking. A no-op (returns the
 * current document) when the shipment is no longer settleable. The event key carries a uuid:
 * one document can fail, be retried and fail again, and each failure is its own event (F2).
 */
const markState = async (kind, shipment, error = {}, { now = () => new Date(), actor = null, source = "dashboard" } = {}) => {
  const mark = MARKS[kind];
  const at = now();
  const code = error.code || "COURIER_UNAVAILABLE";
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipment._id, status: { $in: SETTLEABLE } },
    {
      $set: {
        status: mark.status,
        active: Shipment.isActiveStatus(mark.status),
        error: { code, message: error.message ?? null, fields: error.fields ?? null, httpStatus: error.httpStatus ?? null, at },
      },
    },
    { new: true },
  ).lean();
  if (!updated) return Shipment.findById(shipment._id).lean();
  await ShipmentEvent.create(
    eventsFor(updated, [{ type: mark.type, status: mark.status, text: mark.text(code), dedupeKey: `${mark.key}:${randomUUID()}` }], {
      actor, source, now: () => at,
    }),
  );
  return updated;
};

const markFailed = (shipment, error, opts) => markState("failed", shipment, error, opts);
const markUnknown = (shipment, error, opts) => markState("unknown", shipment, error, opts);

/**
 * Steadfast has the parcel: in one transaction the Shipment becomes booked, its event is
 * written and the Order gets the tracking code. Conditional on a settleable status, so a
 * second finalize (a reconcile racing a booking) returns the document and writes nothing.
 * orderStatus and courier.rawResponse are never written (Rulings, Q3).
 */
const finalizeBooked = async (shipment, result, { actor = null, source = "dashboard", now = () => new Date() } = {}) => {
  const provider = getProvider(PROVIDER);
  return inTransaction(async (session) => {
    const at = now();
    const mapped = provider.mapStatus(result.providerStatus);
    const status = mapped.recognised ? mapped.status : "booked";
    const updated = await Shipment.findOneAndUpdate(
      { _id: shipment._id, status: { $in: SETTLEABLE } },
      {
        $set: {
          status,
          active: Shipment.isActiveStatus(status),
          providerStatus: result.providerStatus ?? "in_review",
          consignmentId: result.consignmentId,
          trackingCode: result.trackingCode ?? null,
          trackingLink: result.trackingLink ?? null,
          serviceAlert: result.serviceAlert ? { ...result.serviceAlert, at } : null,
          error: null,
          bookedAt: at,
          "sync.nextPollAt": new Date(at.getTime() + 60000),
        },
      },
      { new: true, session },
    ).lean();
    if (!updated) return Shipment.findById(shipment._id).session(session).lean();

    const events = [{
      type: "booking",
      status,
      providerStatus: updated.providerStatus,
      text: `Booked with Steadfast: consignment ${updated.consignmentId}`,
      dedupeKey: "booking:booked",
    }];
    if (result.serviceAlert) {
      events.push({ type: "service_alert", status, text: result.serviceAlert.message ?? null, dedupeKey: "service_alert:booking" });
    }
    await ShipmentEvent.create(eventsFor(updated, events, { actor, source, now: () => at }), { session, ordered: true });

    await Order.updateOne(
      { _id: updated.order },
      {
        $set: {
          "courier.name": PROVIDER,
          "courier.trackingId": updated.trackingCode,
          "courier.status": status,
          "courier.shipmentId": updated._id,
          "courier.consignmentId": updated.consignmentId,
          "courier.updatedAt": at,
        },
      },
      { session },
    );
    return updated;
  });
};

const unavailableAfterRefusal = () =>
  new customError("Steadfast refused the booking. Try again later.", 502, "COURIER_UNAVAILABLE");

// Health bookkeeping after Steadfast answered must never change the booking outcome: the
// parcel exists, so finalize must still run. Fixed text only, no error object (it may echo data).
const recordSuccessSafely = async () => {
  try {
    await integrationState.recordSuccess(PROVIDER);
  } catch {
    console.warn("[Courier:state] write failed");
  }
};

/**
 * Makes the one create_order call for a locked shipment and settles it. Shared with retry
 * and reconcile. Returns { shipment, outcome: "booked" | "unknown" }; a refusal throws.
 */
const sendAndSettle = async (shipment, input, ctx, { actor = null, source = "dashboard", now = () => new Date() } = {}) => {
  const provider = getProvider(PROVIDER);
  const opts = { actor, source, now };
  let result;
  try {
    result = await provider.book(providerCtx(ctx, shipment._id), input);
  } catch (err) {
    const known = err instanceof customError && typeof err.code === "string" && !INTERNAL_ERROR_CODES.includes(err.code);
    if (known) {
      // Account-level stops (401, 403, 429, suspension, key pause): Steadfast took nothing.
      await markFailed(shipment, { code: err.code, message: err.message, httpStatus: null }, opts);
      throw withShipment(err, shipment._id);
    }
    // A bug after the request may have left: Steadfast may have the parcel, so reconcile decides.
    const s = await markUnknown(shipment, { code: "COURIER_UNAVAILABLE", message: "Booking result unknown" }, opts);
    return { shipment: s, outcome: "unknown" };
  }

  if (result.outcome === "booked") {
    await recordSuccessSafely();
    try {
      const s = await finalizeBooked(shipment, result, opts);
      return { shipment: s, outcome: "booked" };
    } catch {
      // BUG-073: Steadfast has the parcel but our write failed. The transaction rolled back,
      // so the shipment is still settleable and reconcile can adopt it by invoice.
      const s = await markUnknown(shipment, {
        code: "FINALIZE_FAILED",
        message: "Steadfast booked the parcel but saving it failed; it will be reconciled",
      }, opts);
      return { shipment: s, outcome: "unknown" };
    }
  }

  if (result.outcome === "rejected") {
    await markFailed(shipment, result.error, opts);
    if (result.error.code !== "COURIER_VALIDATION_FAILED") throw withShipment(unavailableAfterRefusal(), shipment._id);
    throw validationFailed(result.error.fields || {}, {
      shipmentId: String(shipment._id),
      fieldSource: result.error.fieldSource || "provider",
      message: result.error.message,
    });
  }

  const s = await markUnknown(shipment, result.error, opts);
  return { shipment: s, outcome: "unknown" };
};

const codOverrideRefusal = (overrides, canOverrideCod) => {
  if (overrides.codAmount === undefined || overrides.codAmount === null) return null;
  if (typeof overrides.codReason !== "string" || overrides.codReason.trim() === "") {
    return new customError("A COD change needs a reason", 400);
  }
  if (!canOverrideCod) return new customError("Changing the COD amount needs the courier-delivery edit permission", 403);
  return null;
};

// The lock lost a race (or the invoice is taken): report the shipment that holds it.
const conflictingShipment = async (orderId, invoice) => {
  const s = await Shipment.findOne({ $or: [{ order: orderId, active: true }, { provider: PROVIDER, invoice }] })
    .sort({ createdAt: -1 })
    .lean();
  if (!s) return new customError("This order already has a shipment.", 409, "SHIPMENT_EXISTS");
  return shipmentExists(s._id, s.status);
};

/**
 * Books one order (data-flow section 1). Every pre-flight stop happens before the lock and
 * creates no Shipment; the unique active-shipment index is the lock, taken before Steadfast
 * is called, so one order makes at most one create_order call.
 * canOverrideCod: the caller holds courier-delivery:edit (the controller checks the user).
 */
const bookOne = async (orderId, { overrides = {}, actor = null, canOverrideCod = false, now = () => new Date() } = {}) => {
  const codRefusal = codOverrideRefusal(overrides, canOverrideCod);
  if (codRefusal) throw codRefusal;

  const { ctx } = await loadContext();
  if (process.env.COURIER_STEADFAST_ENABLED === "false" || !ctx.options.bookingEnabled) throw courierDisabled();
  await integrationState.assertCanCall(PROVIDER);

  const p = await prepareBooking(orderId, overrides);
  if (!p.eligible) {
    const codes = p.reasons.map((r) => r.code);
    if (codes.includes("ALREADY_SHIPPED")) throw shipmentExists(p.state.activeShipment._id, p.state.activeShipment.status);
    if (codes.includes("RETRY_EXISTING")) throw shipmentExists(p.state.failedShipment._id, p.state.failedShipment.status);
    throw notEligible(p.reasons);
  }
  if (!p.mapped.ok) throw validationFailed(p.mapped.fields);

  const { input, codOriginal } = p;
  let shipment;
  try {
    shipment = (await Shipment.create({
      order: p.order._id,
      provider: PROVIDER,
      invoice: input.invoice,
      attempt: p.attempt,
      status: "booking",
      active: true,
      ...snapshotFromPayload(p.mapped.payload, input),
      codOverride: codOriginal != null ? { original: codOriginal, reason: overrides.codReason.trim(), by: actor?.id ?? null } : null,
      source: "dashboard",
      createdBy: actor?.id ?? null,
    })).toObject();
  } catch (err) {
    if (err && err.code === 11000) throw await conflictingShipment(p.order._id, input.invoice);
    throw err;
  }

  const events = [{ type: "booking", status: "booking", text: "Booking sent to Steadfast", dedupeKey: "booking:requested:0" }];
  if (shipment.codOverride) {
    events.push({
      type: "cod_override",
      status: "booking",
      text: `COD changed from ${codOriginal} to ${shipment.codAmount}: ${shipment.codOverride.reason}`,
      dedupeKey: "cod_override:0",
    });
  }
  await ShipmentEvent.create(eventsFor(shipment, events, { actor, source: "dashboard", now }));

  return sendAndSettle(shipment, input, ctx, { actor, source: "dashboard", now });
};

module.exports = {
  loadContext, findBookingState, prepareBooking, previewBooking, providerCtx,
  bookOne, sendAndSettle, finalizeBooked, markFailed, markUnknown,
};
