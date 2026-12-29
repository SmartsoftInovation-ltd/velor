// /shipments (internal-api-contracts sections 1-2). Business rules live in ShipmentService;
// this file checks the COD permission, shapes responses and writes the audit entry.
// Errors are thrown, never caught: the global handler sends their code and data.
const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { hasPermission } = require("../middleware/checkPermission.middleware");
const { logAudit } = require("../service/audit.service");
const Order = require("../models/order.model");
const shipmentService = require("../service/couriers/shipment.service");
const bulkBooking = require("../service/couriers/bulkBooking.service");
const { publicErrorCode, notEligible } = require("../service/couriers/courierErrors");
const { toShipmentDto, toEventDto, isRefreshable } = require("../service/couriers/shipmentDto");
const shipmentSync = require("../service/couriers/shipmentSync.service");
const shipmentQuery = require("../service/couriers/shipmentQuery.service");
const courierReturn = require("../service/couriers/courierReturn.service");
const integrationState = require("../service/couriers/courierIntegrationState.service");
const { createPauseStore } = require("../service/couriers/courierPauseStore");
const { getTenantId } = require("../tenancy/context");
const courierChoice = require("../service/couriers/courierChoice");
const courierStoreList = require("../service/couriers/courierStores.service");
const { getProvider } = require("../service/couriers/providers");
const { getCourierContext } = require("../integrations/config");
const courierQuote = require("../service/couriers/courierQuote.service");

const can = (req) => (moduleName, action) => hasPermission(req.user, moduleName, action);
const dto = (req, shipment, extra = {}) => toShipmentDto(shipment, { can: can(req), ...extra });
const actorOf = (req) => ({ id: req.user._id, name: req.user.name });
const iso = (d) => (d ? new Date(d).toISOString() : null);

const TRACKING_STALE_MS = 5 * 60000;

// Required lazily: the queue module opens its Redis connection on load. Never throws.
const enqueueTrackingSafely = async (shipment) => {
  try {
    await require("../queues/courier.queue").enqueueTracking(shipment);
  } catch {
    console.warn(`[Courier:queue] tracking enqueue failed shipment=${shipment?._id}`);
  }
};

// The answer to a booking whose result is not known yet, in the courier's own name
const unknownMessage = (shipment) => {
  let label = "The courier";
  try {
    label = getProvider(shipment.provider).label;
  } catch {
    // an unknown provider keeps the neutral text
  }
  return `${label} is slow to answer; we are checking the booking`;
};

// A changed COD amount needs a second permission on top of the route's courier-delivery:add
const assertCodPermission = (req, overrides) => {
  if (overrides.codAmount !== undefined && !hasPermission(req.user, "courier-delivery", "edit")) {
    throw new customError("Changing the COD amount needs the courier-delivery edit permission", statusCodes.FORBIDDEN);
  }
};

const settledStatus = (outcome, okStatus) => (outcome === "booked" ? okStatus : statusCodes.ACCEPTED);
const settledMessage = (outcome, shipment) => (outcome === "booked" ? "Shipment booked" : unknownMessage(shipment));

// Re-read with createdBy populated, so the booking answer matches GET /shipments/:id
const settledDto = async (req, shipment) => dto(req, await shipmentService.getShipment(shipment._id));

// @desc  H1: orders that can be booked now (cursor paged)
exports.listReady = asynchandeler(async (req, res) => {
  const { items, nextCursor } = await shipmentService.listReady(req.query);
  const data = {
    items: items.map(({ order, codAmount, eligible, reasons, fields, retryShipmentId }) => ({
      orderId: String(order._id),
      invoiceId: order.invoiceId ?? null,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus ?? null,
      recipient: {
        name: order.shippingInfo?.fullName ?? null,
        phone: order.shippingInfo?.phone ?? null,
        address: order.shippingInfo?.address ?? null,
      },
      codAmount,
      itemsCount: Array.isArray(order.items) ? order.items.length : 0,
      createdAt: order.createdAt ? new Date(order.createdAt).toISOString() : null,
      eligible,
      reasons,
      fields,
      retryShipmentId,
    })),
    nextCursor,
  };
  return apiResponse.sendSuccess(res, statusCodes.OK, "Orders ready to book", data);
});

