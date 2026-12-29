// What each stored Pathao webhook event does (PTH-007: for Pathao the webhook is the status
// source). Runs in the courier worker, inside the event's tenant; nothing here trusts a tenant id
// from the body, makes a Pathao call, or logs a body, a value or an error object.
//
//  - An order event finds its shipment by consignment id. Only when none has it, an open booking
//    (booking / unknown_booking) with this merchant_order_id (our invoice) is finished as booked
//    through finalizeBooked, the same conditional path every other settle uses: a webhook never
//    creates a shipment and never books anything.
//  - Status moves only up the PTH-007 rank (shouldApply): an older or out-of-order event never
//    moves a shipment back. The write is conditional on the rank and time it was decided from.
//  - Money: delivery_fee is kept by event time (an older fee never wins); collected_amount only
//    with the status it came with.
//  - store.* events clear the tenant's cached Pathao store list.

const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const { getProvider } = require("./providers");
const { mapEvent, shouldApply } = require("./providers/pathao/pathaoStatus");
const shipmentService = require("./shipment.service");
const { applyAutoStatus } = require("./courierOrderStatus");
const { currentRank } = require("./shipmentSync.service");

const PROVIDER = "pathao";
const DUPLICATE_KEY = 11000;
const MAX_TEXT = 500;
const OPEN = ["booking", "unknown_booking"];
// Statuses a webhook never moves: an open booking is settled only through finalizeBooked, a
// failed one belongs to staff
const UNMOVABLE = ["booking", "unknown_booking", "failed"];
// collected_amount is the COD Pathao collected only on these (events.md); on the return events it
// is not documented as such (U19), so it is not stored from them
const COD_EVENTS = ["order.delivered", "order.partial-delivery", "order.paid-return", "order.exchanged"];
// A shipment mid-booking (a live lease) is retried later: its own run settles it first
const DEFER_MS = 60000;
const MAX_DEFERRALS = 10;

// Portal names (events.md) for the timeline
const EVENT_NAMES = Object.freeze({
  "order.created": "Order created",
  "order.updated": "Order updated",
  "order.pickup-requested": "Pickup requested",
  "order.assigned-for-pickup": "Assigned for pickup",
  "order.picked": "Picked up",
  "order.pickup-failed": "Pickup failed",
  "order.pickup-cancelled": "Pickup cancelled",
  "order.at-the-sorting-hub": "At the sorting hub",
  "order.in-transit": "In transit",
  "order.received-at-last-mile-hub": "Received at last mile hub",
  "order.assigned-for-delivery": "Assigned for delivery",
  "order.delivered": "Delivered",
  "order.partial-delivery": "Partial delivery",
  "order.returned": "Returned",
  "order.delivery-failed": "Delivery failed",
  "order.on-hold": "On hold",
  "order.paid": "Payment invoice",
  "order.paid-return": "Paid return",
  "order.exchanged": "Exchanged",
  "order.return-id-created": "Return id created",
  "order.return-in-transit": "Return in transit",
  "order.returned-to-merchant": "Returned to merchant",
});

const cut = (text) => String(text).slice(0, MAX_TEXT);
const ms = (d) => new Date(d).getTime();
const label = (event) => EVENT_NAMES[event] ?? event;
const reasonText = (p) => (p.reason ? ` — ${p.reason}` : "");

class DeferredWebhook extends Error {}

const addEvent = async (shipment, doc) => {
  try {
    await ShipmentEvent.create({ shipment: shipment._id, order: shipment.order, source: "webhook", ...doc, text: cut(doc.text) });
    return true;
  } catch (err) {
    if (err?.code === DUPLICATE_KEY) return false;
    throw err;
  }
};

const eventKey = (event) => `webhook:${event._id}`;

// ---------- matching ----------

const byConsignment = (cid) => (cid ? Shipment.findOne({ provider: PROVIDER, consignmentId: cid }).lean() : null);

// The store must agree when both sides know it: a merchant_order_id is ours only for our store
const storeAgrees = (shipment, p) => !shipment.storeId || p.storeId == null || String(p.storeId) === String(shipment.storeId);

const openBooking = async (p) => {
  if (!p.merchantOrderId) return null;
  const shipment = await Shipment.findOne({ provider: PROVIDER, invoice: p.merchantOrderId, status: { $in: OPEN } }).lean();
  return shipment && storeAgrees(shipment, p) ? shipment : null;
};

const leaseLive = (shipment, at) => Boolean(shipment.reconcile?.leaseUntil && ms(shipment.reconcile.leaseUntil) > ms(at));

