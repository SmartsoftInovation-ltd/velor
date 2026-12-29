const Order = require("../models/order.model");
const Shipment = require("../models/shipment.model");
const ShipmentEvent = require("../models/shipmentEvent.model");
const settings = require("../settings/settings.service");
const { runForTenant, getTenantId } = require("../tenancy/context");
const { pathaoProvider } = require("../service/couriers/providers/pathao/pathaoProvider");
const { nextPollAt, webhookHealthyNow } = require("../service/couriers/shipmentSync.service");
const { importSkipReason } = require("./022-backfill-steadfast-shipments");

// Pathao Sprint 5. Two steps, both per store and safe to re-run:
//  1. M4 backfill: every order the LEGACY Pathao path booked (order.courier.name "pathao" with a
//     consignment id in courier.trackingId, no Shipment) gets one source "legacy" Shipment, so it
//     shows on the new screens and its webhooks and safety-net polls find it.
//  2. Pathao shipments booked before Sprint 4 never got a first safety-net poll (sync.nextPollAt
//     null): each active, non-final one with a consignment id gets one, from the same rule the
//     poll uses after every read (shipmentSync.nextPollAt -> pathaoProvider.nextPollDelay).
// dryRun: counts what would be written and writes nothing. Logs nothing.

const PROVIDER = "pathao";
const BATCH = 500;
const NOTE = "Imported from the old Pathao courier screen";
const DOWN =
  "Delete the Shipments with provider \"pathao\" and source \"legacy\" (only this migration writes that pair) and their ShipmentEvents, then $unset order.courier.shipmentId / consignmentId on those orders. Step 2 (first poll) needs no reverse: the poll only reads.";
// Reconcile owns these; they have no consignment and are never polled
const UNPOLLED = ["booking", "unknown_booking", "failed"];

const text = (value) => (typeof value === "string" ? value.trim() : "");
const validDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const notAfter = (date, now) => (date && date.getTime() <= now.getTime() ? date : null);

// The legacy path stored Pathao's own words in order.courier.status: "Pending" from the create
// answer, then the legacy webhook's order_status (e.g. "Pickup_Requested", "Delivered"). Tried as
// given (a slug or an "order.*" event), then as the event it names. Unknown text books as
// "booked": the first poll reads the real status.
const mapLegacyStatus = (raw) => {
  const given = text(raw);
  const candidates = [given];
  if (given && !given.startsWith("order.")) {
    candidates.push(`order.${given.toLowerCase().replace(/[\s_]+/g, "-")}`);
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const mapped = pathaoProvider.mapStatus(candidate);
    if (!mapped.recognised) continue;
    // A return stage has no status of its own: the goods are coming back, so the parcel was cancelled
    if (!mapped.status && mapped.returnStage) return { ...mapped, status: "cancelled", providerStatus: candidate };
    if (mapped.status) return { ...mapped, providerStatus: candidate };
  }
  return { status: "booked", rank: 10, final: false, flags: {}, providerStatus: given || "Pending", recognised: false };
};

// What the legacy path asked Pathao to collect: the order's final amount, as sent
const codOf = (order) => {
  const value = Number(order.finalAmount);
  return Number.isFinite(value) ? Math.min(1e6, Math.max(0, value)) : 0;
};

// The legacy path kept no booking time. The courier's last write is the closest record we have;
// never in the future.
const bookedAtOf = (order, now) =>
  notAfter(validDate(order.courier?.updatedAt), now) ?? notAfter(validDate(order.updatedAt), now) ?? validDate(order.createdAt) ?? now;