// @desc  H2: the Steadfast payload and checks for one order, without calling Steadfast
exports.preview = asynchandeler(async (req, res) => {
  const result = await shipmentService.previewBooking(req.body.orderId, req.body.overrides, {
    shipmentId: req.body.shipmentId,
    provider: req.body.provider,
  });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Booking preview", result);
});

// @desc  PH1: the courier's delivery charge for one booking (codFeeEstimate from codAmount)
exports.quote = asynchandeler(async (req, res) => {
  const { provider, ...input } = req.body;
  const result = await courierQuote.quote(provider, input);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Charge quote", result);
});

// The audit entry of one new booking. Shared by H3 and the legacy bulk proxy, so both
// write the same fields.
const auditBooking = (req, shipment) =>
  logAudit({
    req,
    action: "CREATE",
    entityType: "shipment",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    after: {
      status: shipment.status,
      invoice: shipment.invoice,
      consignmentId: shipment.consignmentId ?? null,
      codAmount: shipment.codAmount,
      ...(shipment.codOverride
        ? { codOverride: { original: shipment.codOverride.original, reason: shipment.codOverride.reason } }
        : {}),
    },
  });
exports.auditBooking = auditBooking;

// @desc  H3: book one order. 201 booked, 202 when Steadfast's answer is still unknown
exports.book = asynchandeler(async (req, res) => {
  const { orderId, overrides, provider } = req.body;
  assertCodPermission(req, overrides);
  const { shipment, outcome } = await shipmentService.bookOne(orderId, {
    provider,
    overrides,
    actor: actorOf(req),
    canOverrideCod: hasPermission(req.user, "courier-delivery", "edit"),
  });

  auditBooking(req, shipment);

  return apiResponse.sendSuccess(res, settledStatus(outcome, statusCodes.CREATED), settledMessage(outcome, shipment), await settledDto(req, shipment));
});

// @desc  H13: retry a failed booking on the same document and invoice
exports.retry = asynchandeler(async (req, res) => {
  const { overrides } = req.body;
  assertCodPermission(req, overrides);
  const { shipment, outcome } = await shipmentService.retry(req.params.id, {
    overrides,
    actor: actorOf(req),
    canOverrideCod: hasPermission(req.user, "courier-delivery", "edit"),
  });

  logAudit({
    req,
    action: "UPDATE",
    entityType: "shipment",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    before: { status: "failed" },
    after: { status: shipment.status },
  });

  return apiResponse.sendSuccess(res, settledStatus(outcome, statusCodes.OK), settledMessage(outcome, shipment), await settledDto(req, shipment));
});

// @desc  PH2: settle a booking the courier did not confirm. found:true with the consignment id
//        staff found (200 booked); found:false sends it again once (201 booked, 202 unknown)
exports.resolve = asynchandeler(async (req, res) => {
  const { found, consignmentId } = req.body;
  const { shipment, outcome } = await shipmentService.resolveUnknown(req.params.id, {
    found,
    consignmentId: found ? consignmentId : null,
    actor: actorOf(req),
  });

  logAudit({
    req,
    action: "UPDATE",
    entityType: "shipment",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    before: { status: "unknown_booking" },
    after: { status: shipment.status, resolved: found, consignmentId: shipment.consignmentId ?? null },
  });

  const okStatus = found ? statusCodes.OK : statusCodes.CREATED;
  const message = found && outcome === "booked" ? "Booking found" : settledMessage(outcome, shipment);
  return apiResponse.sendSuccess(res, settledStatus(outcome, okStatus), message, await settledDto(req, shipment));
});

// @desc  H9: one shipment
exports.getOne = asynchandeler(async (req, res) => {
  const shipment = await shipmentService.getShipment(req.params.id);
  // R16: an order removed after its parcel was delivered leaves the shipment behind
  const orderDeleted = !(await Order.exists({ _id: shipment.order }));
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment", toShipmentDto(shipment, { can: can(req), orderDeleted }));
});

