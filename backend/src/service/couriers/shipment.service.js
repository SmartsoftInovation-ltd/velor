// ShipmentService (backend-design section 3): the preview (H2 core, no Steadfast call),
// booking and finalize. Reconcile and retry build on prepareBooking and sendAndSettle so
// the eligibility, mapping and settle rules live in one place.
const { randomUUID } = require("crypto");
const mongoose = require("mongoose");
const { getTenantId } = require("../../tenancy/context");
const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const CourierReturn = require("../../models/courierReturn.model");
const { customError } = require("../../lib/CustomError");
const { inTransaction } = require("../../utils/transaction.util");
const { getCourierContext } = require("../../integrations/config");
const { getProvider } = require("./providers");
const integrationState = require("./courierIntegrationState.service");
const { createCallRecorder } = require("./courierApiLog.service");
const { createPauseStore } = require("./courierPauseStore");
const courierEvents = require("./courierEvents");
const {
  INTERNAL_ERROR_CODES, shipmentExists, notEligible, validationFailed, courierDisabled, withShipment, withData,
} = require("./courierErrors");
const {
  bookableStatuses, eligibilityReasons, buildBookingInput, invoiceFor, inputFromSnapshot, uncertainFailureMatch,
} = require("./bookingInput");
const { computeCodAmount } = require("./providers/steadfast/steadfastMapper");
const { resolveProvider } = require("./courierChoice");
const { suggestDestination } = require("./destinationSuggest");

const { dateRangeMatch } = require("../../utils/dateRange.util");

// The default courier name only: every booking path takes the shipment's or the chosen provider.
const PROVIDER = "steadfast";

const labelOf = (name) => getProvider(name).label;

// How long an uncertain booking of a courier that cannot look an invoice up (Pathao) waits for
// its order.created webhook before staff are asked to resolve it (D6, PFR-SH6).
const AWAIT_WEBHOOK_MS = 30 * 60000;

const awaitsWebhook = (providerName) => !getProvider(providerName).capabilities().invoiceLookup;

// The webhook wait's end, queued once the booking settled as unknown. Required lazily like
// scheduleSafely. scheduleAwaitWebhook never throws; the catch covers the require.
const scheduleAwaitWebhookSafely = async (shipment, opts) => {
  try {
    const { scheduleAwaitWebhook } = require("../../queues/courier.queue");
    await scheduleAwaitWebhook(shipment, opts);
  } catch {
    console.warn(`[Courier:queue] await-webhook enqueue failed shipment=${shipment?._id}`);
  }
};

/**
 * The one follow-up of an uncertain booking (single, retry, resolve and bulk). A courier that can
 * look an invoice up gets its first reconcile; one that cannot (Pathao) could only re-send, which
 * PTH-004 forbids, so it waits for its webhook and then for staff. Never throws.
 */
const followUpUnknown = async (shipment, { now = () => new Date() } = {}) => {
  if (!shipment) return;
  try {
    // A bulk item whose lock step failed names its shipment by id only
    const current = shipment.provider ? shipment : await Shipment.findById(shipment._id).lean();
    if (!current) return;
    // The courier booked it but saving failed: save its kept answer, nothing to follow up (H2)
    if (await finalizePending(current, { now })) return;
    if (!awaitsWebhook(current.provider)) {
      // Through the exports, so a test spying on scheduleSafely sees every reconcile scheduled
      await module.exports.scheduleSafely(shipment);
      return;
    }
    // Still "booking" (never sent, or a crash): the sweeper parks it through reconcile, which
    // opens the window; there is nothing to wait for yet
    if (!current.awaitingWebhookUntil) return;
    const delayMs = Math.max(0, new Date(current.awaitingWebhookUntil).getTime() - now().getTime());
    await scheduleAwaitWebhookSafely(current, { delayMs, now });
  } catch {
    console.warn(`[Courier:queue] follow-up failed shipment=${shipment?._id}`);
  }
};

const STALLED_MESSAGE = "Steadfast has this invoice but sent no consignment id. Check the parcel in the Steadfast portal.";

// Dashboards learn of every settled state change through the courier-events channel.
// Called only after a write committed (never inside a transaction: a rolled-back booking
// must not be announced). publish never throws; the catch is belt and braces so an event
// can never change a booking result.
const notify = async (shipment) => {
  if (!shipment) return;
  try {
    await courierEvents.publish(
      getTenantId() ?? shipment.tenantId,
      courierEvents.EVENTS.SHIPMENT_UPDATED,
      courierEvents.shipmentUpdatedPayload(shipment),
    );
  } catch {
    console.warn("[Courier:events] publish failed");
  }
};

// The first reconcile after an unknown booking (Rulings: bookOne and retry enqueue it, the
// worker every follow-up). Required lazily: the queue module opens its Redis connection on
// load. scheduleReconcile never throws; the catch covers the require.
const scheduleSafely = async (shipment) => {
  try {
    const { scheduleReconcile } = require("../../queues/courier.queue");
    await scheduleReconcile(shipment);
  } catch {
    console.warn(`[Courier:queue] reconcile enqueue failed shipment=${shipment?._id}`);
  }
};

// How long one run may hold a shipment while it talks to Steadfast: a lookup (reads) plus a
// create_order (write) and a margin. Read per call, like the client's own timeouts. A run
// that dies keeps others out only this long. Also the grace a retried booking gets before the
// sweeper may treat it as lost, so the sweeper never re-checks a create_order still in flight.
// "bulk": a chunk's one bulk request runs on the longer bulk timeout, so its lease does too.
const leaseMs = (kind = "single") =>
  2 * (Number(process.env.COURIER_HTTP_READ_TIMEOUT_MS) || 15000)
  + (kind === "bulk"
    ? (Number(process.env.COURIER_HTTP_BULK_TIMEOUT_MS) || 60000)
    : (Number(process.env.COURIER_HTTP_WRITE_TIMEOUT_MS) || 30000))
  + 60000;

// Releases only the lease this run took: a later holder (a retry after this run failed the
// shipment) keeps its own. A failed release is harmless, the lease expires.
const releaseLease = async (shipmentId, lease) => {
  try {
    await Shipment.updateOne(
      { _id: shipmentId, "reconcile.leaseUntil": lease },
      { $set: { "reconcile.leaseUntil": null } },
    );
  } catch {
    console.warn(`[Courier:lease] release failed shipment=${shipmentId}`);
  }
};

const loadContext = async (providerName = PROVIDER) => {
  const ctx = await getCourierContext(providerName);
  return { ctx, provider: getProvider(providerName) };
};

// The active shipment holds the per-order lock (whatever its courier); the latest failed one of
// the chosen courier is retried in place (D8: another courier's failure books a new shipment).
// returnReceived: a courier return of this order already put its units back on the shelf, so
// sending it again would ship goods the stock still counts (final review I4).
// uncertainShipment: another courier's failed booking that may still be a parcel there (M1).
const findBookingState = async (orderId, { provider = null } = {}) => {
  const [activeShipment, failedShipment, uncertainShipment, returnRow] = await Promise.all([
    Shipment.findOne({ order: orderId, active: true }).lean(),
    Shipment.findOne({ order: orderId, status: "failed", ...(provider ? { provider } : {}) }).sort({ createdAt: -1 }).lean(),
    provider
      ? Shipment.findOne({ order: orderId, status: "failed", provider: { $ne: provider }, ...uncertainFailureMatch() }).lean()
      : null,
    CourierReturn.exists({ orderId }),
  ]);
  return { activeShipment, failedShipment, uncertainShipment, returnReceived: Boolean(returnRow) };
};

// Orders (of the given ids) with a received courier return; one query for a list or a batch
const ordersWithReturns = async (orderIds) =>
  new Set((await CourierReturn.distinct("orderId", { orderId: { $in: orderIds } })).map(String));

// Each Steadfast-side cancel frees the order for a rebook with a new invoice (FR-SH-10).
const nextAttempt = async (orderId) => 1 + (await Shipment.countDocuments({ order: orderId, status: "cancelled" }));

