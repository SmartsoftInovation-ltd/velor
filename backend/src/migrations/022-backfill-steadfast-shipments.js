const Order = require("../models/order.model");
const Shipment = require("../models/shipment.model");
const ShipmentEvent = require("../models/shipmentEvent.model");
const { runForTenant } = require("../tenancy/context");
const { mapStatus } = require("../service/couriers/providers/steadfast/steadfastStatus");
const { computeCodAmount } = require("../service/couriers/providers/steadfast/steadfastMapper");

const BATCH = 500;
const NOTE = "Imported from the old courier screen";
const DOWN =
  "Delete the Shipments with source: \"legacy\" (only this migration writes it) and their ShipmentEvents, then $unset order.courier.shipmentId / consignmentId on those orders";

const text = (value) => (typeof value === "string" ? value.trim() : "");
const validDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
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

// One source "legacy" Shipment per Steadfast order the old courier screen booked. Safe to re-run:
// an order that already has any Shipment is counted under `exists` and not touched. Runs inside
// the tenant's scope; logs nothing.
const backfill = async ({ now = new Date() } = {}) => {
  const result = {
    orders: 0,
    created: 0,
    skipped: { exists: 0, noInvoice: 0, duplicateInvoice: 0, noRecipient: 0 },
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
    if (await Shipment.exists({ order: order._id })) {
      result.skipped.exists += 1;
      continue;
    }
    const invoice = text(order.invoiceId);
    if (!invoice) {
      result.skipped.noInvoice += 1;
      continue;
    }
    const ship = order.shippingInfo || {};
    const recipient = { name: text(ship.fullName), phone: text(ship.phone), address: text(ship.address) };
    if (!recipient.name || !recipient.phone || !recipient.address) {
      result.skipped.noRecipient += 1;
      continue;
    }

    const raw = order.courier.rawResponse?.consignment ?? {};
    const mapped = mapStatus(text(order.courier.status) || text(raw.status) || "in_review");
    const consignmentId = raw.consignment_id != null ? String(raw.consignment_id) : null;

    let shipment;
    try {
      shipment = await Shipment.create({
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
        bookedAt: validDate(raw.created_at) ?? order.updatedAt ?? now,
        sync: { nextPollAt: now },
        createdBy: null,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      // The invoice is another order's; any other unique key (consignment, active order) means a Shipment is already there
      if (error.keyPattern && "invoice" in error.keyPattern) result.skipped.duplicateInvoice += 1;
      else result.skipped.exists += 1;
      continue;
    }

    const link = { "courier.shipmentId": shipment._id };
    if (consignmentId) link["courier.consignmentId"] = consignmentId;
    await Order.updateOne({ _id: order._id }, { $set: link }, { timestamps: false });
    await ShipmentEvent.create({
      shipment: shipment._id,
      order: order._id,
      type: "note",
      source: "system",
      text: NOTE,
      occurredAt: now,
      dedupeKey: "legacy-import",
    });
    result.created += 1;
  }
  return result;
};

module.exports = {
  name: "022-backfill-steadfast-shipments",
  up: async ({ tenant, now }) => runForTenant(tenant._id, () => backfill({ now })),
  backfill,
};