// @desc  H10: the stored timeline, oldest first (no Steadfast call)
exports.listEvents = asynchandeler(async (req, res) => {
  const events = await shipmentService.listEvents(req.params.id);
  // One more read for the timestamp: the service returns the events only
  const shipment = await shipmentService.getShipment(req.params.id);
  // A stale timeline is refreshed in the background; this request makes no Steadfast call
  const fetchedAt = shipment.sync?.trackingFetchedAt;
  if (isRefreshable(shipment) && (!fetchedAt || Date.now() - new Date(fetchedAt).getTime() > TRACKING_STALE_MS)) {
    await enqueueTrackingSafely(shipment);
  }
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment events", {
    items: events.map(toEventDto),
    trackingFetchedAt: shipment.sync?.trackingFetchedAt ? new Date(shipment.sync.trackingFetchedAt).toISOString() : null,
  });
});

// @desc  H12: pull Steadfast's status and tracking now (once a minute per shipment)
exports.refresh = asynchandeler(async (req, res) => {
  const { eventsAdded } = await shipmentSync.refreshShipment(req.params.id, { actor: actorOf(req) });
  const shipment = await shipmentService.getShipment(req.params.id);
  const fetchedAt = shipment.sync?.trackingFetchedAt;
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment refreshed", {
    shipment: dto(req, shipment),
    eventsAdded,
    trackingFetchedAt: fetchedAt ? new Date(fetchedAt).toISOString() : null,
  });
});

// @desc  H7: this store's shipments, newest first (cursor paged, no Steadfast call)
exports.list = asynchandeler(async (req, res) => {
  const { items, nextCursor } = await shipmentQuery.listShipments(req.query);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipments", { items: items.map((s) => dto(req, s)), nextCursor });
});

// @desc  H8: the Shipments tab badges
exports.counts = asynchandeler(async (req, res) => {
  const counts = await shipmentQuery.countShipments(req.query);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment counts", counts);
});

// @desc  H19: the store's own analytics for a range (no Steadfast call)
exports.overview = asynchandeler(async (req, res) => {
  const data = await shipmentQuery.overview(req.query);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment overview", data);
});

// @desc  The integration health for the dashboard banner, for ?provider= (Steadfast when left out).
// courier-delivery:view, so booking staff without courier-merchant:view can read it. Our own state
// and the pause store only: no courier call. An unknown courier is 422 COURIER_UNKNOWN_PROVIDER.
exports.health = asynchandeler(async (req, res) => {
  const provider = req.query.provider ?? "steadfast";
  getProvider(provider); // 422 for a courier the registry does not know
  let providerSuspended = null;
  try {
    providerSuspended = (await createPauseStore().getProviderSuspension(provider))?.message ?? null;
  } catch {
    console.warn("[Courier:health] suspension read failed");
  }
  const health = integrationState.toHealth(await integrationState.getState(provider), { providerSuspended });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier health", { provider, health });
});

// @desc  The couriers this store can book with (label, capabilities, booking defaults; never a credential)
exports.couriers = asynchandeler(async (req, res) => {
  const items = await courierChoice.connectedCouriers();
  return apiResponse.sendSuccess(res, statusCodes.OK, "Couriers", { items });
});

// @desc  A courier's pickup stores for the Book modal. Same list and cache as the settings route
//        (PS4), but read with courier-delivery:add, and only for an enabled, configured courier.
exports.courierStores = asynchandeler(async (req, res) => {
  const provider = getProvider(req.params.provider);
  if (!provider.capabilities().stores) {
    throw new customError(`Stores are not supported by ${provider.name}`, 422, "ACTION_NOT_SUPPORTED");
  }
  const ctx = await getCourierContext(provider.name);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier stores", await courierStoreList.listStores(provider, ctx));
});

// @desc  H18: shipments that need staff, each with its one reason
exports.attention = asynchandeler(async (req, res) => {
  const { items, nextCursor } = await shipmentQuery.listAttention(req.query);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Needs attention", {
    items: items.map(({ shipment, reason, since, tries }) => ({ ...dto(req, shipment), reason, since: iso(since), tries })),
    nextCursor,
  });
});