// The destination a booking sends when staff gave none: the suggestion (history, city match), for
// a courier with locations only. Best effort: a failed suggestion books without one.
const withSuggestedDestination = async (overrides, { order, provider, ctx }) => {
  if (overrides.destination !== undefined || !provider.capabilities().locations) return overrides;
  let suggested = null;
  try {
    suggested = await suggestDestination({ order, provider, ctx });
  } catch {
    console.warn("[Courier:destination] suggestion failed");
  }
  return suggested ? { ...overrides, destination: suggested } : overrides;
};

/**
 * Everything a booking needs, without calling the courier.
 * opts.attempt: the attempt to build for (retry passes shipment.attempt so the invoice stays the same);
 * opts.ignoreFailed: a retry of the failed shipment itself is not blocked by it;
 * opts.provider: the courier to build for (default Steadfast).
 * Returns { order, ctx, provider, state, attempt, reasons, eligible, input, codOriginal, mapped }
 * where provider is the instance and input/mapped are null when the order is not eligible.
 */
// opts.suggest: false leaves a missing destination empty (a bulk item: Pathao matches the address)
const prepareBooking = async (orderId, overrides = {}, {
  attempt, ignoreFailed = false, provider: providerName = PROVIDER, suggest = true,
} = {}) => {
  const { ctx, provider } = await loadContext(providerName);
  const order = await Order.findById(orderId).lean();
  if (!order) throw new customError("Order not found", 404);

  const state = await findBookingState(order._id, { provider: provider.name });
  const reasons = eligibilityReasons(order, {
    bookable: bookableStatuses(ctx.options.bookableFrom),
    activeShipment: state.activeShipment,
    failedShipment: ignoreFailed ? null : state.failedShipment,
    uncertainShipment: state.uncertainShipment,
    returnReceived: state.returnReceived,
    provider: provider.name,
  });
  const eligible = reasons.length === 0;
  const resolvedAttempt = attempt ?? (await nextAttempt(order._id));

  let input = null;
  let codOriginal = null;
  let mapped = null;
  if (eligible) {
    // Review M2: with no destination from staff the suggestion the preview shows is the one sent,
    // so the preview payload is the booked payload. An explicit null means none (Pathao matches
    // the address).
    const effective = suggest ? await withSuggestedDestination(overrides, { order, provider, ctx }) : overrides;
    ({ input, codOriginal } = buildBookingInput(order, ctx.options, effective, {
      attempt: resolvedAttempt, capabilities: provider.capabilities(),
    }));
    // The provider's mapper is the only source of the create_order body
    mapped = provider.toPayload(input, ctx);
  }
  return { order, ctx, provider, state, attempt: resolvedAttempt, reasons, eligible, input, codOriginal, mapped };
};

// The booking block of a preview for a courier with pickup stores (Pathao): what will be sent
// unless staff change it. The destination is staff's, else the suggestion (history, city match).
const bookingDefaults = (p) => {
  // prepareBooking already put staff's destination, else the suggestion, on the input (M2)
  const destination = p.input.destination ?? null;
  const storeId = p.input.storeId ?? p.ctx.storeId ?? null;
  return {
    storeId: storeId == null || storeId === "" ? null : String(storeId),
    weightKg: p.input.weightKg ?? null,
    itemType: p.input.itemType ?? null,
    deliverySpeed: p.input.deliverySpeed ?? null,
    itemQuantity: p.input.itemQuantity ?? null,
    destination: destination ?? null,
  };
};

/**
 * H2. With opts.shipmentId (a failed shipment of this order) it previews the retry of that
 * shipment instead: the same prepareBooking call and stored invoice retry() uses, so the
 * dashboard confirms exactly what a retry would send. opts.provider: the courier to preview
 * (D2; a retry previews its own shipment's courier).
 */
const previewBooking = async (orderId, overrides = {}, { shipmentId = null, provider: requested = null } = {}) => {
  let retryOf = null;
  if (shipmentId) {
    retryOf = await Shipment.findById(shipmentId).lean();
    if (!retryOf || String(retryOf.order) !== String(orderId)) throw new customError("Shipment not found", 404);
    if (retryOf.status !== "failed") throw notEligible(NOT_FAILED);
  }
  const name = retryOf ? retryOf.provider : await resolveProvider(requested);
  const p = await prepareBooking(
    orderId,
    overrides,
    retryOf ? { attempt: retryOf.attempt, ignoreFailed: true, provider: name } : { provider: name },
  );
  const capabilities = p.provider.capabilities();
  const courier = { provider: p.provider.name, label: p.provider.label, capabilities };
  // Same rule as retry(): the stored invoice wins over an edited order invoice
  if (retryOf && p.eligible && p.input.invoice !== retryOf.invoice) {
    p.input = { ...p.input, invoice: retryOf.invoice };
    p.mapped = p.provider.toPayload(p.input, p.ctx);
  }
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
      invoice: retryOf ? retryOf.invoice : invoiceFor(p.order, p.attempt),
      codAmount: cod.ok ? cod.codAmount : null,
      codOriginal: null,
      payload: null,
      fields: {},
      warnings: [],
      // The failed booking to retry, from the same lookup the ready list uses
      retryShipmentId: p.reasons.some((r) => r.code === "RETRY_EXISTING") ? String(p.state.failedShipment._id) : null,
      ...courier,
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
    ...courier,
    ...(capabilities.stores ? { booking: bookingDefaults(p) } : {}),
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
 * The ctx for every courier call made for one shipment (booking now, reconcile and retry
 * later), so each call feeds the store's health and leaves an API log row (F11). A bulk
 * chunk's one request belongs to no single shipment: its log row carries the batch instead.
 */
// background: a call nobody is waiting on (a bulk item), which gives way to staff at the rate limiter.
const providerCtx = (ctx, shipmentId = null, { batchId = null, background = false } = {}) => ({
  tenantId: ctx.tenantId,
  baseUrl: ctx.baseUrl,
  credentials: ctx.credentials,
  // Pathao needs both; Steadfast ignores them
  environment: ctx.environment,
  storeId: ctx.storeId,
  shipmentId: shipmentId == null ? null : String(shipmentId),
  onAccountEvent: integrationState.accountEventHandler(ctx.provider ?? PROVIDER),
  onCall: createCallRecorder({ shipmentId, batchId }),
  ...(background ? { background: true } : {}),
});

const MARKS = {
  failed: { status: "failed", type: "error", key: "booking:failed", text: (code) => `Booking failed (${code})` },
  unknown: {
    status: "unknown_booking",
    type: "booking",
    key: "booking:unknown",
    // The staff reading the timeline need what is happening, not an internal code. A courier with
    // no invoice lookup (Pathao) is never checked: it is waited for (review L6)
    text: (code, label, awaiting) => (awaiting
      ? `${label} did not answer while booking; waiting for ${label} to confirm it`
      : `${label} did not answer while booking; checking whether the parcel exists`),
  },
};

/**
 * Settles a booking that did not finish as failed or unknown_booking. A no-op (returns the
 * current document) when the shipment is no longer settleable. The event key carries a uuid:
 * one document can fail, be retried and fail again, and each failure is its own event (F2).
 */
const markState = async (kind, shipment, error = {}, {
  now = () => new Date(), actor = null, source = "dashboard", guard = null, extra = null,
} = {}) => {
  const mark = MARKS[kind];
  const at = now();
  const code = error.code || "COURIER_UNAVAILABLE";
  // An unknown booking of a courier without an invoice lookup waits for its webhook (Task 9);
  // the window is set in the same conditional update as the status
  const awaiting = kind === "unknown" && awaitsWebhook(shipment.provider);
  const updated = await Shipment.findOneAndUpdate(
    // guard: a caller's extra condition (parking a crashed booking needs its lease free)
    { _id: shipment._id, status: { $in: SETTLEABLE }, ...(guard ?? {}) },
    {
      $set: {
        status: mark.status,
        active: Shipment.isActiveStatus(mark.status),
        error: { code, message: error.message ?? null, fields: error.fields ?? null, httpStatus: error.httpStatus ?? null, at },
        ...(awaiting ? { awaitingWebhookUntil: new Date(at.getTime() + AWAIT_WEBHOOK_MS) } : {}),
        ...(extra ?? {}),
      },
    },
    { new: true },
  ).lean();
  if (!updated) return Shipment.findById(shipment._id).lean();
  await ShipmentEvent.create(
    eventsFor(updated, [{
      type: mark.type,
      status: mark.status,
      text: mark.text(code, labelOf(updated.provider), awaiting),
      dedupeKey: `${mark.key}:${randomUUID()}`,
    }], {
      actor, source, now: () => at,
    }),
  );
  await notify(updated);
  return updated;
};

const markFailed = (shipment, error, opts) => markState("failed", shipment, error, opts);
const markUnknown = (shipment, error, opts) => markState("unknown", shipment, error, opts);

/**
 * Steadfast has the parcel: in one transaction the Shipment becomes booked, its event is
 * written and the Order gets the tracking code. Conditional on a settleable status, so a
 * second finalize (a reconcile racing a booking) returns the document and writes nothing.
 * orderStatus and the raw provider response are never written (Rulings, Q3).
 */
// guard: a caller's extra condition, which may narrow the status (staff's "found it" holds a lease)
const finalizeBooked = async (shipment, result, {
  actor = null, source = "dashboard", now = () => new Date(), guard = null,
} = {}) => {
  const provider = getProvider(shipment.provider);
  // A polled courier gets its first status poll in 30 minutes. A webhook courier's webhook is the
  // truth; its safety-net poll is first due once the webhook has been quiet for a while
  // (provider.nextPollDelay), and the poll only reads statuses, never books.
  const polled = provider.capabilities().statusSource === "poll";
  const firstPollAt = (at) => {
    if (polled) return new Date(at.getTime() + 30 * 60000);
    const delay = provider.nextPollDelay({ ...shipment, createdAt: shipment.createdAt ?? at }, null);
    return typeof delay === "number" && Number.isFinite(delay) ? new Date(at.getTime() + Math.max(delay, 60000)) : null;
  };
  const { doc, changed } = await inTransaction(async (session) => {
    const at = now();
    const mapped = provider.mapStatus(result.providerStatus);
    // A recognised answer with no status of its own (a Pathao return event) books as "booked"
    const status = mapped.recognised && mapped.status ? mapped.status : "booked";
    const updated = await Shipment.findOneAndUpdate(
      { _id: shipment._id, status: { $in: SETTLEABLE }, ...(guard ?? {}) },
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
          // A booking found (by its webhook, a reconcile or staff) waits for nothing any more
          awaitingWebhookUntil: null,
          pendingBooking: null,
          "sync.nextPollAt": firstPollAt(at),
          ...(result.deliveryFee != null ? { deliveryCharge: result.deliveryFee } : {}),
        },
      },
      { new: true, session },
    ).lean();
    if (!updated) return { doc: await Shipment.findById(shipment._id).session(session).lean(), changed: false };

    const events = [{
      type: "booking",
      status,
      providerStatus: updated.providerStatus,
      text: `Booked with ${provider.label}: consignment ${updated.consignmentId}`,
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
          "courier.name": shipment.provider,
          "courier.trackingId": updated.trackingCode,
          "courier.status": status,
          "courier.shipmentId": updated._id,
          "courier.consignmentId": updated.consignmentId,
          "courier.updatedAt": at,
        },
      },
      { session },
    );
    return { doc: updated, changed: true };
  });
  // Announced only once the transaction committed, and only by the run that wrote it
  if (changed) await notify(doc);
  return doc;
};

