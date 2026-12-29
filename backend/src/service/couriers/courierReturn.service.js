// H14 cancel request, H15 recall, and the nightly syncs of recalls, Steadfast cancel requests and
// adopted tracking codes. Steadfast has no cancel API (ADR-004), so a cancel request is only a
// local note plus the portal instructions. A recall is claimed locally before Steadfast is asked
// (F18), so two clicks make one call. Runs inside a tenant; nothing here logs a body, a key or an
// error object.
const mongoose = require("mongoose");
const Order = require("../../models/order.model");
const CourierReturn = require("../../models/courierReturn.model");
const Shipment = require("../../models/shipment.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const { customError } = require("../../lib/CustomError");
const { withData, notEligible } = require("./courierErrors");
const { isRecallable, isReceivable, RECALLABLE, returnStageOf } = require("./shipmentDto");
const { listProviders, getProvider } = require("./providers");
const { receivedQuantities, keyOf } = require("../returnedStock.service");
const { restoreStock, refreshCatalogue } = require("../onlinePayment.service");
const { dateRangeMatch } = require("../../utils/dateRange.util");
const integrationState = require("./courierIntegrationState.service");
const shipmentService = require("./shipment.service");

const PROVIDER = "steadfast";
const PORTAL_URL = "https://steadfast.com.bd/login";
const PORTAL_PHONE = "09678045045";
const DUPLICATE_KEY = 11000;
const RETURN_STATUSES = ["pending", "approved", "processing", "completed", "cancelled"];
// An open request of Steadfast's own: anything not settled by Steadfast or closed by us
const SETTLED_CANCEL = ["approved", "rejected", "closed"];
const TRACKING_STATES = ["in_review", "delivery_processing"];

const NOT_CANCELLABLE = { code: "NOT_CANCELLABLE", message: "Only a booked parcel that is not picked up yet can be cancelled." };
const ALREADY_REQUESTED = { code: "CANCEL_ALREADY_REQUESTED", message: "A cancel request is already recorded." };
const NOT_RECALLABLE = { code: "NOT_RECALLABLE", message: "Only an undelivered parcel with no open request can be recalled." };
const NOT_RECEIVABLE = { code: "NOT_RECEIVABLE", message: "This parcel is not on its way back yet." };
const HANDLED_BEFORE_SWITCH = {
  code: "NOT_RECEIVABLE",
  message: "This parcel was already finished before the switch to the new courier screens; its return was handled there.",
};
const NOTHING_RECEIVED = { code: "NOTHING_RECEIVED", message: "Enter at least one item that came back." };
const ORDER_DELETED = { code: "ORDER_DELETED", message: "This order was deleted, so there is nothing to put back in stock." };
const RECEIVE_MESSAGE = "This parcel can't be received.";
const CANCEL_MESSAGE = "This parcel can't be cancel-requested.";
const RECALL_MESSAGE = "This parcel can't be recalled.";

// The cancel request (H14), the recall (H15) and the nightly syncs are Steadfast's: Pathao has no
// cancel or return API (PFR-RT2: staff get portal instructions only), so another courier's shipment
// is refused before anything is claimed or asked. The returns list (H17) and the stock-in (H16)
// serve every courier. A shipment with no provider is an old Steadfast one.
const otherCourier = (shipment) => Boolean(shipment?.provider) && shipment.provider !== PROVIDER;
const notSupported = (what) => new customError(`${what} is not supported for this courier.`, 422, "ACTION_NOT_SUPPORTED");

const actorOf = (actor) => (actor ? { userId: actor.id ?? null, name: actor.name ?? null } : null);
const notFound = () => new customError("Shipment not found", 404);

// The unique {shipment, dedupeKey} index makes a replay a no-op. True when a row was added.
const addEvent = async (shipment, doc) => {
  try {
    await ShipmentEvent.create({ shipment: shipment._id, order: shipment.order, ...doc });
    return true;
  } catch (err) {
    if (err?.code === DUPLICATE_KEY) return false;
    throw err;
  }
};

/**
 * H14: records that staff asked for a cancel. Only a booked parcel with no earlier request.
 * No call to Steadfast: the seller finishes it in the Steadfast portal.
 */
const requestCancel = async (id, { actor, reason = "", now = () => new Date() } = {}) => {
  const current = await Shipment.findById(id).lean();
  if (!current) throw notFound();
  if (otherCourier(current)) throw notSupported("A cancel request");
  const refuse = (s) => {
    if (s.status !== "booked") return notEligible([NOT_CANCELLABLE], CANCEL_MESSAGE);
    if (s.cancelRequest) return notEligible([ALREADY_REQUESTED], CANCEL_MESSAGE);
    return null;
  };
  const early = refuse(current);
  if (early) throw early;

  const at = now();
  const done = await Shipment.updateOne(
    { _id: current._id, status: "booked", cancelRequest: null },
    { $set: { cancelRequest: { at, by: actor?.id ?? null, reason } } },
  );
  if (!done.matchedCount) {
    // A parallel click or a status change got there first: say which rule now applies
    const latest = await Shipment.findById(id).lean();
    throw (latest && refuse(latest)) || notEligible([NOT_CANCELLABLE], CANCEL_MESSAGE);
  }

  await addEvent(current, {
    type: "cancel_requested",
    source: "staff",
    status: "booked",
    text: "Cancel request recorded. Cancel the parcel in the Steadfast portal.",
    occurredAt: at,
    dedupeKey: `cancel-requested:${at.getTime()}`,
    actor: actorOf(actor),
  });
  const shipment = await Shipment.findById(current._id).populate("createdBy", "name").lean();
  await shipmentService.notify(shipment);
  return { shipment, instructions: { portalUrl: PORTAL_URL, phone: PORTAL_PHONE } };
};

// Errors that prove Steadfast did not take the recall: the client's account stops (401, 403, the
// key lockout, a suspension) and its checks before any HTTP (no keys, bad input). Keep in step with
// ACCOUNT_CODES in shipmentSync.service.js: a new account code added there belongs here too.
const RELEASE_CODES = [
  "COURIER_AUTH_FAILED", "COURIER_ACCOUNT_RESTRICTED", "COURIER_RATE_LIMITED", "COURIER_SUSPENDED",
  "COURIER_NOT_CONFIGURED", "COURIER_VALIDATION_FAILED",
];

// Gives the claim back, but only the one this run made
const releaseClaim = (shipmentId, at) =>
  Shipment.updateOne({ _id: shipmentId, "returnRequest.externalId": null, "returnRequest.at": at }, { $set: { returnRequest: null } });

/**
 * H15: asks Steadfast to bring an undelivered parcel back. The request is claimed locally first,
 * so only one of two parallel calls reaches Steadfast. A refusal or an account error gives the
 * claim back; an unconfirmed answer (timeout, 5xx, or any other error once the call started) keeps
 * it, and the nightly returns-sync links it.
 */
const requestRecall = async (id, { actor, reason = "", now = () => new Date() } = {}) => {
  const current = await Shipment.findById(id).lean();
  if (!current) throw notFound();
  if (otherCourier(current)) throw notSupported("A return request");
  if (!current.active || !isRecallable(current)) throw notEligible([NOT_RECALLABLE], RECALL_MESSAGE);

  // A paused or failed store is told so before anything is claimed
  const { ctx, provider } = await shipmentService.loadContext();
  await integrationState.assertCanCall(PROVIDER);

  const at = now();
  const claimed = await Shipment.updateOne(
    { _id: current._id, active: true, status: { $in: RECALLABLE }, returnRequest: null, returnProgress: null },
    { $set: { returnRequest: { externalId: null, status: "pending", reason, at, by: actor?.id ?? null } } },
  );
  if (!claimed.matchedCount) throw notEligible([NOT_RECALLABLE], RECALL_MESSAGE);

  // Built before the call, so a throw here (nothing sent yet) gives the claim back. The provider
  // builds its HTTP client inside requestReturn; the Steadfast client's only throw at construction
  // is the coded COURIER_NOT_CONFIGURED, which RELEASE_CODES releases.
  let pctx;
  try {
    pctx = shipmentService.providerCtx(ctx, current._id);
  } catch (err) {
    await releaseClaim(current._id, at);
    throw err;
  }

  let result;
  try {
    result = await provider.requestReturn(pctx, { consignmentId: current.consignmentId }, reason || undefined);
  } catch (err) {
    // A definite "no" (an account stop, or a check before any HTTP) gives the claim back. Anything
    // else may have reached Steadfast, so it is kept like an unconfirmed answer: sending the recall
    // again could make a second request, and the nightly returns-sync links the first.
    if (RELEASE_CODES.includes(err?.code)) {
      await releaseClaim(current._id, at);
      throw err;
    }
    console.warn(`[Courier:recall] unconfirmed after a provider error shipment=${current._id}`);
    result = { outcome: "unknown" };
  }

  if (result.outcome === "refused") {
    await releaseClaim(current._id, at);
    throw withData(new customError("Steadfast can't recall this parcel.", 422, "RECALL_NOT_ALLOWED"), { reason: result.reason });
  }

  const requested = result.outcome === "requested";
  if (requested) {
    const status = RETURN_STATUSES.includes(result.status) ? result.status : "pending";
    await Shipment.updateOne(
      { _id: current._id, "returnRequest.at": at },
      { $set: { "returnRequest.externalId": result.externalId, "returnRequest.status": status } },
    );
  }
  await addEvent(current, {
    type: "return_requested",
    source: "staff",
    status: current.status,
    text: requested ? "Recall requested" : "Recall sent; Steadfast did not confirm",
    occurredAt: at,
    dedupeKey: `return-requested:${at.getTime()}`,
    actor: actorOf(actor),
  });
  const shipment = await Shipment.findById(current._id).populate("createdBy", "name").lean();
  await shipmentService.notify(shipment);
  return { shipment, outcome: requested ? "requested" : "unconfirmed" };
};

// ---- H17 returns list ------------------------------------------------------------------------

const RECEIVED = /_return_received$/;

// Couriers whose returns are events (Pathao): their providerStatus values that mean "coming back"
// and "arrived". Every other courier's return is told by its status, as Steadfast's.
const eventReturnCouriers = () => listProviders()
  .map((name) => ({ name, values: getProvider(name).returnStatusValues() }))
  .filter((c) => c.values);
const EVENT_COURIERS = eventReturnCouriers();
const EVENT_NAMES = EVENT_COURIERS.map((c) => c.name);
const statusCourier = { provider: { $nin: EVENT_NAMES } };

// An event courier's parcel back at the merchant: its return stage, or the event that says so
const eventArrived = (c) => ({
  provider: c.name,
  $or: [{ "returnProgress.stage": "received" }, { providerStatus: { $in: c.values.received } }],
});
// On its way back: flagged by the worker, in a return stage short of received, or last heard as a
// return event. A plain cancel (pickup-cancelled) is none of these, so it never shows up.
const eventComingBack = (c) => ({
  provider: c.name,
  "returnProgress.stage": { $ne: "received" },
  providerStatus: { $nin: c.values.received },
  $or: [
    { "flags.awaitsReturn": true },
    { "returnProgress.stage": { $in: ["created", "in_transit", "processing"] } },
    { providerStatus: { $in: c.values.comingBack } },
  ],
});

// The one definition of the four return tabs. H7's `returning` (= coming-back) and `returned`
// (= received) reuse it, so no filter exists twice.
const TAB_MATCH = {
  recalls: { returnRequest: { $ne: null } },
  "coming-back": {
    returnReceivedAt: null,
    importedFinal: { $ne: true },
    $or: [
      { ...statusCourier, status: { $in: ["cancelled", "partially_delivered"] }, "returnProgress.providerStatus": { $not: RECEIVED } },
      { "returnRequest.status": { $in: ["approved", "processing"] } },
      ...EVENT_COURIERS.map(eventComingBack),
    ],
  },
  "to-receive": {
    returnReceivedAt: null,
    importedFinal: { $ne: true },
    $or: [
      { "returnProgress.providerStatus": RECEIVED },
      { "returnRequest.status": "completed" },
      ...EVENT_COURIERS.map(eventArrived),
    ],
  },
  received: { returnReceivedAt: { $ne: null } },
};
const TABS = Object.keys(TAB_MATCH);

// recall, partial, exchange (Pathao: the exchanged item comes back) or cancelled (a return)
const typeOf = (s) => {
  if (s.returnRequest) return "recall";
  if (s.status === "partially_delivered" || s.returnProgress?.returnType === "partial-delivery") return "partial";
  if (s.flags?.exchange || s.returnProgress?.returnType === "exchange") return "exchange";
  return "cancelled";
};
// Where the parcel is on its way back; "requested" is a recall Steadfast has not taken up yet
const stageOf = (s) => {
  if (s.returnReceivedAt) return "received";
  if (returnStageOf(s) === "received" || RECEIVED.test(s.returnProgress?.providerStatus ?? "") || s.returnRequest?.status === "completed") {
    return "to-receive";
  }
  if (isReceivable(s) || ["approved", "processing"].includes(s.returnRequest?.status)) return "coming-back";
  return "requested";
};

/**
 * H17: one tab of the returns list, newest first (keyset on _id), plus the four tab counts over the
 * same date range. Returns { items: [{ shipment, type, stage }], nextCursor, counts }.
 */
const listReturns = async ({ tab = "to-receive", from, to, cursor, limit = 25, provider = null } = {}) => {
  const range = dateRangeMatch({ from, to });
  // Every courier's returns; `provider` narrows to one
  const scoped = (match) => ({ $and: [...(provider ? [{ provider }] : []), match, ...(range ? [{ createdAt: range }] : [])] });
  const clauses = [scoped(TAB_MATCH[tab]), ...(cursor ? [{ _id: { $lt: new mongoose.Types.ObjectId(String(cursor)) } }] : [])];
  const [rows, ...totals] = await Promise.all([
    Shipment.find({ $and: clauses }).sort({ _id: -1 }).limit(limit + 1).populate("createdBy", "name").lean(),
    ...TABS.map((t) => Shipment.countDocuments(scoped(TAB_MATCH[t]))),
  ]);
  const items = rows.slice(0, limit);
  return {
    items: items.map((shipment) => ({ shipment, type: typeOf(shipment), stage: stageOf(shipment) })),
    nextCursor: rows.length > limit ? String(items[items.length - 1]._id) : null,
    counts: Object.fromEntries(TABS.map((t, i) => [t, totals[i]])),
  };
};

// ---- H16 receive (stock-in) --------------------------------------------------------------------

const alreadyReceived = () => new customError("This return is already received.", 409, "ALREADY_RECEIVED");
const objectIdOf = (id) => (id ? new mongoose.Types.ObjectId(String(id)) : null);
const lineRef = (productId, variantId) => ({ productId: String(productId), variantId: variantId ? String(variantId) : null });

// What each order line shipped, less what earlier returns of the order already gave back
const shippedLines = async (order) => {
  const left = await receivedQuantities(order._id);
  const lines = new Map();
  for (const item of order.items ?? []) {
    const key = keyOf(item.product, item.variant);
    const line = lines.get(key) ?? { product: item.product?._id ?? item.product, variant: item.variant?._id ?? item.variant ?? null, name: item.name, quantity: 0 };
    line.quantity += item.quantity || 0;
    lines.set(key, line);
  }
  for (const [key, line] of lines) line.quantity = Math.max(0, line.quantity - (left.get(key) ?? 0));
  return lines;
};

// The request's lines, merged by (product, variant) and checked against the order's own lines.
// Every problem is reported at once, each with the line it belongs to (F21).
const checkLines = (requested, shipped) => {
  const merged = new Map();
  const reasons = [];
  for (const line of requested) {
    const productId = String(objectIdOf(line.productId));
    const variantId = line.variantId ? String(objectIdOf(line.variantId)) : null;
    const key = keyOf(productId, variantId);
    if (!shipped.has(key)) {
      reasons.push({ code: "UNKNOWN_LINE", message: "This item is not on the order.", ...lineRef(productId, variantId) });
      continue;
    }
    merged.set(key, { key, productId, variantId, quantity: (merged.get(key)?.quantity ?? 0) + line.quantity });
  }
  for (const line of merged.values()) {
    const max = shipped.get(line.key).quantity;
    if (line.quantity > max) {
      reasons.push({
        code: "QUANTITY_EXCEEDS_SHIPPED",
        message: `${shipped.get(line.key).name || "This item"}: at most ${max}.`,
        ...lineRef(line.productId, line.variantId),
      });
    }
  }
  if (reasons.length) throw notEligible(reasons, RECEIVE_MESSAGE);
  // Fixed order (product, variant) so two receives never take their locks the other way round
  return [...merged.values()].sort((a, b) => (a.productId + (a.variantId ?? "")).localeCompare(b.productId + (b.variantId ?? "")));
};

/**
 * H16 with nothingBack (N7): nothing usable came back (lost, destroyed) or the order was deleted.
 * The parcel is stamped received with the reason in its timeline, so it leaves "To receive"; no
 * CourierReturn row, no stock and no order write. The caller writes the audit entry.
 */
const closeWithNothingBack = async (current, { note, actor, at }) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const claimed = await Shipment.updateOne({ _id: current._id, returnReceivedAt: null }, { $set: { returnReceivedAt: at } }, { session });
      if (!claimed.matchedCount) throw alreadyReceived();
      await ShipmentEvent.create(
        [{
          shipment: current._id,
          order: current.order,
          type: "return_received",
          source: "staff",
          status: current.status,
          text: `Closed with nothing put back in stock: ${String(note ?? "").slice(0, 500)}`.slice(0, 500),
          occurredAt: at,
          dedupeKey: "return-received",
          actor: actorOf(actor),
        }],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  const shipment = await Shipment.findById(current._id).populate("createdBy", "name").lean();
  await shipmentService.notify(shipment);
  return { shipment, units: 0, received: [] };
};

/**
 * H16: staff confirm what came back. In one transaction the shipment is stamped (so only one of two
 * parallel receives wins), the CourierReturn rows are written and the stock goes back. It never
 * writes orderStatus (Q4). An order cancelled earlier already gave all its stock back, so then
 * nothing is added and no row is written: the unit is not counted twice.
 * Returns { shipment, received: [{ productId, variantId, quantity }] }.
 */
const receiveReturn = async (id, { lines, note = "", nothingBack = false, actor, now = () => new Date() } = {}) => {
  const current = await Shipment.findById(id).lean();
  if (!current) throw notFound();
  if (current.returnReceivedAt) throw alreadyReceived();
  if (current.importedFinal) throw notEligible([HANDLED_BEFORE_SWITCH], RECEIVE_MESSAGE);
  if (!isReceivable(current)) throw notEligible([NOT_RECEIVABLE], RECEIVE_MESSAGE);
  if (nothingBack) return closeWithNothingBack(current, { note, actor, at: now() });
  const order = await Order.findById(current.order).lean();
  // deleteOrder already gave the stock back; the parcel can still be closed with nothingBack (F5)
  if (!order) throw notEligible([ORDER_DELETED], RECEIVE_MESSAGE);

  const checked = checkLines(lines, await shippedLines(order));
  const toStock = checked.filter((l) => l.quantity > 0);
  // This read only shapes the checks; whether stock goes back is decided inside the transaction.
  // An all-zero receive would stamp the parcel for good and put nothing back (M1). A cancelled
  // order already gave all its stock back, so there a zero receive only records the parcel.
  if (order.orderStatus !== "Cancelled" && toStock.length === 0) throw notEligible([NOTHING_RECEIVED], RECEIVE_MESSAGE);
  const units = toStock.reduce((sum, l) => sum + l.quantity, 0);
  const at = now();
  const type = typeOf(current);
  const reason = current.returnRequest?.status === "completed"
    ? "return_request"
    : { partial: "partial_delivery", exchange: "exchange_return" }[type] ?? "cancelled_return";

  let stockBack = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const claimed = await Shipment.updateOne({ _id: current._id, returnReceivedAt: null }, { $set: { returnReceivedAt: at } }, { session });
      if (!claimed.matchedCount) throw alreadyReceived();
      // Writing the order takes its lock until commit, so a staff cancel (changeOrderStatus claims
      // Cancelled with a conditional write) lands wholly before or after this transaction: before,
      // nothing matches here and no stock is added; after, its net already counts these rows.
      const live = await Order.updateOne({ _id: current.order, orderStatus: { $ne: "Cancelled" } }, { $set: { "courier.updatedAt": at } }, { session });
      stockBack = live.matchedCount > 0;
      if (stockBack && toStock.length) {
        await CourierReturn.insertMany(
          toStock.map((l) => ({
            orderId: order._id,
            product: objectIdOf(l.productId),
            variant: objectIdOf(l.variantId),
            receivedQuantity: l.quantity,
            courierName: current.provider || PROVIDER,
            shipment: current._id,
            reason,
            receivedBy: actor?.id ?? null,
            receivedAt: at,
          })),
          { session },
        );
        await restoreStock(toStock.map((l) => ({ product: l.productId, variant: l.variantId, quantity: l.quantity })), { session });
      }
      await ShipmentEvent.create(
        [{
          shipment: current._id,
          order: current.order,
          type: "return_received",
          source: "staff",
          status: current.status,
          text: `Returned items received: ${units} units${note ? `. Note: ${note}` : ""}`.slice(0, 500),
          occurredAt: at,
          dedupeKey: "return-received",
          actor: actorOf(actor),
        }],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  if (stockBack && toStock.length) await refreshCatalogue();
  const shipment = await Shipment.findById(current._id).populate("createdBy", "name").lean();
  await shipmentService.notify(shipment);
  return {
    shipment,
    units,
    received: stockBack ? toStock.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity })) : [],
  };
};

