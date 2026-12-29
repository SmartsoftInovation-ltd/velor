const Order = require("../models/order.model");
const Shipment = require("../models/shipment.model");
const ShipmentEvent = require("../models/shipmentEvent.model");
const { runForTenant } = require("../tenancy/context");
const { mapStatus } = require("../service/couriers/providers/steadfast/steadfastStatus");
const { computeCodAmount } = require("../service/couriers/providers/steadfast/steadfastMapper");

const BATCH = 500;
const NOTE = "Imported from the old courier screen";
const DOWN =
  "Delete the Steadfast Shipments with source: \"legacy\" (028 writes Pathao's) and their ShipmentEvents, then $unset order.courier.shipmentId / consignmentId on those orders";

const text = (value) => (typeof value === "string" ? value.trim() : "");
const validDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// Steadfast sends "2025-02-03 12:00:00" in Dhaka time; an ISO string is read as given
const providerDate = (value) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(value.trim())) {
    return validDate(`${value.trim().replace(" ", "T")}+06:00`);
  }
  return validDate(value);
};

// When a parcel that was already final at migration finished: Steadfast's own last update (the
// legacy webhook kept it in rawResponse), else the order's courier or own update time, else its
// booking. Never now, and never in the future (final review I2).
const finishedAt = (order, raw, bookedAt, now) => {
  const rawResponse = order.courier.rawResponse ?? {};
  const at = [providerDate(rawResponse.updated_at), providerDate(raw.updated_at), validDate(order.courier.updatedAt), validDate(order.updatedAt), bookedAt]
    .find((d) => d && d.getTime() <= now.getTime());
  return at ?? bookedAt;
};

// What the old screen collected: the order's COD, unless Steadfast's own answer says otherwise
const codOf = (order, raw) => {
  const due = computeCodAmount({
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    finalAmount: order.finalAmount,
    paidAmount: 0,
  });
  const value = Number(raw.cod_amount ?? (due.ok ? due.codAmount : 0));
  return Number.isFinite(value) ? Math.min(1e6, Math.max(0, value)) : 0;
};

// Why an order is never imported, or null when it is eligible (it still may already have a
// Shipment). One predicate for the import and for the rollout reconciliation check.
const importSkipReason = (order) => {
  if (!text(order.invoiceId)) return "noInvoice";
  const ship = order.shippingInfo || {};
  if (!text(ship.fullName) || !text(ship.phone) || !text(ship.address)) return "noRecipient";
  return null;
};