const unavailableAfterRefusal = (label) =>
  new customError(`${label} refused the booking. Try again later.`, 502, "COURIER_UNAVAILABLE");

// Health bookkeeping after Steadfast answered must never change the caller's outcome: a booked
// parcel must still be finalized, a poll still applied. Every successful Steadfast answer (booking,
// status, tracking, payouts, balance, nightly lists) records one, so NO_SUCCESS_2H only fires when
// Steadfast really stops answering (final review I1). Fixed text only, no error object.
const recordProviderSuccess = async (name = PROVIDER) => {
  try {
    await integrationState.recordSuccess(name);
  } catch {
    console.warn("[Courier:state] write failed");
  }
};

// The part of a booked answer that is kept when saving it failed (review H2)
const pendingOf = (result, at) => ({
  consignmentId: String(result.consignmentId),
  trackingCode: result.trackingCode ?? null,
  trackingLink: result.trackingLink ?? null,
  providerStatus: result.providerStatus ?? null,
  deliveryFee: result.deliveryFee ?? null,
  at,
});

/**
 * Saves a booking the courier accepted but we failed to save (FINALIZE_FAILED, review H2) from
 * its kept answer: never a courier call. Returns the booked shipment, or null when there is no
 * kept answer, the shipment moved on, or the write failed again (the next follow-up tries again).
 */
const finalizePending = async (shipment, { now = () => new Date() } = {}) => {
  const kept = shipment?.pendingBooking;
  if (!kept?.consignmentId || !SETTLEABLE.includes(shipment.status)) return null;
  try {
    const booked = await finalizeBooked(shipment, {
      outcome: "booked",
      consignmentId: kept.consignmentId,
      trackingCode: kept.trackingCode ?? null,
      trackingLink: kept.trackingLink ?? null,
      providerStatus: kept.providerStatus ?? null,
      deliveryFee: kept.deliveryFee ?? null,
    }, { source: "system", now });
    if (!booked || booked.consignmentId !== kept.consignmentId || SETTLEABLE.includes(booked.status)) return null;
    if (booked.batch) await require("./bulkBooking.service").recordReconciled(booked);
    return booked;
  } catch {
    console.warn(`[Courier:finalize] saving a kept booking failed shipment=${shipment._id}`);
    return null;
  }
};

/**
 * Settles one provider result for a locked shipment (single booking, retry, reconcile's
 * re-send and every item of a bulk chunk). Never throws for a provider outcome: the caller
 * decides what a refusal means for its answer. Returns { shipment, outcome, error? } where
 * outcome is "booked" | "failed" | "unknown".
 */
const settleResult = async (shipment, result, { actor = null, source = "dashboard", now = () => new Date() } = {}) => {
  const opts = { actor, source, now };
  if (result.outcome === "booked") {
    await recordProviderSuccess(shipment.provider);
    try {
      const s = await finalizeBooked(shipment, result, opts);
      return { shipment: s, outcome: "booked" };
    } catch {
      // BUG-073: the courier has the parcel but our write failed. The transaction rolled back,
      // so the shipment is still settleable. The courier's answer is kept (review H2): the
      // follow-up saves it again, and "book again" refuses while it is there.
      const error = {
        code: "FINALIZE_FAILED",
        message: `${labelOf(shipment.provider)} booked the parcel but saving it failed. The booking is kept and saved again shortly.`,
      };
      const s = await markState("unknown", shipment, error, { ...opts, extra: { pendingBooking: pendingOf(result, now()) } });
      return { shipment: s, outcome: "unknown", error };
    }
  }

  if (result.outcome === "rejected") {
    const s = await markFailed(shipment, result.error, opts);
    return { shipment: s, outcome: "failed", error: result.error };
  }

  const s = await markUnknown(shipment, result.error, opts);
  return { shipment: s, outcome: "unknown", error: result.error };
};

/**
 * Makes the one create_order call for a locked shipment and settles it, with the shipment's own
 * courier. Shared with retry and reconcile. ctx: the courier context; one for another courier (or
 * none) is replaced by the shipment's own. Returns { shipment, outcome: "booked" | "unknown" };
 * a refusal throws.
 */
