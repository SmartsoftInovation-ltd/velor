const Order = require("../models/order.model");
const Shipment = require("../models/shipment.model");
const ShipmentEvent = require("../models/shipmentEvent.model");
const CourierReturn = require("../models/courierReturn.model");
const settings = require("../settings/settings.service");
const { runForTenant, getTenantId } = require("../tenancy/context");
const { legacyFinalAt } = require("../service/couriers/shipmentSync.service");
const { keyFingerprint } = require("../service/couriers/courierPauseStore");

const BATCH = 500;
const MAX_LISTED = 5000;
const DOWN =
  "Unset importedFinal on the shipments listed by id in this result; createdAt/finalAt originals are listed too";

const ms = (d) => new Date(d).getTime();

// N4: stores where the old 022 ran (before importedFinal and the order-date createdAt existed)
// still hold legacy parcels that were final at import as if they were open: createdAt is the
// migration day, and the old first poll stamped finalAt = now. They show in "To receive" and in
// outstanding COD. Each gets what the new 022 would have written. Logs nothing.
const repairShipments = async (now, result) => {
  const cursor = Shipment.find({
    source: "legacy",
    importedFinal: { $ne: true },
    status: { $in: Shipment.FINAL_STATUSES },
    returnReceivedAt: null,
  })
    .sort({ _id: 1 })
    .batchSize(BATCH)
    .lean()
    .cursor();

  for await (const s of cursor) {
    result.checked += 1;
    // Already restocked through the old screen's return row: it went through the old flow on its own
    if (await CourierReturn.exists({ orderId: s.order })) continue;
    const imported = await ShipmentEvent.findOne({ shipment: s._id, dedupeKey: "legacy-import" }).select("occurredAt").lean();
    const importedAt = imported?.occurredAt ?? null;
    // A sync that changed the status after the import means the parcel turned final after the
    // switch: a genuine v2 final, receivable and counted in COD. A webhook-triggered sync records
    // its status event as source "webhook" (courier.worker), so both sources count.
    const polledAfter = await ShipmentEvent.exists({
      shipment: s._id,
      source: { $in: ["poll", "webhook"] },
      type: "status",
      ...(importedAt ? { occurredAt: { $gt: importedAt } } : {}),
    });
    if (polledAfter) continue;

    const order = await Order.findById(s.order).select("createdAt courier.updatedAt").lean();
    const set = { importedFinal: true };
    // createdAt first: legacyFinalAt falls back to it (F9)
    const fixed = { ...s };
    const orderCreatedAt = order?.createdAt ? new Date(order.createdAt) : null;
    if (orderCreatedAt && ms(orderCreatedAt) <= ms(now) && ms(orderCreatedAt) !== ms(s.createdAt)) {
      set.createdAt = orderCreatedAt;
      fixed.createdAt = orderCreatedAt;
      result.createdAtFixed += 1;
    }
    const finalAt = s.sync?.finalAt ?? null;
    if (!finalAt || (importedAt && ms(finalAt) >= ms(importedAt))) {
      set["sync.finalAt"] = legacyFinalAt(fixed, now, order, { importedAt });
    }

    // createdAt is immutable under timestamps; overwriteImmutable lets this one repair write it
    await Shipment.updateOne({ _id: s._id }, { $set: set }, { timestamps: false, overwriteImmutable: true });
    result.markedImported += 1;
    if (result.shipments.length < MAX_LISTED) {
      result.shipments.push({ id: String(s._id), createdAt: s.createdAt ?? null, finalAt });
    }
  }
};

// R7 backfill for stores that never re-saved their key since keyHash existed. Every store with a
// key gets its fingerprint; a key another store also holds (stamped now or earlier) is only REPORTED ("duplicate") for
// the operator, never refused (uniqueKey stays off here). The key and the hash never leave this
// function: the result carries a fixed word only.
const backfillKeyHash = async (tenantId) => {
  settings.invalidateSettingsCache(tenantId);
  const apiKey = (await settings.getSettings(tenantId)).steadfast?.apiKey;
  if (typeof apiKey !== "string" || apiKey === "") return "none";
  const stored = (await settings.getInternalValues(tenantId, "steadfast")).keyHash;
  if (stored) return (await settings.keyUsedElsewhere("steadfast", stored, tenantId)) ? "duplicate" : "present";
  const keyHash = keyFingerprint(apiKey);
  const duplicate = await settings.keyUsedElsewhere("steadfast", keyHash, tenantId);
  // A direct internal write, not updateSection: its validation would refuse an enabled store whose
  // secret can no longer be read, and abort this tenant's migration on every run (review I2)
  await settings.setInternalIfUnset(tenantId, "steadfast", "keyHash", keyHash);
  return duplicate ? "duplicate" : "stamped";
};

// Runs inside the tenant's scope (runForTenant). `shipments` lists the originals of every parcel
// changed, capped at MAX_LISTED; markedImported is the full count.
const repair = async ({ now = new Date() } = {}) => {
  const result = { checked: 0, markedImported: 0, createdAtFixed: 0, keyHash: "none", shipments: [], down: DOWN };
  await repairShipments(now, result);
  result.keyHash = await backfillKeyHash(getTenantId());
  return result;
};

module.exports = {
  name: "025-repair-legacy-shipments",
  MAX_LISTED,
  up: async ({ tenant, now = new Date() }) => runForTenant(tenant._id, () => repair({ now })),
  repair,
};