// Our shipment for one row of /get_return_requests: by request id, else consignment id, else invoice
const findForReturn = async (row) => {
  let shipment = null;
  if (row.externalId) shipment = await Shipment.findOne({ provider: PROVIDER, "returnRequest.externalId": row.externalId }).lean();
  if (!shipment && row.consignmentId) shipment = await Shipment.findOne({ provider: PROVIDER, consignmentId: row.consignmentId }).lean();
  if (!shipment && row.invoice) shipment = await Shipment.findOne({ provider: PROVIDER, invoice: row.invoice }).lean();
  return shipment;
};

// One row's change, or null when nothing differs. A shipment with no request of ours (started in
// the Steadfast portal) takes the whole subdoc: a dotted $set on null is rejected by Mongo.
const applyReturnRow = async (shipment, row, at) => {
  const status = RETURN_STATUSES.includes(row.status) ? row.status : null;
  const current = shipment.returnRequest;
  if (!current) {
    if (!status) return null;
    return Shipment.findOneAndUpdate(
      { _id: shipment._id, returnRequest: null },
      { $set: { returnRequest: { externalId: row.externalId ?? null, status, reason: row.reason ?? null, at: row.updatedAt ?? at, syncedAt: at } } },
      { new: true },
    ).lean();
  }
  const $set = {};
  if (row.externalId && current.externalId !== row.externalId) $set["returnRequest.externalId"] = row.externalId;
  if (status && current.status !== status) $set["returnRequest.status"] = status;
  if (!Object.keys($set).length) return null;
  $set["returnRequest.syncedAt"] = at;
  return Shipment.findOneAndUpdate({ _id: shipment._id, returnRequest: { $ne: null } }, { $set }, { new: true }).lean();
};