const sendAndSettle = async (shipment, input, ctx, { actor = null, source = "dashboard", now = () => new Date() } = {}) => {
  const provider = getProvider(shipment.provider);
  if (!ctx || ctx.provider !== provider.name) ({ ctx } = await loadContext(provider.name));
  const opts = { actor, source, now };
  let result;
  try {
    result = await provider.book(providerCtx(ctx, shipment._id), input);
  } catch (err) {
    const known = err instanceof customError && typeof err.code === "string" && !INTERNAL_ERROR_CODES.includes(err.code);
    if (known) {
      // Account-level stops (401, 403, 429, suspension, key pause): the courier took nothing.
      await markFailed(shipment, { code: err.code, message: err.message, httpStatus: null }, opts);
      throw withShipment(err, shipment._id);
    }
    // A bug after the request may have left: Steadfast may have the parcel, so reconcile decides.
    const s = await markUnknown(shipment, { code: "COURIER_UNAVAILABLE", message: "Booking result unknown" }, opts);
    return { shipment: s, outcome: "unknown" };
  }

  const settled = await settleResult(shipment, result, opts);
  if (settled.outcome === "failed") {
    // A single booking answers the refusal; the shipment is already marked failed
    if (result.error.code !== "COURIER_VALIDATION_FAILED") throw withShipment(unavailableAfterRefusal(provider.label), shipment._id);
    throw validationFailed(result.error.fields || {}, {
      shipmentId: String(shipment._id),
      fieldSource: result.error.fieldSource || "provider",
      message: result.error.message,
    });
  }
  return { shipment: settled.shipment, outcome: settled.outcome };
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
const conflictingShipment = async (orderId, invoice, providerName = PROVIDER) => {
  const s = await Shipment.findOne({ $or: [{ order: orderId, active: true }, { provider: providerName, invoice }] })
    .sort({ createdAt: -1 })
    .lean();
  if (!s) return new customError("This order already has a shipment.", 409, "SHIPMENT_EXISTS");
  return shipmentExists(s._id, s.status);
};

// A staff COD change wins; otherwise the mapper's own change (Pathao rounds to whole taka and
// collects 0 on a prepaid order, PTH-011) is recorded with no person behind it.
const codOverrideFor = (codOriginal, overrides, actor, mapped = null) => {
  if (codOriginal != null) return { original: codOriginal, reason: overrides.codReason.trim(), by: actor?.id ?? null };
  if (mapped && mapped.codOverride) return { original: mapped.codOverride.original, reason: mapped.codOverride.reason, by: null };
  return null;
};

// The kill switches for every create_order this service sends (booking, retry, reconcile).
// COURIER_<PROVIDER>_ENABLED=false stops that courier only.
const bookingSwitchedOff = (ctx) =>
  process.env[`COURIER_${ctx.provider.toUpperCase()}_ENABLED`] === "false" || ctx.options.bookingEnabled === false;

// Kill switches, then the store's health: a stop here leaves every Shipment untouched.
const assertCanBook = async (ctx) => {
  if (bookingSwitchedOff(ctx)) throw courierDisabled();
  await integrationState.assertCanCall(ctx.provider);
};

// Reconcile's re-send is a booking write, so it honours the same switches plus the
// provider suspension the client checks on every write (it would throw before HTTP).
const resendBlocked = async (ctx) =>
  bookingSwitchedOff(ctx) || (await createPauseStore().getProviderSuspension(ctx.provider)) !== null;

// The lock step wrote its shipment but a later write in it failed: hand the lease back so a
// reconcile is not kept out for nothing (nextAt stays, so the sweeper still finds it), then
// let the error surface as it did before the step was shared.
const releaseOnThrow = async (shipmentId, lease, work) => {
  try {
    await work();
  } catch (err) {
    await releaseLease(shipmentId, lease);
    // The shipment stays in "booking": a bulk item records which one it left (M7). Not
    // enumerable, so it never rides along when an error is serialised.
    if (err !== null && typeof err === "object") {
      Object.defineProperty(err, "lockedShipmentId", { value: shipmentId, configurable: true });
    }
    throw err;
  }
};

/**
 * Inserts the booking Shipment for a prepared, eligible, mapped order (p from prepareBooking).
 * The unique active-order index is the lock; the lease keeps every reconcile out while the
 * create_order (or a bulk chunk's request) is in flight, and nextAt gives the sweeper the same
 * grace. Returns { shipment, lease }; the caller releases the lease once it has settled.
 */
// The charge quote staff saw (cache only, no courier call); kept beside the actual charge
// (deliveryCharge) so the shipment shows quote vs actual. undefined when there is none, so a
// courier without quotes never gets the field.
const quoteAtBooking = async (provider, ctx, input) => {
  // Required here: courierQuote.service requires this file
  const { cachedQuote } = require("./courierQuote.service");
  return (await cachedQuote(provider, ctx, input)) ?? undefined;
};

const lockNew = async (p, {
  overrides = {}, actor = null, source = "dashboard", batch = null, now = () => new Date(), leaseKind = "single",
} = {}) => {
  const { input, codOriginal } = p;
  const quote = await quoteAtBooking(p.provider, p.ctx, input);
  const startedAt = now();
  const lease = new Date(startedAt.getTime() + leaseMs(leaseKind));
  let shipment;
  try {
    shipment = (await Shipment.create({
      order: p.order._id,
      provider: p.provider.name,
      invoice: input.invoice,
      attempt: p.attempt,
      status: "booking",
      active: true,
      ...p.provider.snapshot(p.mapped.payload, input),
      codOverride: codOverrideFor(codOriginal, overrides, actor, p.mapped),
      ...(quote ? { quote } : {}),
      source,
      batch,
      createdBy: actor?.id ?? null,
      // Held while create_order is in flight; no reconcile may ask about it meanwhile
      reconcile: { leaseUntil: lease, nextAt: lease },
    })).toObject();
  } catch (err) {
    if (err && err.code === 11000) throw await conflictingShipment(p.order._id, input.invoice, p.provider.name);
    throw err;
  }

  const events = [{ type: "booking", status: "booking", text: `Booking sent to ${p.provider.label}`, dedupeKey: "booking:requested:0" }];
  if (shipment.codOverride) {
    events.push({
      type: "cod_override",
      status: "booking",
      text: `COD changed from ${shipment.codOverride.original} to ${shipment.codAmount}: ${shipment.codOverride.reason}`,
      dedupeKey: "cod_override:0",
    });
  }
  await releaseOnThrow(shipment._id, lease, () => ShipmentEvent.create(eventsFor(shipment, events, { actor, source, now })));
  return { shipment, lease };
};

/**
 * What a retry of a failed shipment sends: the order as it is now (so a fixed phone or
 * address goes out) with the stored invoice. Throws when the order cannot be booked (another
 * shipment holds it: 409; otherwise the reasons). Returns { p, input, mapped }; the caller
 * checks mapped.ok.
 */
const prepareRetry = async (shipment, overrides = {}, { suggest = true } = {}) => {
  const p = await prepareBooking(shipment.order, overrides, {
    attempt: shipment.attempt, ignoreFailed: true, provider: shipment.provider, suggest,
  });
  if (!p.eligible) {
    if (p.state.activeShipment) throw shipmentExists(p.state.activeShipment._id, p.state.activeShipment.status);
    throw notEligible(p.reasons);
  }
  // The stored invoice wins even if the order's invoiceId was edited since: a new invoice
  // would let the courier book the parcel twice.
  let { input, mapped } = p;
  if (input.invoice !== shipment.invoice) {
    input = { ...input, invoice: shipment.invoice };
    mapped = p.provider.toPayload(input, p.ctx);
  }
  return { p, input, mapped };
};

/**
 * Flips a failed shipment back to booking on the same document and invoice (ADR-003). The
 * update is conditional on "failed", so of two retries only one flips. batch: a bulk retry
 * stamps its batch; without it the stored batch is left alone. Returns { shipment, lease }.
 */
const lockRetry = async (shipment, { p = null, input, mapped, codOriginal }, {
  overrides = {}, actor = null, source = "dashboard", batch = null, now = () => new Date(), leaseKind = "single",
} = {}) => {
  // A retried document is old and its nextAt is null, so the sweeper would take it for a
  // booking that never got a job the moment it turns "booking". The lease keeps every
  // reconcile out while create_order is in flight, and nextAt gives the sweeper the same grace.
  const startedAt = now();
  const lease = new Date(startedAt.getTime() + leaseMs(leaseKind));
  const provider = getProvider(shipment.provider);
  // A retry may go out with a new weight or destination: the quote is the one for what is sent now
  const quote = p?.ctx ? await quoteAtBooking(provider, p.ctx, input) : undefined;
  let flipped;
  try {
    flipped = await Shipment.findOneAndUpdate(
      { _id: shipment._id, status: "failed" },
      {
        $set: {
          status: "booking",
          active: true,
          error: null,
          // A retried booking gets a full reconcile budget again, not the exhausted one
          "reconcile.tries": 0,
          "reconcile.lastResult": null,
          "reconcile.leaseUntil": lease,
          "reconcile.nextAt": lease,
          ...provider.snapshot(mapped.payload, input),
          codOverride: codOverrideFor(codOriginal, overrides, actor, mapped),
          ...(quote ? { quote } : {}),
          ...(batch != null ? { batch } : {}),
        },
      },
      { new: true },
    ).lean();
  } catch (err) {
    if (err && err.code === 11000) throw await conflictingShipment(shipment.order, shipment.invoice, shipment.provider);
    throw err;
  }
  if (!flipped) {
    // Another retry flipped it first
    const latest = await Shipment.findById(shipment._id).lean();
    throw shipmentExists(shipment._id, latest?.status ?? null);
  }

  await releaseOnThrow(flipped._id, lease, () => ShipmentEvent.create(eventsFor(flipped, [{
    type: "note", status: "booking", text: "Booking retried", dedupeKey: `retry:${randomUUID()}`,
  }], { actor, source, now })));
  await notify(flipped);
  return { shipment: flipped, lease };
};

// The pre-lock refusal of a body the courier's mapper would not send
const refusedLocally = (provider, fields, extra = {}) =>
  validationFailed(fields, { ...extra, message: `${provider.label} can't accept these details. Fix the highlighted fields.` });

/**
 * Books one order (data-flow section 1) with the requested courier, or the store's default (D2).
 * Every pre-flight stop happens before the lock and creates no Shipment; the unique
 * active-shipment index is the lock, taken before the courier is called, so one order makes at
 * most one create_order call.
 * canOverrideCod: the caller holds courier-delivery:edit (the controller checks the user).
 */
const bookOne = async (orderId, {
  provider: requested = null, overrides = {}, actor = null, canOverrideCod = false, now = () => new Date(),
} = {}) => {
  const codRefusal = codOverrideRefusal(overrides, canOverrideCod);
  if (codRefusal) throw codRefusal;

  const name = await resolveProvider(requested);
  const { ctx } = await loadContext(name);
  await assertCanBook(ctx);

  const p = await prepareBooking(orderId, overrides, { provider: name });
  if (!p.eligible) {
    const codes = p.reasons.map((r) => r.code);
    if (codes.includes("ALREADY_SHIPPED")) throw shipmentExists(p.state.activeShipment._id, p.state.activeShipment.status);
    if (codes.includes("RETRY_EXISTING")) throw shipmentExists(p.state.failedShipment._id, p.state.failedShipment.status);
    throw notEligible(p.reasons);
  }
  if (!p.mapped.ok) throw refusedLocally(p.provider, p.mapped.fields);

  const { shipment, lease } = await lockNew(p, { overrides, actor, now });
  let settled;
  try {
    settled = await sendAndSettle(shipment, p.input, ctx, { actor, source: "dashboard", now });
  } finally {
    await releaseLease(shipment._id, lease);
  }
  if (settled.outcome === "unknown") await followUpUnknown(settled.shipment, { now });
  return settled;
};

// Read per call so an operator (and a test) can change it without a restart.
const reconcileMaxTries = () => Number(process.env.COURIER_RECONCILE_MAX_TRIES) || 4;

// A courier error from the lookup (401, 429, suspension) is as inconclusive as a 503: the
// try is already counted and the account handler has recorded the stop (F11). Anything
// else is a bug and must surface, and it says nothing about the parcel: the claimed try is
// handed back first, so a bug never uses up the shipment's tries.
const lookupByInvoice = async (provider, ctx, shipment) => {
  try {
    return await provider.findByInvoice(providerCtx(ctx, shipment._id), shipment.invoice);
  } catch (err) {
    if (err instanceof customError) return { found: null };
    try {
      await Shipment.updateOne({ _id: shipment._id }, { $inc: { "reconcile.tries": -1 } });
    } catch {
      // The bug is what must surface, not the failed refund
      console.warn(`[Courier:reconcile] try refund failed shipment=${shipment._id}`);
    }
    throw err;
  }
};

/**
 * The stop rule (Rulings): Steadfast found the invoice but keeps sending no consignment id.
 * The parcel is real, so the shipment keeps its status and lock (failing it would invite a
 * second parcel); it only stops being re-checked automatically. announce: false on a forced
 * re-check of a shipment that was already stalled, which must add no second event or warning.
 */
const stall = async (shipment, { now, announce = true }) => {
  const at = now();
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipment._id, status: { $in: SETTLEABLE } },
    {
      $set: {
        "reconcile.lastResult": "stalled",
        error: { code: "COURIER_UNAVAILABLE", message: STALLED_MESSAGE, fields: null, httpStatus: null, at },
      },
    },
    { new: true },
  ).lean();
  if (!updated) return { result: "skipped", shipment: await Shipment.findById(shipment._id).lean() };
  if (announce) {
    try {
      await ShipmentEvent.create(eventsFor(updated, [{
        type: "error", status: updated.status, text: STALLED_MESSAGE, dedupeKey: "reconcile:stalled",
      }], { source: "system", now: () => at }));
    } catch (err) {
      // The (shipment, dedupeKey) index: this shipment already has its stalled event
      if (!(err && err.code === 11000)) throw err;
    }
    console.warn(`[Courier:reconcile] stalled shipment=${updated._id}`);
    await notify(updated);
  }
  return { result: "stalled", shipment: updated };
};