// A consignment Pathao made for one of our invoices that no shipment holds, while the invoice's
// shipment is settled without it (booked with another consignment: a "book again" after the first
// was created late; or failed). Nothing is booked or created; staff are told to check it.
const flagExtraConsignment = async (event, p, now) => {
  if (!p.merchantOrderId || !p.consignmentId) return null;
  const shipment = await Shipment.findOne({ provider: PROVIDER, invoice: p.merchantOrderId }).lean();
  if (!shipment || !storeAgrees(shipment, p) || OPEN.includes(shipment.status)) return null;
  if (shipment.consignmentId === p.consignmentId) return null;
  const at = now();
  // A failed booking holds no consignment: Pathao has the parcel all the same
  const message = shipment.consignmentId
    ? `Pathao has a second consignment ${p.consignmentId} for this order. Cancel it in the Pathao portal.`
    : `Pathao has consignment ${p.consignmentId} for this ${shipment.status} booking. Check it in the Pathao portal.`;
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipment._id, serviceAlert: null },
    { $set: { serviceAlert: { code: "PATHAO_EXTRA_CONSIGNMENT", message, at } } },
    { new: true },
  ).lean();
  const target = updated ?? shipment;
  const added = await addEvent(target, {
    type: "service_alert",
    status: target.status,
    providerStatus: p.event,
    text: message,
    occurredAt: p.occurredAt ?? at,
    dedupeKey: `extra-consignment:${p.consignmentId}`,
  });
  if (added || updated) await shipmentService.notify(target);
  return { result: "applied", shipment: target };
};

/**
 * Finishes an open booking from its webhook (PTH-004: this is how an uncertain Pathao booking
 * resolves). A booking still in flight (live lease) is left to its own run: the event is put back.
 * A kept answer (pendingBooking) wins: the same consignment is saved from it; a different one is
 * flagged, never booked over it.
 */
const finishOpenBooking = async (event, p, shipment, now) => {
  const at = now();
  if (shipment.status === "booking" && leaseLive(shipment, at)) throw new DeferredWebhook();

  const kept = shipment.pendingBooking?.consignmentId;
  if (kept && kept !== p.consignmentId) {
    await addEvent(shipment, {
      type: "note",
      status: shipment.status,
      providerStatus: p.event,
      text: `Pathao reported consignment ${p.consignmentId}, but this booking was saved as ${kept}. Check both in the Pathao portal.`,
      occurredAt: p.occurredAt ?? at,
      dedupeKey: eventKey(event),
    });
    return { result: "ignored", shipment };
  }
  if (kept) {
    const saved = await shipmentService.finalizePending(shipment, { now });
    return saved ? { result: "booked", shipment: saved } : { result: "ignored", shipment };
  }

  let booked;
  try {
    booked = await shipmentService.finalizeBooked(shipment, {
      outcome: "booked",
      consignmentId: p.consignmentId,
      // Pathao has no separate tracking code: the consignment id is what customers track
      trackingCode: p.consignmentId,
      trackingLink: null,
      providerStatus: p.event,
      deliveryFee: p.deliveryFee,
    }, {
      source: "webhook",
      now,
      // Only from the status it was read in, and never while a run (staff's "found it", a book
      // again) holds it: that run settles it, and this event is put back
      guard: {
        status: shipment.status,
        $or: [{ "reconcile.leaseUntil": null }, { "reconcile.leaseUntil": { $lte: at } }],
      },
    });
  } catch (err) {
    // The unique consignment index: another shipment holds it (written since the lookup)
    if (err?.code === DUPLICATE_KEY) return { result: "ignored", shipment };
    throw err;
  }
  if (!booked) return { result: "ignored", shipment: null };
  if (booked.consignmentId !== p.consignmentId) {
    // Still open (a run holds the lease, or it moved between our read and the write): try later
    if (OPEN.includes(booked.status)) throw new DeferredWebhook();
    // Settled by another path with another consignment: a second parcel at Pathao
    return (await flagExtraConsignment(event, p, now)) ?? { result: "ignored", shipment: booked };
  }
  if (booked.batch) await require("./bulkBooking.service").recordReconciled(booked);
  await addEvent(booked, {
    type: "note",
    status: booked.status,
    providerStatus: p.event,
    text: "Confirmed by Pathao's webhook",
    occurredAt: p.occurredAt ?? at,
    dedupeKey: `booking:webhook:${p.consignmentId}`,
  });
  return { result: "booked", shipment: booked };
};

// ---------- applying ----------

// Kept by event time: a fee from an older event never replaces a newer one
const applyCharge = async (shipment, p, at) => {
  if (typeof p.deliveryFee !== "number") return shipment;
  const when = p.occurredAt ?? at;
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipment._id, $or: [{ "sync.chargeAt": null }, { "sync.chargeAt": { $lt: when } }] },
    { $set: { deliveryCharge: p.deliveryFee, "sync.chargeAt": when } },
    { new: true },
  ).lean();
  return updated ?? shipment;
};