/**
 * Nightly: reads Steadfast's return requests (10 per page) and brings our recalls up to date.
 * Returns { seen, updated }. A failed read throws, so the job retries.
 */
const syncReturnRequests = async ({ now = () => new Date(), maxPages = 10 } = {}) => {
  const { ctx, provider } = await shipmentService.loadContext();
  await integrationState.assertCanCall(PROVIDER);
  const pctx = shipmentService.providerCtx(ctx);
  let seen = 0;
  let updated = 0;
  for (let page = 1; page <= maxPages; page += 1) {
    const { items, hasMore } = await provider.listReturns(pctx, { page });
    if (page === 1) await shipmentService.recordProviderSuccess();
    for (const row of items) {
      seen += 1;
      const shipment = await findForReturn(row);
      if (!shipment) continue;
      const at = now();
      const next = await applyReturnRow(shipment, row, at);
      if (!next) continue;
      updated += 1;
      if (next.returnRequest.status !== shipment.returnRequest?.status) {
        await addEvent(next, {
          type: "return_status",
          source: "poll",
          text: `Recall ${next.returnRequest.status}`,
          occurredAt: row.updatedAt ?? at,
          dedupeKey: `return-status:${next.returnRequest.externalId ?? next.consignmentId}:${next.returnRequest.status}`,
        });
      }
      await shipmentService.notify(next);
    }
    if (!hasMore) break;
  }
  return { seen, updated };
};