const leaseFree = (at) => ({ $or: [{ "reconcile.leaseUntil": null }, { "reconcile.leaseUntil": { $lte: at } }] });

/**
 * Reconcile for a courier without an invoice lookup (Pathao, PTH-004): never a courier call.
 * A "booking" shipment whose lease is free or expired (the run that sent it died) becomes
 * unknown_booking with its webhook window; an unknown_booking without a window (saved before
 * the window existed) gets one. Then the webhook wait is queued. A live lease means the
 * booking is still in flight: skipped, its own run settles it.
 * Returns { result: "awaiting" | "skipped", shipment, leased? }.
 */
const parkUnconfirmed = async (shipment, { now = () => new Date() } = {}) => {
  const at = now();
  let parked = null;
  if (shipment.status === "booking") {
    parked = await markState("unknown", shipment, { code: "COURIER_UNAVAILABLE", message: "Booking result unknown" }, {
      now: () => at, source: "system", guard: { status: "booking", ...leaseFree(at) },
    });
    if (parked?.status === "booking") return { result: "skipped", leased: true, shipment: parked };
  } else if (!shipment.awaitingWebhookUntil) {
    parked = await Shipment.findOneAndUpdate(
      { _id: shipment._id, status: "unknown_booking", awaitingWebhookUntil: null },
      { $set: { awaitingWebhookUntil: new Date(at.getTime() + AWAIT_WEBHOOK_MS) } },
      { new: true },
    ).lean();
  }
  const latest = parked ?? (await Shipment.findById(shipment._id).lean());
  if (!latest || latest.status !== "unknown_booking") return { result: "skipped", shipment: latest };
  if (parked) await followUpUnknown(latest, { now: () => at });
  return { result: "awaiting", shipment: latest };
};