// The rank and time a status write is conditional on (the values it was decided from)
const rankGuard = (shipment) => ({
  status: shipment.status,
  statusRank: shipment.statusRank ?? null,
  "sync.providerUpdatedAt": shipment.sync?.providerUpdatedAt ?? null,
});

const returnProgressOf = (shipment, mapped, p, at) => ({
  ...(shipment.returnProgress ?? {}),
  providerStatus: p.event,
  at: p.occurredAt ?? at,
  stage: mapped.returnStage,
  ...(p.returnConsignmentId ? { returnConsignmentId: p.returnConsignmentId } : {}),
  ...(p.returnType ? { returnType: p.returnType } : {}),
  ...(p.reason ? { reason: p.reason } : {}),
});

/**
 * Applies a status-bearing event (or a return stage) under the rank guard. Returns
 * { result: "applied" | "stale", shipment }.
 */
const applyRanked = async (event, p, shipment, mapped, now) => {
  const at = now();
  const incoming = { rank: mapped.rank, timestamp: p.occurredAt ? p.occurredAt.toISOString() : null };
  // A shipment saved without a rank (booked before ranks, a migrated parcel) counts at the lowest
  // rank its status implies, the rule the safety-net poll shares: order.created never moves an
  // in-transit parcel back to booked
  const rank = currentRank(shipment);
  const current = rank == null
    ? null
    : { rank, timestamp: shipment.sync?.providerUpdatedAt ? new Date(shipment.sync.providerUpdatedAt).toISOString() : null };
  if (!shouldApply(current, incoming)) {
    // The event that set the current rank, re-run after its timeline row failed: write the row
    if (shipment.providerStatus === p.event && shipment.statusRank === mapped.rank) {
      await addEvent(shipment, timelineDoc(event, p, shipment, mapped, at));
    }
    return { result: "stale", shipment };
  }

  const $set = {
    statusRank: mapped.rank,
    providerStatus: p.event,
    "sync.lastWebhookAt": at,
  };
  // An event without a time keeps the stored one, so a later replay of a timed event stays stale
  if (p.occurredAt) $set["sync.providerUpdatedAt"] = p.occurredAt;
  const moves = mapped.status !== null && mapped.status !== shipment.status;
  if (mapped.status !== null) {
    $set.status = mapped.status;
    $set.active = Shipment.isActiveStatus(mapped.status);
    if (mapped.final && !shipment.sync?.finalAt) $set["sync.finalAt"] = at;
  }
  if (mapped.flags.deliveryFailed) $set["flags.deliveryFailed"] = true;
  if (mapped.flags.exchange) $set["flags.exchange"] = true;
  if (mapped.flags.awaitsReturn) $set["flags.awaitsReturn"] = true;
  if (mapped.returnStage) $set.returnProgress = returnProgressOf(shipment, mapped, p, at);
  if (COD_EVENTS.includes(p.event) && typeof p.collectedAmount === "number") $set.codCollected = p.collectedAmount;

  // flags is absent on most shipments: a dotted $set on a null subdocument would be refused
  const update = shipment.flags === null ? { $set: { ...withoutFlags($set), flags: flagsOf(mapped) } } : { $set };
  const updated = await Shipment.findOneAndUpdate({ _id: shipment._id, ...rankGuard(shipment) }, update, { new: true }).lean();
  if (!updated) {
    // A parallel event won the race: decide again from what it wrote
    const latest = await Shipment.findById(shipment._id).lean();
    if (!latest || UNMOVABLE.includes(latest.status)) return { result: "stale", shipment: latest ?? shipment };
    return applyRanked(event, p, latest, mapped, now);
  }

  await addEvent(updated, timelineDoc(event, p, updated, mapped, at));
  if (moves) {
    await Order.updateOne({ _id: updated.order }, { $set: { "courier.status": updated.status, "courier.updatedAt": at } });
  }
  await shipmentService.notify(updated);
  // An open booking finished by this event already holds its status (finalizeBooked), so nothing
  // "moves" here: the shipment's first ranked event still moves the order. Booked itself does not,
  // as on every other booking path.
  const firstWord = shipment.statusRank == null && mapped.status !== null && mapped.status !== "booked";
  if (moves || firstWord) await applyAutoStatus(updated, { now });
  return { result: "applied", shipment: updated };
};

const withoutFlags = ($set) => Object.fromEntries(Object.entries($set).filter(([k]) => !k.startsWith("flags.")));
const flagsOf = (mapped) => ({
  deliveryFailed: mapped.flags.deliveryFailed || undefined,
  exchange: mapped.flags.exchange || undefined,
  awaitsReturn: mapped.flags.awaitsReturn || undefined,
});