// The import link and note; each write is safe to repeat (022's rule). True when something was written.
const linkAndNote = async (order, shipment, now) => {
  let wrote = false;
  if (String(order.courier?.shipmentId ?? "") !== String(shipment._id)) {
    await Order.updateOne(
      { _id: order._id },
      { $set: { "courier.shipmentId": shipment._id, "courier.consignmentId": shipment.consignmentId } },
      { timestamps: false },
    );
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

// Why an order with a Shipment already is not imported, or "repair" for our own half-done import.
// Never a second Shipment beside an active one, and never a second one for the same consignment.
const existingOutcome = async (order, consignmentId) => {
  const sameParcel = await Shipment.findOne({ provider: PROVIDER, consignmentId }).select("_id order source consignmentId").lean();
  if (sameParcel) {
    const ours = sameParcel.source === "legacy" && String(sameParcel.order) === String(order._id);
    return { outcome: ours ? "repair" : "exists", shipment: sameParcel };
  }
  const active = await Shipment.exists({ order: order._id, active: true });
  return active ? { outcome: "activeShipment" } : null;
};

const importLegacy = async ({ now, dryRun, healthy, storeId }) => {
  const result = {
    orders: 0,
    created: 0,
    repaired: 0,
    byStatus: {},
    unrecognisedStatus: 0,
    skipped: { exists: 0, activeShipment: 0, noInvoice: 0, duplicateInvoice: 0, noRecipient: 0 },
  };

  const cursor = Order.find({
    "courier.name": /^pathao$/i,
    "courier.trackingId": { $type: "string", $ne: "" },
  })
    .sort({ _id: 1 })
    .batchSize(BATCH)
    .lean()
    .cursor();

  for await (const order of cursor) {
    result.orders += 1;
    const consignmentId = text(order.courier.trackingId);

    const existing = await existingOutcome(order, consignmentId);
    if (existing) {
      if (existing.outcome !== "repair") {
        result.skipped[existing.outcome] += 1;
      } else if (dryRun) {
        const linked = String(order.courier?.shipmentId ?? "") === String(existing.shipment._id);
        const noted = linked && (await ShipmentEvent.exists({ shipment: existing.shipment._id, dedupeKey: "legacy-import" }));
        if (noted) result.skipped.exists += 1;
        else result.repaired += 1;
      } else if (await linkAndNote(order, existing.shipment, now)) {
        result.repaired += 1;
      } else {
        result.skipped.exists += 1;
      }
      continue;
    }
    const skip = importSkipReason(order);
    if (skip) {
      result.skipped[skip] += 1;
      continue;
    }
    const invoice = text(order.invoiceId);
    if (await Shipment.exists({ provider: PROVIDER, invoice })) {
      result.skipped.duplicateInvoice += 1;
      continue;
    }

    const mapped = mapLegacyStatus(order.courier.status);
    if (!mapped.recognised) result.unrecognisedStatus += 1;
    const final = Shipment.FINAL_STATUSES.includes(mapped.status);
    const bookedAt = bookedAtOf(order, now);
    const createdAt = notAfter(validDate(order.createdAt), now) ?? bookedAt;
    const ship = order.shippingInfo || {};
    const doc = {
      order: order._id,
      provider: PROVIDER,
      invoice,
      attempt: 1,
      status: mapped.status,
      active: Shipment.isActiveStatus(mapped.status),
      providerStatus: mapped.providerStatus,
      statusRank: typeof mapped.rank === "number" ? mapped.rank : null,
      consignmentId,
      trackingCode: consignmentId,
      trackingLink: null,
      recipient: { name: text(ship.fullName), phone: text(ship.phone), address: text(ship.address) },
      codAmount: codOf(order),
      deliveryType: "home",
      storeId,
      source: "legacy",
      bookedAt,
      // Final before the switch: its COD and any return went through the old screen (022's rule)
      importedFinal: final,
      ...(mapped.flags && Object.values(mapped.flags).some(Boolean) ? { flags: mapped.flags } : {}),
      ...(mapped.returnStage ? { returnProgress: { providerStatus: mapped.providerStatus, stage: mapped.returnStage, at: bookedAt } } : {}),
      sync: { finalAt: final ? bookedAt : null },
      createdBy: null,
      createdAt,
      updatedAt: now,
    };
    // The first safety-net poll, by the rule every later poll uses; null = nothing left to hear
    doc.sync.nextPollAt = nextPollAt(doc, { webhookHealthy: healthy, now, provider: pathaoProvider }).at;
    result.byStatus[mapped.status] = (result.byStatus[mapped.status] ?? 0) + 1;

    if (dryRun) {
      result.created += 1;
      continue;
    }
    let shipment;
    try {
      [shipment] = await Shipment.create([doc], { timestamps: false });
    } catch (error) {
      if (error.code !== 11000) throw error;
      // Lost a race: the invoice is another order's, or a Shipment (active / same consignment) appeared
      if (error.keyPattern && "invoice" in error.keyPattern) result.skipped.duplicateInvoice += 1;
      else result.skipped.exists += 1;
      continue;
    }
    await linkAndNote(order, shipment, now);
    result.created += 1;
  }
  return result;
};

// Shipments booked before Sprint 4 have no first poll. Stale ones (45 days open) stay stopped.
const stampFirstPoll = async ({ now, dryRun, healthy }) => {
  const result = { checked: 0, stamped: 0, nothingToHear: 0 };
  const cursor = Shipment.find({
    provider: PROVIDER,
    active: true,
    status: { $nin: [...Shipment.FINAL_STATUSES, ...UNPOLLED] },
    consignmentId: { $type: "string" },
    "sync.nextPollAt": null,
    "sync.stale": { $ne: true },
  })
    .sort({ _id: 1 })
    .batchSize(BATCH)
    .lean()
    .cursor();

  for await (const s of cursor) {
    result.checked += 1;
    const { at } = nextPollAt(s, { webhookHealthy: healthy, now, provider: pathaoProvider });
    if (!at) {
      result.nothingToHear += 1;
      continue;
    }
    if (!dryRun) {
      // Only while still unscheduled: a poll or webhook that set it meanwhile wins
      const res = await Shipment.updateOne({ _id: s._id, "sync.nextPollAt": null }, { $set: { "sync.nextPollAt": at } }, { timestamps: false });
      if (!res.modifiedCount) continue;
    }
    result.stamped += 1;
  }
  return result;
};

const backfill = async ({ now = new Date(), dryRun = false } = {}) => {
  const tenantId = getTenantId();
  if (!tenantId) throw new Error("028-backfill-pathao-shipments must run inside a tenant");
  const healthy = await webhookHealthyNow(now, PROVIDER);
  const storeId = text((await settings.getSettings(tenantId)).pathao?.storeId) || null;
  const imported = await importLegacy({ now, dryRun, healthy, storeId });
  const firstPoll = await stampFirstPoll({ now, dryRun, healthy });
  return { dryRun, imported, firstPoll, down: DOWN };
};

// Executable reverse (a copy of a store only): deletes this migration's Shipments and their events
// and unsets the link on orders that still point at one. Steadfast's legacy imports are untouched.
const down = async ({ tenant }) =>
  runForTenant(tenant._id, async () => {
    const out = { deletedShipments: 0, deletedEvents: 0, unlinkedOrders: 0 };
    const filter = { provider: PROVIDER, source: "legacy" };
    const ids = (await Shipment.find(filter).select("_id").lean()).map((s) => s._id);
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
      out.deletedShipments += (await Shipment.deleteMany({ _id: { $in: slice }, ...filter })).deletedCount;
    }
    return out;
  });

module.exports = {
  name: "028-backfill-pathao-shipments",
  supportsDryRun: true,
  up: async ({ tenant, now, dryRun = false }) => runForTenant(tenant._id, () => backfill({ now, dryRun })),
  down,
  backfill,
  mapLegacyStatus,
};