/**
 * Resolves a booking whose result we never learned (ADR-003, FR-SH-4). Steadfast is asked
 * by invoice first; create_order is re-sent, with the stored invoice and payload, only
 * when Steadfast answers "not found". Returns { result, shipment } where result is
 * "adopted" | "retried_booked" | "retried_unknown" | "failed" | "undetermined" | "stalled" |
 * "skipped", plus blocked: true when "not found" could not be re-sent because booking writes are off.
 * A stalled shipment is skipped unless force is set (Sprint 4's "Check again").
 */
const reconcile = async (shipmentId, { now = () => new Date(), force = false } = {}) => {
  const current = await Shipment.findById(shipmentId).lean();
  if (!current || !SETTLEABLE.includes(current.status)) return { result: "skipped", shipment: current };
  if (current.reconcile?.lastResult === "stalled" && !force) return { result: "skipped", shipment: current };
  // The courier booked it but saving failed: its kept answer is saved, never asked again (H2)
  const adopted = await finalizePending(current, { now });
  if (adopted) return { result: "adopted", shipment: adopted };
  // PTH-004: a courier that cannot look an invoice up could only re-send, so nothing here may
  // call it. The shipment is parked to wait for its webhook, then for staff (Task 11).
  if (awaitsWebhook(current.provider)) return parkUnconfirmed(current, { now });

  const { ctx, provider } = await loadContext(current.provider);
  await integrationState.assertCanCall(current.provider);

  // The claim is exclusive: it takes the lease only when no other run (a booking, a retry or
  // another reconcile) holds a live one, so two runs never both ask and both re-send (I1, I2).
  const at = now();
  const lease = new Date(at.getTime() + leaseMs());
  const claimed = await Shipment.findOneAndUpdate(
    {
      _id: current._id,
      status: { $in: SETTLEABLE },
      $or: [{ "reconcile.leaseUntil": null }, { "reconcile.leaseUntil": { $lte: at } }],
    },
    { $inc: { "reconcile.tries": 1 }, $set: { "reconcile.lastAt": at, "reconcile.leaseUntil": lease } },
    { new: true },
  ).lean();
  if (!claimed) {
    const latest = await Shipment.findById(current._id).lean();
    // Still settleable means another run holds it: that run owns the outcome and its follow-up
    if (latest && SETTLEABLE.includes(latest.status)) return { result: "skipped", leased: true, shipment: latest };
    return { result: "skipped", shipment: latest };
  }
  try {
    return await reconcileClaimed(claimed, { provider, ctx, now });
  } finally {
    await releaseLease(claimed._id, lease);
  }
};

const reconcileClaimed = async (claimed, { provider, ctx, now }) => {
  // Only a forced check reaches here for a stalled shipment
  const wasStalled = claimed.reconcile?.lastResult === "stalled";

  const opts = { source: "system", now };
  const found = await lookupByInvoice(provider, ctx, claimed);
  let result;
  let shipment = claimed;
  if (found.found === true && found.consignmentId) {
    // status_by_invoice / trackings_by_invoice carry no tracking code; sync fills it (Rulings)
    shipment = await finalizeBooked(claimed, {
      outcome: "booked",
      consignmentId: found.consignmentId,
      trackingCode: null,
      trackingLink: null,
      providerStatus: found.providerStatus,
      serviceAlert: null,
    }, opts);
    result = "adopted";
  } else if (wasStalled) {
    // Steadfast once said this invoice exists, so a stalled shipment is never re-sent and
    // never failed: only a consignment id (above) moves it. Not found, found without id or
    // no answer all keep it stalled with its lock (Ruling, Task 4 C2).
    const s = await Shipment.findById(claimed._id).lean();
    if (!SETTLEABLE.includes(s.status)) return { result: "skipped", shipment: s };
    return stall(s, { now, announce: false });
  } else if (found.found === false && (await resendBlocked(ctx))) {
    // Not found, but booking writes are off: send nothing and hand the try back, so a
    // switched-off store never exhausts its reconciles. The next run asks again. `blocked`
    // tells the worker to wait the blocked delay: tries never advance here, so a tries-based
    // delay would ask Steadfast every minute for as long as the switch stays off (Rulings).
    const s = await Shipment.findOneAndUpdate(
      { _id: claimed._id },
      { $inc: { "reconcile.tries": -1 }, $set: { "reconcile.lastResult": "undetermined" } },
      { new: true },
    ).lean();
    return { result: "undetermined", blocked: true, shipment: s };
  } else if (found.found === false) {
    // The lease makes this run the only one asking, so a "not found" is re-sent once.
    try {
      const settled = await sendAndSettle(claimed, inputFromSnapshot(claimed), ctx, opts);
      shipment = settled.shipment;
      result = settled.outcome === "booked" ? "retried_booked" : "retried_unknown";
    } catch (err) {
      // A refusal: sendAndSettle marked the shipment failed before throwing, and nobody
      // waits on this call. A non-courier error (e.g. a failed write) is a bug: rethrow.
      if (!(err instanceof customError)) throw err;
      shipment = await Shipment.findById(claimed._id).lean();
      result = shipment.status === "failed" ? "failed" : "undetermined";
    }
  } else {
    shipment = await Shipment.findById(claimed._id).lean();
    // A concurrent reconcile (or the booking itself) settled it while we were asking
    if (!SETTLEABLE.includes(shipment.status)) return { result: "skipped", shipment };
    // Found without a consignment id: counted like any undetermined run until the budget is
    // spent, then it stalls instead of counting forever
    if (found.found === true && shipment.reconcile.tries >= reconcileMaxTries()) return stall(shipment, { now });
    result = "undetermined";
  }

  // Exhaustion is for checks that could not tell whether the parcel exists. A run whose lookup
  // FOUND the invoice (only the consignment id was missing) proves the parcel is real: failing it
  // would invite a second shipment, so that case stalls above instead (Rulings, data-flow §5).
  if (found.found !== true && SETTLEABLE.includes(shipment.status) && shipment.reconcile.tries >= reconcileMaxTries()) {
    const tries = shipment.reconcile.tries;
    // Uncertain, not refused: only this courier may retry it (M1)
    shipment = await markFailed(shipment, {
      code: "COURIER_UNCONFIRMED",
      message: `${provider.label} could not confirm this booking after ${tries} checks`,
    }, opts);
    result = "failed";
  }

  shipment = await Shipment.findOneAndUpdate(
    { _id: claimed._id },
    { $set: { "reconcile.lastResult": result } },
    { new: true },
  ).lean();
  return { result, shipment };
};

/**
 * The end of an uncertain booking's webhook wait (the await-webhook job, Task 9). Only a shipment
 * still unknown_booking whose window has passed is touched: it is marked "unconfirmed" and one
 * error event asks staff to look it up and resolve it. Never calls the courier. A second run for
 * the same window writes nothing (the event's dedupeKey carries the window).
 * Returns { result: "skipped" | "unconfirmed", shipment }.
 */
const expireAwaitWebhook = async (shipmentId, { now = () => new Date() } = {}) => {
  // A booking the courier accepted but we failed to save is saved now, not handed to staff (H2)
  const adopted = await finalizePending(await Shipment.findById(shipmentId).lean(), { now });
  if (adopted) return { result: "adopted", shipment: adopted };
  const at = now();
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipmentId, status: "unknown_booking", awaitingWebhookUntil: { $ne: null, $lte: at } },
    { $set: { "reconcile.lastResult": "unconfirmed" } },
    { new: true },
  ).lean();
  if (!updated) return { result: "skipped", shipment: await Shipment.findById(shipmentId).lean() };
  const label = labelOf(updated.provider);
  try {
    await ShipmentEvent.create(eventsFor(updated, [{
      type: "error",
      status: updated.status,
      text: `${label} did not confirm this booking. Search the ${label} portal for merchant order id ${updated.invoice}.`,
      dedupeKey: `booking:unconfirmed:${new Date(updated.awaitingWebhookUntil).getTime()}`,
    }], { source: "system", now: () => at }));
  } catch (err) {
    // The (shipment, dedupeKey) index: this window was already announced
    if (err && err.code === 11000) return { result: "skipped", shipment: updated };
    throw err;
  }
  await notify(updated);
  return { result: "unconfirmed", shipment: updated };
};