const timelineDoc = (event, p, shipment, mapped, at) => {
  const amount = COD_EVENTS.includes(p.event) && typeof p.collectedAmount === "number" ? ` (collected ${p.collectedAmount})` : "";
  const returnId = p.returnConsignmentId ? ` (return ${p.returnConsignmentId})` : "";
  return {
    type: mapped.status === null && mapped.returnStage ? "return_progress" : "status",
    status: shipment.status,
    providerStatus: p.event,
    text: `Pathao: ${label(p.event)}${amount}${returnId}${reasonText(p)}`,
    occurredAt: p.occurredAt ?? at,
    dedupeKey: eventKey(event),
  };
};

// order.paid: the payment invoice, no status change
const applyPaid = async (event, p, shipment, now) => {
  const at = now();
  if (!p.invoiceId) return { result: "ignored", shipment };
  const paidAt = p.occurredAt ?? at;
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipment._id, "payment.invoiceId": { $ne: p.invoiceId } },
    { $set: { payment: { invoiceId: p.invoiceId, paidAt }, "sync.lastWebhookAt": at } },
    { new: true },
  ).lean();
  if (!updated) return { result: "duplicate", shipment };
  await addEvent(updated, {
    type: "note",
    status: updated.status,
    providerStatus: p.event,
    text: `Pathao: paid in invoice ${p.invoiceId}`,
    occurredAt: paidAt,
    dedupeKey: eventKey(event),
  });
  await shipmentService.notify(updated);
  return { result: "applied", shipment: updated };
};

// order.updated (and any recognised event without a status): the fee and a timeline note
const applyNote = async (event, p, shipment, now) => {
  const at = now();
  const updated = (await Shipment.findOneAndUpdate({ _id: shipment._id }, { $set: { "sync.lastWebhookAt": at } }, { new: true }).lean()) ?? shipment;
  const added = await addEvent(updated, {
    type: "note",
    status: updated.status,
    providerStatus: p.event,
    text: `Pathao: ${label(p.event)}${reasonText(p)}`,
    occurredAt: p.occurredAt ?? at,
    dedupeKey: eventKey(event),
  });
  if (added) await shipmentService.notify(updated);
  return { result: added ? "applied" : "duplicate", shipment: updated };
};

const applyOrderEvent = async (event, p, shipment, now) => {
  // The fee goes on whatever the status does, ordered by its own event time
  const charged = await applyCharge(shipment, p, now());
  const mapped = mapEvent(p.event);
  if (p.event === "order.paid") return applyPaid(event, p, charged, now);
  if (mapped.rank === null) return applyNote(event, p, charged, now);
  if (UNMOVABLE.includes(charged.status)) return { result: "ignored", shipment: charged };
  return applyRanked(event, p, charged, mapped, now);
};

// ---------- store events ----------

const clearStoresCache = async () => {
  try {
    const { getCourierContext } = require("../../integrations/config");
    const { deleteCache } = require("../../utils/cache.util");
    const provider = getProvider(PROVIDER);
    const account = provider.accountKey(await getCourierContext(PROVIDER));
    // The key courierStores.service caches the list under
    if (account) await deleteCache(`courier:${PROVIDER}:stores:${account}`);
    return true;
  } catch {
    // Not configured (nothing cached) or Redis trouble (the list expires within the hour)
    console.warn("[Courier:webhook] Pathao stores cache not cleared");
    return false;
  }
};

// ---------- entry ----------

/**
 * Applies one stored Pathao event. Returns { result, shipment }. Throws a DeferredWebhook when
 * the shipment is mid-booking (the caller puts the event back); any other throw is a failure.
 */
const dispatch = async (event, now) => {
  const p = getProvider(PROVIDER).parseWebhook({}, event.body ?? {});
  if (p.type === "store") {
    await clearStoresCache();
    return { result: "applied", shipment: null };
  }
  if (p.type !== "order") return { result: "unrecognised", shipment: null };

  let shipment = await byConsignment(p.consignmentId);
  if (!shipment && p.consignmentId) {
    // An uncertain or in-flight booking: its first word from Pathao carries the consignment id
    const open = await openBooking(p);
    if (open) {
      const finished = await finishOpenBooking(event, p, open, now);
      if (finished.result !== "booked") return finished;
      shipment = finished.shipment;
    } else {
      const flagged = await flagExtraConsignment(event, p, now);
      return flagged ?? { result: "ignored", shipment: null };
    }
  }
  if (!shipment) return { result: "ignored", shipment: null };
  return applyOrderEvent(event, p, shipment, now);
};

module.exports = { dispatch, DeferredWebhook, DEFER_MS, MAX_DEFERRALS, EVENT_NAMES };