// Links the order to its legacy Shipment and writes the import note. The two writes are not one
// transaction, so each is safe to repeat: the link is a plain $set and the note is unique on
// { shipment, dedupeKey } (E11000 = already there). Returns true when something was written.
const linkAndNote = async (order, shipment, now) => {
  let wrote = false;
  if (String(order.courier?.shipmentId ?? "") !== String(shipment._id)) {
    const link = { "courier.shipmentId": shipment._id };
    if (shipment.consignmentId) link["courier.consignmentId"] = shipment.consignmentId;
    await Order.updateOne({ _id: order._id }, { $set: link }, { timestamps: false });
    wrote = true;
  }
  try {
    await ShipmentEvent.create({
      shipment: shipment._id,
      order: order._id,
      type: "note",
      source: "system",
      text: NOTE,
      occurredAt: now,
      dedupeKey: "legacy-import",
    });
    wrote = true;
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return wrote;
};

// T7: a run that stopped between Shipment.create and the link or the note left a legacy Shipment
// behind. Only source "legacy" is ours to finish; any other Shipment on the order is a real
// booking and stays an `exists` skip. An order linked elsewhere is never re-pointed. An unlinked
// order whose tracking code is not the Shipment's was re-booked on the old screen (it replaces
// order.courier whole, dropping shipmentId): that Shipment is the old parcel, never linked.
// Returns "repaired", "rebooked" or "exists".
const repairHalfDone = async (order, shipment, now) => {
  if (shipment.source !== "legacy") return "exists";
  const linkedTo = order.courier?.shipmentId;
  if (linkedTo && String(linkedTo) !== String(shipment._id)) return "exists";
  if (!linkedTo && shipment.trackingCode !== order.courier.trackingId) return "rebooked";
  if (linkedTo && (await ShipmentEvent.exists({ shipment: shipment._id, dedupeKey: "legacy-import" }))) return "exists";
  return (await linkAndNote(order, shipment, now)) ? "repaired" : "exists";
};

// One source "legacy" Shipment per Steadfast order the old courier screen booked. Safe to re-run:
// an order that already has any Shipment is counted under `exists` and not touched, except a
// half-done legacy import, which is finished and counted under `repaired`. Runs inside
// the tenant's scope; logs nothing.
const backfill = async ({ now = new Date() } = {}) => {
  const result = {
    orders: 0,
    created: 0,
    repaired: 0,
    skipped: { exists: 0, noInvoice: 0, duplicateInvoice: 0, noRecipient: 0, rebooked: 0 },
    down: DOWN,
  };

  const cursor = Order.find({
    "courier.name": /^steadfast$/i,
    "courier.trackingId": { $type: "string", $ne: "" },
  })
    .sort({ _id: 1 })
    .batchSize(BATCH)
    .lean()
    .cursor();

  for await (const order of cursor) {
    result.orders += 1;
    const existing = await Shipment.findOne({ order: order._id }).select("_id source consignmentId trackingCode").lean();
    if (existing) {
      const outcome = await repairHalfDone(order, existing, now);
      if (outcome === "repaired") result.repaired += 1;
      else result.skipped[outcome] += 1;
      continue;
    }
    const skip = importSkipReason(order);
    if (skip) {
      result.skipped[skip] += 1;
      continue;
    }
    const invoice = text(order.invoiceId);
    const ship = order.shippingInfo || {};
    const recipient = { name: text(ship.fullName), phone: text(ship.phone), address: text(ship.address) };

    const raw = order.courier.rawResponse?.consignment ?? {};
    const mapped = mapStatus(text(order.courier.status) || text(raw.status) || "in_review");
    const consignmentId = raw.consignment_id != null ? String(raw.consignment_id) : null;

    const bookedAt = validDate(raw.created_at) ?? validDate(order.updatedAt) ?? now;
    const final = Shipment.FINAL_STATUSES.includes(mapped.status);
    let shipment;
    try {
      // createdAt is the order's own date, so ranges, the overview and the 45-day stale rule see
      // the parcel when it really was booked, not on the migration day (final review I2)
      const createdAt = validDate(order.createdAt) ?? bookedAt;
      [shipment] = await Shipment.create([{
        order: order._id,
        provider: "steadfast",
        invoice,
        attempt: 1,
        status: mapped.status,
        active: Shipment.isActiveStatus(mapped.status),
        providerStatus: mapped.providerStatus,
        consignmentId,
        trackingCode: order.courier.trackingId,
        trackingLink: raw.tracking_link ?? null,
        recipient,
        codAmount: codOf(order, raw),
        deliveryType: "home",
        source: "legacy",
        bookedAt,
        // Final before the switch: its COD predates payout sync and its return went through the
        // old screen, so it is never outstanding and never received again (final review I2/I3)
        importedFinal: final,
        sync: { nextPollAt: now, finalAt: final ? finishedAt(order, raw, bookedAt, now) : null },
        createdBy: null,
        createdAt,
        updatedAt: now,
      }], { timestamps: false });
    } catch (error) {
      if (error.code !== 11000) throw error;
      // The invoice is another order's; any other unique key (consignment, active order) means a Shipment is already there
      if (error.keyPattern && "invoice" in error.keyPattern) result.skipped.duplicateInvoice += 1;
      else result.skipped.exists += 1;
      continue;
    }

    await linkAndNote(order, shipment, now);
    result.created += 1;
  }
  return result;
};

// Executable reverse (rollout rehearsal, and a copy of a store only): deletes the source "legacy"
// Shipments and their events, and unsets the link on the orders that still point at one. A
// v2-booked Shipment, and an order re-booked on the new screen, are never touched.
const down = async ({ tenant }) =>
  runForTenant(tenant._id, async () => {
    const out = { deletedShipments: 0, deletedEvents: 0, unlinkedOrders: 0 };
    // provider: 028 writes source "legacy" Pathao shipments too; they are not this migration's
    const ids = (await Shipment.find({ provider: "steadfast", source: "legacy" }).select("_id").lean()).map((s) => s._id);
    for (let i = 0; i < ids.length; i += BATCH) {
      const slice = ids.slice(i, i + BATCH);
      out.deletedEvents += (await ShipmentEvent.deleteMany({ shipment: { $in: slice } })).deletedCount;
      out.unlinkedOrders += (
        await Order.updateMany(
          { "courier.shipmentId": { $in: slice } },
          { $unset: { "courier.shipmentId": "", "courier.consignmentId": "" } },
          { timestamps: false },
        )
      ).modifiedCount;
      out.deletedShipments += (await Shipment.deleteMany({ _id: { $in: slice }, provider: "steadfast", source: "legacy" })).deletedCount;
    }
    return out;
  });

module.exports = {
  name: "022-backfill-steadfast-shipments",
  up: async ({ tenant, now }) => runForTenant(tenant._id, () => backfill({ now })),
  down,
  backfill,
  importSkipReason,
};