// Statuses that end a request for good: Steadfast's verdict, or our close of a request it stopped
// listing. The same request never moves out of them (F13); only a new request id starts over.
const FINAL_CANCEL_VERIFY = ["approved", "rejected", "closed"];
const idOrNull = (value) => (value === null || value === undefined || value === "" ? null : String(value));

/**
 * The one merge rule for a Steadfast cancel request, used by the nightly listing and the webhook
 * (F13). Pure. `row`: {externalId, reasonId, reason, note, verifyStatus, requestedAt}, any of them
 * null. `fallbackId` names a first request that came without an id (a webhook stores its event id).
 * - The same request (same id, a row without an id, or a stored webhook-made id, which is never
 *   numeric like Steadfast's) keeps every stored field the row does not carry, and its
 *   approved / rejected / closed status.
 * - A different request id starts over: its own fields, its status or "pending".
 */
const mergeCancelRequest = (current, row, at, { fallbackId = null } = {}) => {
  const rowId = idOrNull(row.externalId);
  const currentId = idOrNull(current?.externalId);
  const same = Boolean(current) && (rowId === null || rowId === currentId || !/^\d+$/.test(currentId ?? ""));
  const keep = (name) => (same ? current[name] ?? null : null);
  const settled = same && FINAL_CANCEL_VERIFY.includes(current.verifyStatus);
  return {
    externalId: rowId ?? currentId ?? idOrNull(fallbackId),
    reasonId: idOrNull(row.reasonId) ?? keep("reasonId"),
    reason: row.reason ?? keep("reason"),
    note: row.note ?? keep("note"),
    verifyStatus: settled ? current.verifyStatus : row.verifyStatus ?? keep("verifyStatus") ?? "pending",
    requestedAt: (same && current.requestedAt) || row.requestedAt || at,
    syncedAt: at,
  };
};