const CHECKABLE = shipmentService.SETTLEABLE;
const NOT_CHECKABLE = [{ code: "NOT_CHECKABLE", message: "Only a booking still waiting on Steadfast can be checked." }];

// @desc  "Check again": ask Steadfast now about a booking still waiting on it, even a stalled one.
// It never enqueues a job: the worker and the sweeper own every follow-up.
exports.check = asynchandeler(async (req, res) => {
  const current = await shipmentService.getShipment(req.params.id);
  // A courier that cannot look an invoice up could only re-send (PTH-004): staff resolve it instead
  if (!getProvider(current.provider).capabilities().invoiceLookup) {
    throw new customError("Use Resolve for this booking.", 422, "ACTION_NOT_SUPPORTED");
  }
  if (!CHECKABLE.includes(current.status)) throw notEligible(NOT_CHECKABLE);

  const key = shipmentSync.checkKey(getTenantId(), current._id);
  const slot = await shipmentSync.takeSlot(key);
  if (!slot.ok) throw shipmentSync.tooSoon(slot.retryAt);

  let out;
  try {
    out = await shipmentService.reconcile(current._id, { force: true });
  } catch (err) {
    // A coded error (store paused, courier off) is thrown before Steadfast is asked, so the
    // minute was not spent (F19). Anything else is a bug and keeps the slot.
    if (err instanceof customError) await shipmentSync.releaseSlot(key);
    throw err;
  }

  if (out.leased) {
    // Another run (the booking itself, or a reconcile) is asking right now and owns the outcome
    await shipmentSync.releaseSlot(key);
    return apiResponse.sendSuccess(res, statusCodes.ACCEPTED, "Already being checked", {
      shipment: dto(req, await shipmentService.getShipment(current._id)),
    });
  }

  // A bulk shipment settled here must also leave its batch item's "checking" (F4); never throws
  if (out.shipment) await bulkBooking.recordReconciled(out.shipment);

  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment checked", {
    result: out.result,
    shipment: dto(req, await shipmentService.getShipment(current._id)),
  });
});

// @desc  H11: every shipment of one order, newest first
exports.listByOrder = asynchandeler(async (req, res) => {
  const shipments = await shipmentService.listByOrder(req.params.orderId);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Order shipments", { items: shipments.map((s) => dto(req, s)) });
});

const idOrNull = (id) => (id ? String(id) : null);

// H5 answer: only these fields of a batch leave the server; internal codes are mapped to public ones
const toBatchDto = (batch) => {
  const items = batch.items || [];
  const withStatus = (status) => items.filter((i) => i.status === status);
  const c = batch.counts || {};
  return {
    id: String(batch._id),
    provider: batch.provider ?? "steadfast",
    status: batch.status,
    total: batch.total,
    round: batch.round ?? 0,
    counts: {
      booked: c.booked ?? 0, failed: c.failed ?? 0, skipped: c.skipped ?? 0, pending: c.pending ?? 0, checking: c.checking ?? 0,
    },
    failed: withStatus("failed").map((i) => ({
      orderId: String(i.order),
      invoice: i.invoice ?? null,
      shipmentId: idOrNull(i.shipment),
      code: i.code ? publicErrorCode(i.code) : null,
      message: i.message ?? null,
    })),
    skipped: withStatus("skipped").map((i) => ({ orderId: String(i.order), code: i.code ? publicErrorCode(i.code) : null })),
    checking: withStatus("checking").map((i) => ({ orderId: String(i.order), invoice: i.invoice ?? null, shipmentId: idOrNull(i.shipment) })),
    startedAt: iso(batch.startedAt),
    finishedAt: iso(batch.finishedAt),
    createdAt: iso(batch.createdAt),
  };
};
exports.toBatchDto = toBatchDto;

const auditBatch = (req, action, batch, after) =>
  logAudit({ req, action, entityType: "courier-batch", entityId: batch._id, entityLabel: String(batch._id), after });