const NOT_FAILED = [{ code: "NOT_FAILED", message: "Only a failed booking can be retried." }];

/**
 * Staff retry of a failed booking (H13 core): the same document and the same invoice
 * (ADR-003), rebuilt from the order as it is now so a fixed phone or address is sent.
 * canOverrideCod: the caller holds courier-delivery:edit. Returns { shipment, outcome }.
 */
const retry = async (shipmentId, { overrides = {}, actor = null, canOverrideCod = false, now = () => new Date() } = {}) => {
  const shipment = await Shipment.findById(shipmentId).lean();
  if (!shipment) throw new customError("Shipment not found", 404);
  if (shipment.status !== "failed") throw notEligible(NOT_FAILED);
  const codRefusal = codOverrideRefusal(overrides, canOverrideCod);
  if (codRefusal) throw codRefusal;

  const { ctx } = await loadContext(shipment.provider);
  await assertCanBook(ctx);

  const { p, input, mapped } = await prepareRetry(shipment, overrides);
  if (!mapped.ok) throw refusedLocally(p.provider, mapped.fields, { shipmentId: String(shipment._id) });

  const { shipment: flipped, lease } = await lockRetry(shipment, { p, input, mapped, codOriginal: p.codOriginal }, { overrides, actor, now });
  let settled;
  try {
    settled = await sendAndSettle(flipped, input, ctx, { actor, source: "dashboard", now });
  } finally {
    await releaseLease(flipped._id, lease);
  }
  if (settled.outcome === "unknown") await followUpUnknown(settled.shipment, { now });
  return settled;
};

const notUnknown = () => new customError("Only a booking the courier did not confirm can be resolved.", 409, "SHIPMENT_NOT_UNKNOWN");
const resolveMismatch = (message) => new customError(message, 422, "RESOLVE_MISMATCH");

// A bulk shipment settled by staff moves its batch item out of "checking". Required lazily:
// bulkBooking requires this module. recordReconciled never throws.
const recordBatchItem = async (shipment) => {
  if (!shipment?.batch) return;
  await require("./bulkBooking.service").recordReconciled(shipment);
};

// "Found it": staff give the consignment id they found in the courier's portal. The courier is
// asked about that consignment (a read, never create_order) and it must carry this invoice.
const resolveFound = async (shipment, consignmentId, { actor, now }) => {
  const { ctx, provider } = await loadContext(shipment.provider);
  await integrationState.assertCanCall(provider.name);
  const taken = await Shipment.exists({ provider: provider.name, consignmentId, _id: { $ne: shipment._id } });
  if (taken) throw new customError("Another shipment already has this consignment id.", 409, "CONSIGNMENT_TAKEN");

  // Review L2: hold the shipment while Pathao is asked. Only a still-unknown booking with a free
  // lease is taken, so a "book again" pressed meanwhile cannot flip it and send a second parcel,
  // and a book again already in flight makes this one refuse.
  const at = now();
  const lease = new Date(at.getTime() + leaseMs());
  const claimed = await Shipment.findOneAndUpdate(
    { _id: shipment._id, status: "unknown_booking", ...leaseFree(at) },
    { $set: { "reconcile.leaseUntil": lease } },
    { new: true },
  ).lean();
  if (!claimed) throw notUnknown();
  try {
    return await resolveFoundClaimed(claimed, consignmentId, { ctx, provider, lease, actor, now });
  } finally {
    await releaseLease(claimed._id, lease);
  }
};

const resolveFoundClaimed = async (shipment, consignmentId, {
  ctx, provider, lease, actor, now,
}) => {
  let status;
  try {
    status = await provider.getStatus(providerCtx(ctx, shipment._id), { consignmentId });
  } catch (err) {
    if (err instanceof customError && err.code === "COURIER_NOT_FOUND") {
      throw resolveMismatch(`${provider.label} does not know this consignment.`);
    }
    throw err;
  }
  if (status.merchantOrderId !== shipment.invoice) {
    throw resolveMismatch(
      `That consignment belongs to merchant order id ${status.merchantOrderId ?? "unknown"}, not ${shipment.invoice}.`,
    );
  }
  await recordProviderSuccess(provider.name);

  const opts = { actor, source: "dashboard", now };
  let booked;
  try {
    booked = await finalizeBooked(shipment, {
      outcome: "booked",
      consignmentId: status.consignmentId ?? consignmentId,
      trackingCode: status.consignmentId ?? consignmentId,
      providerStatus: status.providerStatus,
    }, { ...opts, guard: { status: "unknown_booking", "reconcile.leaseUntil": lease } });
  } catch (err) {
    // The unique consignment index: another shipment took it since the check above
    if (err && err.code === 11000) throw new customError("Another shipment already has this consignment id.", 409, "CONSIGNMENT_TAKEN");
    throw err;
  }
  // Settled by another path meanwhile (its webhook): that path wrote the booking
  if (!booked || booked.consignmentId !== (status.consignmentId ?? consignmentId)) throw notUnknown();
  await ShipmentEvent.create(eventsFor(booked, [{
    type: "note", status: booked.status, text: `Found in ${provider.label} by staff`, dedupeKey: `resolve:found:${randomUUID()}`,
  }], opts));
  return { shipment: booked, outcome: "booked" };
};

const consignmentKnown = (shipment) => withData(
  new customError(
    `${labelOf(shipment.provider)} already booked this parcel as consignment ${shipment.pendingBooking.consignmentId}. Use "I found it" with that id.`,
    409,
    "CONSIGNMENT_KNOWN",
  ),
  { consignmentId: shipment.pendingBooking.consignmentId },
);

// "Not in <courier> — book again" (D5): the same document and stored invoice, sent once, and only
// after the webhook window (D6). The flip to booking takes the lease, so two tabs send once.
const tooEarly = (shipment) => withData(
  new customError(`${labelOf(shipment.provider)} may still confirm this booking. You can book it again later.`, 409, "RESOLVE_TOO_EARLY"),
  { retryAt: new Date(shipment.awaitingWebhookUntil).toISOString() },
);
const windowOpen = (shipment, at) => Boolean(shipment?.awaitingWebhookUntil && new Date(shipment.awaitingWebhookUntil) > at);

const resolveNotFound = async (shipment, { actor, now }) => {
  const at = now();
  // The courier already booked this parcel (saving it failed, H2): a re-send would be a second parcel
  if (shipment.pendingBooking?.consignmentId) throw consignmentKnown(shipment);
  if (windowOpen(shipment, at)) throw tooEarly(shipment);
  const { ctx } = await loadContext(shipment.provider);
  await assertCanBook(ctx);

  const lease = new Date(at.getTime() + leaseMs());
  const flipped = await Shipment.findOneAndUpdate(
    {
      _id: shipment._id,
      status: "unknown_booking",
      "pendingBooking.consignmentId": null,
      // The window and the lease are both checked in the flip itself, never on an earlier read (L1)
      $and: [{ $or: [{ awaitingWebhookUntil: null }, { awaitingWebhookUntil: { $lte: at } }] }, leaseFree(at)],
    },
    {
      $set: {
        status: "booking",
        active: true,
        error: null,
        awaitingWebhookUntil: null,
        "reconcile.lastResult": null,
        "reconcile.leaseUntil": lease,
        "reconcile.nextAt": lease,
      },
    },
    { new: true },
  ).lean();
  if (!flipped) {
    const latest = await Shipment.findById(shipment._id).lean();
    if (latest?.status === "unknown_booking" && latest.pendingBooking?.consignmentId) throw consignmentKnown(latest);
    if (latest?.status === "unknown_booking" && windowOpen(latest, at)) throw tooEarly(latest);
    throw notUnknown();
  }

  const opts = { actor, source: "dashboard", now };
  let settled;
  try {
    await ShipmentEvent.create(eventsFor(flipped, [{
      type: "note",
      status: "booking",
      text: `Not in ${labelOf(flipped.provider)} — booking again (staff)`,
      dedupeKey: `resolve:rebook:${randomUUID()}`,
    }], opts));
    await notify(flipped);
    settled = await sendAndSettle(flipped, inputFromSnapshot(flipped), ctx, opts);
  } finally {
    await releaseLease(flipped._id, lease);
  }
  if (settled.outcome === "unknown") await followUpUnknown(settled.shipment, { now });
  return settled;
};