// A request of Steadfast's own for a shipment, from the nightly listing. Merges with what a webhook
// stored (mergeCancelRequest).
const upsertCancelRequest = async (shipment, row, at) => {
  const next = mergeCancelRequest(shipment.providerCancelRequest, row, at);
  const updated = await Shipment.findOneAndUpdate({ _id: shipment._id }, { $set: { providerCancelRequest: next } }, { new: true }).lean();
  await addEvent(updated, {
    type: "provider_cancel_request",
    source: "poll",
    text: "Steadfast cancel request received",
    occurredAt: row.requestedAt ?? at,
    dedupeKey: `provider-cancel:${row.externalId}`,
  });
  return updated;
};

const syncCancelRequests = async (ctx, provider, { now, maxPages }) => {
  const pctx = shipmentService.providerCtx(ctx);
  const ids = new Set();
  const consignments = new Set();
  let matched = 0;
  let complete = false;
  for (let page = 1; page <= maxPages; page += 1) {
    const { items, lastPage } = await provider.listCancelRequests(pctx, { page });
    if (page === 1) await shipmentService.recordProviderSuccess();
    for (const row of items) {
      ids.add(row.externalId);
      if (row.consignmentId) consignments.add(row.consignmentId);
      let shipment = row.consignmentId ? await Shipment.findOne({ provider: PROVIDER, consignmentId: row.consignmentId }).lean() : null;
      if (!shipment) shipment = await Shipment.findOne({ provider: PROVIDER, "providerCancelRequest.externalId": row.externalId }).lean();
      if (!shipment) continue;
      matched += 1;
      const updated = await upsertCancelRequest(shipment, row, now());
      await shipmentService.notify(updated);
    }
    if (page >= lastPage) {
      complete = true;
      break;
    }
  }

  // Only a listing read to its last page can say a request is gone (F19)
  let closed = 0;
  if (complete) {
    const open = await Shipment.find({
      provider: PROVIDER,
      "providerCancelRequest.externalId": { $type: "string" },
      "providerCancelRequest.verifyStatus": { $nin: SETTLED_CANCEL },
    }).lean();
    for (const s of open) {
      if (ids.has(s.providerCancelRequest.externalId) || (s.consignmentId && consignments.has(s.consignmentId))) continue;
      const at = now();
      const res = await Shipment.updateOne(
        { _id: s._id, "providerCancelRequest.externalId": s.providerCancelRequest.externalId, "providerCancelRequest.verifyStatus": { $nin: SETTLED_CANCEL } },
        { $set: { "providerCancelRequest.verifyStatus": "closed", "providerCancelRequest.syncedAt": at } },
      );
      if (!res.modifiedCount) continue;
      closed += 1;
      await addEvent(s, {
        type: "provider_cancel_request",
        source: "poll",
        text: "Steadfast cancel request closed",
        occurredAt: at,
        dedupeKey: `provider-cancel-closed:${s.providerCancelRequest.externalId}:${at.getTime()}`,
      });
      await shipmentService.notify({ ...s, providerCancelRequest: { ...s.providerCancelRequest, verifyStatus: "closed" } });
    }
  }
  return { cancelRequests: matched, closed };
};

