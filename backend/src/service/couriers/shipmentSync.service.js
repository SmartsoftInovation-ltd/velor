// Applying what Steadfast says about a shipment (the first slice of Sprint 5's applyProviderStatus)
// and the H12 on-demand refresh. A refresh never changes the order's own status (Q3): it
// only mirrors the courier status onto the order's courier summary.
const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const { cache } = require("../../config/redis.config");
const { getTenantId } = require("../../tenancy/context");
const { customError } = require("../../lib/CustomError");
const { withData, notEligible } = require("./courierErrors");
const { getProvider } = require("./providers");
const { isRefreshable } = require("./shipmentDto");
const integrationState = require("./courierIntegrationState.service");
const shipmentService = require("./shipment.service");

const PROVIDER = "steadfast";
const REFRESH_WINDOW_MS = 60000;
const DUPLICATE_KEY = 11000;

const refreshKey = (tenantId, shipmentId) => `p:courier:refresh:${tenantId}:${shipmentId}`;
const checkKey = (tenantId, shipmentId) => `p:courier:check:${tenantId}:${shipmentId}`;

/**
 * One call per key per window: SET NX PX. Fails open, because trouble with Redis must never
 * stop staff from refreshing (the Steadfast token bucket still caps the calls).
 */
const takeSlot = async (key, { redis = cache, now = () => Date.now() } = {}) => {
  try {
    if ((await redis.set(key, "1", "PX", REFRESH_WINDOW_MS, "NX")) === "OK") return { ok: true };
    const pttl = await redis.pttl(key);
    return { ok: false, retryAt: new Date(now() + Math.max(Number(pttl) || 0, 0)) };
  } catch {
    console.warn("[Courier:refresh] redis unavailable");
    return { ok: true };
  }
};

// Gives a slot back when the call it paid for never reached Steadfast. Best effort: the worst
// case is one refused retry for the rest of the window.
const releaseSlot = async (key, { redis = cache } = {}) => {
  try {
    await redis.del(key);
  } catch {
    console.warn("[Courier:refresh] redis unavailable");
  }
};

const tooSoon = (retryAt) =>
  withData(new customError("Refreshed less than a minute ago. Try again shortly.", 429, "REFRESH_TOO_SOON"), {
    retryAt: retryAt.toISOString(),
  });

const actorOf = (actor) => (actor ? { userId: actor.id ?? null, name: actor.name ?? null } : null);

// The unique {shipment, dedupeKey} index makes a replay a no-op
const insertEvents = async (docs) => {
  if (!docs.length) return 0;
  try {
    const rows = await ShipmentEvent.insertMany(docs, { ordered: false });
    return rows.length;
  } catch (err) {
    if (err?.code !== DUPLICATE_KEY && !err?.writeErrors?.every?.((w) => (w.code ?? w.err?.code) === DUPLICATE_KEY)) throw err;
    return err.insertedDocs?.length ?? err.result?.insertedCount ?? err.result?.result?.nInserted ?? 0;
  }
};

/**
 * Moves a shipment to what the provider reports. No regression from a final status; a
 * conditional update, so a concurrent change wins and this one is a no-op.
 */
const applyProviderStatus = async (shipment, { providerStatus, source = "poll", actor = null, now = () => new Date() } = {}) => {
  const mapped = getProvider(PROVIDER).mapStatus(providerStatus);
  const reported = mapped.providerStatus ?? providerStatus ?? null;
  const regression = Shipment.FINAL_STATUSES.includes(shipment.status) && !mapped.final;
  const unchanged = mapped.status === shipment.status && reported === (shipment.providerStatus ?? null);
  if (regression || unchanged) return { shipment, changed: false };

  const at = now();
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipment._id, status: shipment.status, providerStatus: shipment.providerStatus ?? null },
    { $set: { status: mapped.status, active: Shipment.isActiveStatus(mapped.status), providerStatus: reported } },
    { new: true },
  ).lean();
  if (!updated) return { shipment: (await Shipment.findById(shipment._id).lean()) ?? shipment, changed: false };

  await insertEvents([{
    shipment: updated._id,
    order: updated.order,
    type: "status",
    source,
    status: mapped.status,
    providerStatus: reported,
    text: `Steadfast status: ${reported}`,
    occurredAt: at,
    dedupeKey: `status:${reported}:${at.toISOString()}`,
    actor: actorOf(actor),
  }]);
  await Order.updateOne({ _id: updated.order }, { $set: { "courier.status": mapped.status, "courier.updatedAt": at } });
  await shipmentService.notify(updated);
  return { shipment: updated, changed: true };
};

const trackingDocs = (shipment, rows) =>
  rows.map((r) => ({
    shipment: shipment._id,
    order: shipment.order,
    type: "tracking",
    source: "tracking",
    externalId: r.externalId,
    dedupeKey: `tracking:${r.externalId}`,
    text: r.text,
    occurredAt: new Date(r.occurredAt),
  }));

/**
 * H12: read Steadfast's status and tracking for one shipment now, at most once a minute.
 * Only an active booked parcel can be refreshed. Returns { shipment, changed, eventsAdded }.
 */
const refreshShipment = async (id, { actor = null, now = () => new Date() } = {}) => {
  const shipment = await Shipment.findById(id).lean();
  if (!shipment) throw new customError("Shipment not found", 404);
  if (!isRefreshable(shipment)) {
    throw notEligible([{ code: "NOT_REFRESHABLE", message: "Only a booked parcel can be refreshed." }]);
  }

  // A paused or suspended store is told so before a slot is spent
  const { ctx, provider } = await shipmentService.loadContext();
  await integrationState.assertCanCall(PROVIDER);

  const slot = await takeSlot(refreshKey(getTenantId(), shipment._id));
  if (!slot.ok) throw tooSoon(slot.retryAt);

  const pctx = shipmentService.providerCtx(ctx, shipment._id);
  const status = await provider.getStatus(pctx, { consignmentId: shipment.consignmentId });
  const tracking = await provider.getTracking(pctx, { invoice: shipment.invoice });

  const applied = await applyProviderStatus(shipment, { providerStatus: status.providerStatus, source: "poll", actor, now });
  const eventsAdded = await insertEvents(trackingDocs(shipment, tracking));

  const at = now();
  await Shipment.updateOne(
    { _id: shipment._id },
    {
      $set: { "sync.lastPolledAt": at, "sync.trackingFetchedAt": at },
      $max: { "sync.nextPollAt": new Date(at.getTime() + REFRESH_WINDOW_MS) },
    },
  );
  return { shipment: applied.shipment, changed: applied.changed, eventsAdded };
};

module.exports = {
  REFRESH_WINDOW_MS, refreshKey, checkKey, takeSlot, releaseSlot, tooSoon, applyProviderStatus, refreshShipment,
};