// @desc  H4: start a bulk booking. 202 at once: the worker books the chunks
exports.startBulk = asynchandeler(async (req, res) => {
  const { orderIds, provider, options } = req.body;
  const { batch, total, skipped } = await bulkBooking.startBulk(orderIds, { provider, options, actor: actorOf(req) });
  const accepted = batch.items.length;
  auditBatch(req, "CREATE", batch, { total, accepted, round: 0 });
  return apiResponse.sendSuccess(res, statusCodes.ACCEPTED, "Bulk booking started", {
    batchId: String(batch._id), total, accepted, skipped, round: 0,
  });
});

// @desc  H5: one batch's progress
exports.getBatch = asynchandeler(async (req, res) => {
  const batch = await bulkBooking.getBatch(req.params.batchId);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Bulk booking", toBatchDto(batch));
});

// @desc  H6: re-queue the failed items of a finished batch as a new round
exports.retryFailed = asynchandeler(async (req, res) => {
  const { batch, accepted } = await bulkBooking.retryFailed(req.params.batchId, { actor: actorOf(req) });
  auditBatch(req, "UPDATE", batch, { total: accepted, accepted, round: batch.round });
  return apiResponse.sendSuccess(res, statusCodes.ACCEPTED, "Retrying the failed orders", {
    batchId: String(batch._id), total: accepted, accepted, skipped: [], round: batch.round,
  });
});

// @desc  H14: record a cancel request (local only; the seller cancels in the Steadfast portal)
exports.cancelRequest = asynchandeler(async (req, res) => {
  const { shipment, instructions } = await courierReturn.requestCancel(req.params.id, { actor: actorOf(req), reason: req.body.reason });
  logAudit({
    req,
    action: "CREATE",
    entityType: "courier-cancel-request",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    after: { shipmentId: String(shipment._id), reasonLength: req.body.reason.length },
  });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Cancel request recorded", { shipment: dto(req, shipment), instructions });
});

// @desc  H15: ask Steadfast to bring an undelivered parcel back
exports.recall = asynchandeler(async (req, res) => {
  const { shipment, outcome } = await courierReturn.requestRecall(req.params.id, { actor: actorOf(req), reason: req.body.reason });
  logAudit({
    req,
    action: "CREATE",
    entityType: "courier-recall",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    after: { shipmentId: String(shipment._id), outcome, reasonLength: req.body.reason.length },
  });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Recall requested", { shipment: dto(req, shipment), outcome });
});

// @desc  H17: the returns list in its four tabs, with the tab counts
exports.returns = asynchandeler(async (req, res) => {
  const { items, nextCursor, counts } = await courierReturn.listReturns(req.query);
  // One read per page (F4): a parcel whose order was deleted can only be closed with nothingBack
  const orderIds = items.map(({ shipment }) => shipment.order).filter(Boolean);
  const live = new Set((await Order.find({ _id: { $in: orderIds } }).select("_id").lean()).map((o) => String(o._id)));
  return apiResponse.sendSuccess(res, statusCodes.OK, "Returns", {
    items: items.map(({ shipment, type, stage }) => ({ ...dto(req, shipment, { orderDeleted: !live.has(String(shipment.order)) }), type, stage })),
    nextCursor,
    counts,
  });
});

// @desc  H16: staff confirm what came back; the units go back to stock once
exports.receive = asynchandeler(async (req, res) => {
  const nothingBack = req.body.nothingBack === true;
  const { shipment, received, units } = await courierReturn.receiveReturn(req.params.id, {
    lines: req.body.lines,
    note: req.body.note,
    nothingBack,
    actor: actorOf(req),
  });
  logAudit({
    req,
    // A close with nothing back is a stock decision of zero units, so it is filed with stock adjustments
    action: nothingBack ? "STOCK_ADJUST" : "CREATE",
    entityType: "courier-return",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    after: nothingBack ? { shipmentId: String(shipment._id), units: 0, nothingBack: true } : { shipmentId: String(shipment._id), units },
  });
  const message = nothingBack ? "Return closed. Nothing was added to stock." : "Returned items added to stock";
  return apiResponse.sendSuccess(res, statusCodes.OK, message, { shipment: dto(req, shipment), received, units });
});