// Adopted shipments have no tracking code until Steadfast lists them (Sprint 2 Ruling). The order
// keeps a code it already shows (FR-TR-7).
const syncTrackingCodes = async (ctx, provider, { maxPages }) => {
  const pctx = shipmentService.providerCtx(ctx);
  let filled = 0;
  for (const state of TRACKING_STATES) {
    for (let page = 1; page <= maxPages; page += 1) {
      const { items, lastPage } = await provider.listParcels(pctx, state, { page });
      for (const row of items) {
        if (!row.trackingCode) continue;
        const shipment = await Shipment.findOneAndUpdate(
          { provider: PROVIDER, consignmentId: row.consignmentId, trackingCode: null },
          { $set: { trackingCode: row.trackingCode } },
          { new: true },
        ).lean();
        if (!shipment) continue;
        filled += 1;
        await Order.updateOne({ _id: shipment.order, "courier.trackingId": null }, { $set: { "courier.trackingId": row.trackingCode } });
        await shipmentService.notify(shipment);
      }
      if (page >= lastPage) break;
    }
  }
  return filled;
};

/**
 * Nightly: Steadfast's own cancel requests, then the missing tracking codes.
 * Returns { cancelRequests, closed, trackingCodes }. A failed read throws, so the job retries.
 */
const syncParcelStates = async ({ now = () => new Date(), maxPages = 5 } = {}) => {
  const { ctx, provider } = await shipmentService.loadContext();
  await integrationState.assertCanCall(PROVIDER);
  const { cancelRequests, closed } = await syncCancelRequests(ctx, provider, { now, maxPages });
  const trackingCodes = await syncTrackingCodes(ctx, provider, { maxPages });
  return { cancelRequests, closed, trackingCodes };
};

module.exports = {
  PORTAL_URL, PORTAL_PHONE, TAB_MATCH, requestCancel, requestRecall, syncReturnRequests, syncParcelStates,
  listReturns, receiveReturn, receivedQuantities, mergeCancelRequest,
};