/**
 * PH2 (PFR-SH6): staff settle an unknown_booking of a courier that cannot look an invoice up.
 * found: true with the consignment id they found, or false to send it again. Returns
 * { shipment, outcome: "booked" | "unknown" }; a refusal of the re-send throws like a retry.
 */
const resolveUnknown = async (shipmentId, { found, consignmentId = null, actor = null, now = () => new Date() } = {}) => {
  const shipment = await Shipment.findById(shipmentId).lean();
  if (!shipment) throw new customError("Shipment not found", 404);
  if (shipment.status !== "unknown_booking") throw notUnknown();
  if (!awaitsWebhook(shipment.provider)) {
    throw new customError("Use Check again for this booking.", 422, "ACTION_NOT_SUPPORTED");
  }
  try {
    const out = found
      ? await resolveFound(shipment, consignmentId, { actor, now })
      : await resolveNotFound(shipment, { actor, now });
    await recordBatchItem(out.shipment);
    return out;
  } catch (err) {
    // A refused re-send failed the shipment before throwing: its batch item follows it
    if (!found) await recordBatchItem(await Shipment.findById(shipment._id).lean());
    throw err;
  }
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * H1: orders the store can book now, keyset-paged on _id (newest first unless sort is "oldest").
 * An order with an active shipment is left out; one whose last shipment failed stays listed with
 * retryShipmentId (staff Retry it, never Book). Every row says whether it can be booked and why not.
 * provider: the courier the rows are checked for (D2); a failed shipment of another courier does
 * not make a row a retry (D8).
 * Returns { items: [{ order, codAmount, eligible, reasons, fields, retryShipmentId }], nextCursor }.
 */
const listReady = async ({ cursor, limit = 25, q, from, to, status, payment, sort = "newest", provider: requested = null } = {}) => {
  const { ctx, provider } = await loadContext(await resolveProvider(requested));
  const capabilities = provider.capabilities();
  const bookable = bookableStatuses(ctx.options.bookableFrom);
  const statuses = status ? bookable.filter((s) => s === status) : bookable;
  if (statuses.length === 0) return { items: [], nextCursor: null };

  const range = dateRangeMatch({ from, to });
  const text = q ? q.trim() : "";
  const digits = text.replace(/\D/g, "");
  const textMatch = text
    ? {
        $or: [
          { invoiceId: new RegExp(escapeRegex(text), "i") },
          { "shippingInfo.fullName": new RegExp(escapeRegex(text), "i") },
          ...(digits.length >= 3 ? [{ "shippingInfo.phone": new RegExp(digits.split("").join("\\D*")) }] : []),
        ],
      }
    : {};
  const oldest = sort === "oldest";
  const cursorId = cursor ? new mongoose.Types.ObjectId(cursor) : null;
  const rows = await Order.aggregate([
    {
      $match: {
        orderStatus: { $in: statuses },
        ...(range ? { createdAt: range } : {}),
        ...(payment === "paid" ? { paymentStatus: "success" } : payment === "cod" ? { paymentStatus: { $ne: "success" } } : {}),
        ...textMatch,
        ...(cursorId ? { _id: oldest ? { $gt: cursorId } : { $lt: cursorId } } : {}),
      },
    },
    { $sort: { _id: oldest ? 1 : -1 } },
    {
      $lookup: {
        from: Shipment.collection.collectionName,
        let: { oid: "$_id" },
        // The tenant plugin scopes the outer pipeline; this sub-pipeline names its tenant itself (F13)
        pipeline: [
          { $match: { tenantId: getTenantId(), active: true, $expr: { $eq: ["$order", "$$oid"] } } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: "active",
      },
    },
    { $match: { active: { $size: 0 } } },
    { $limit: limit + 1 },
    {
      $lookup: {
        from: Shipment.collection.collectionName,
        let: { oid: "$_id" },
        pipeline: [
          { $match: { tenantId: getTenantId(), status: "failed", provider: provider.name, $expr: { $eq: ["$order", "$$oid"] } } },
          { $sort: { createdAt: -1 } },
          { $limit: 1 },
          { $project: { _id: 1, status: 1, provider: 1 } },
        ],
        as: "failed",
      },
    },
    {
      $lookup: {
        from: Shipment.collection.collectionName,
        let: { oid: "$_id" },
        // Another courier's booking that could not be confirmed (M1)
        pipeline: [
          {
            $match: {
              tenantId: getTenantId(),
              status: "failed",
              provider: { $ne: provider.name },
              ...uncertainFailureMatch(),
              $expr: { $eq: ["$order", "$$oid"] },
            },
          },
          { $limit: 1 },
          { $project: { _id: 1, status: 1, provider: 1 } },
        ],
        as: "uncertain",
      },
    },
    { $project: { active: 0 } },
  ]);
  const page = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? String(page[page.length - 1]._id) : null;
  const returned = await ordersWithReturns(page.map((o) => o._id));
  const items = page.map(({ failed, uncertain, ...order }) => {
    const failedShipment = failed[0] ?? null;
    const cod = computeCodAmount({
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      finalAmount: order.finalAmount,
      paidAmount: 0,
    });
    const reasons = eligibilityReasons(order, {
      bookable,
      activeShipment: null,
      failedShipment,
      uncertainShipment: uncertain?.[0] ?? null,
      returnReceived: returned.has(String(order._id)),
      provider: provider.name,
    });
    let fields = {};
    if (reasons.length === 0) {
      const { input } = buildBookingInput(order, ctx.options, {}, { attempt: 1, capabilities });
      const mapped = provider.toPayload(input, ctx);
      if (mapped.ok === false) {
        reasons.push({ code: "INVALID_FIELDS", message: "Fix the highlighted shipping details first." });
        fields = mapped.fields;
      }
    }
    return {
      order,
      codAmount: cod.ok ? cod.codAmount : null,
      eligible: reasons.length === 0,
      reasons,
      fields,
      retryShipmentId: failedShipment ? String(failedShipment._id) : null,
    };
  });
  return { items, nextCursor };
};

// H9: one shipment of this store (the tenant plugin scopes the lookup, so another store's id is a 404)
const getShipment = async (id) => {
  const shipment = await Shipment.findById(id).populate("createdBy", "name").lean();
  if (!shipment) throw new customError("Shipment not found", 404);
  return shipment;
};

// H10: the stored timeline only, oldest first; tracking from Steadfast arrives in Sprint 5
const listEvents = async (id) => {
  await getShipment(id);
  return ShipmentEvent.find({ shipment: id }).sort({ occurredAt: 1, _id: 1 }).lean();
};

// H11: every shipment of one order, newest first (failed and cancelled attempts included)
const listByOrder = (orderId) =>
  Shipment.find({ order: orderId }).sort({ createdAt: -1, _id: -1 }).populate("createdBy", "name").lean();

module.exports = {
  notify, loadContext, findBookingState, ordersWithReturns, prepareBooking, previewBooking, providerCtx, recordProviderSuccess,
  bookOne, sendAndSettle, finalizeBooked, markFailed, markUnknown,
  leaseMs, lockNew, prepareRetry, lockRetry, settleResult, releaseLease, scheduleSafely, followUpUnknown, assertCanBook, SETTLEABLE,
  reconcileMaxTries, reconcile, retry, resolveUnknown, STALLED_MESSAGE, AWAIT_WEBHOOK_MS, expireAwaitWebhook,
  listReady, getShipment, listEvents, listByOrder,
};
