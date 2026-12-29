// Applying what Steadfast says about a shipment and the H12 on-demand refresh. The order's own
// status moves only through courierOrderStatus, and only when the store turned that on (Q3).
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
const { applyAutoStatus } = require("./courierOrderStatus");

const PROVIDER = "steadfast";
const REFRESH_WINDOW_MS = 60000;
const DUPLICATE_KEY = 11000;

// This module reads Steadfast only (pinned this sprint): another courier's shipment is never
// polled, refreshed or tracked here (Task 14). A shipment with no provider is an old Steadfast one.
const otherCourier = (shipment) => Boolean(shipment?.provider) && shipment.provider !== PROVIDER;
const notSupportedFor = (shipment) => {
  let label = shipment.provider;
  try {
    label = getProvider(shipment.provider).label;
  } catch {
    // an unknown provider keeps its stored name
  }
  return new customError(`Refreshing a ${label} parcel is not supported yet.`, 422, "ACTION_NOT_SUPPORTED");
};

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

const MIN_GAP_MS = 60000;
const INTERVAL_MS = {
  booked: 30 * 60000,
  in_transit: 60 * 60000,
  on_hold: 60 * 60000,
  awaiting_approval: 90 * 60000,
  exception: 6 * 3600000,
  returning: 6 * 3600000,
  settled: 12 * 3600000,
};
const STOP_AFTER_FINAL_MS = 7 * 86400000;
const STALE_AFTER_MS = 45 * 86400000;
const HEALTHY_FACTOR = 3;
const HEALTHY_WINDOW_MS = 24 * 3600000;
const DEFERRED_MS = 10 * 60000;
// A failed read backs off: 15 min after the first failure, doubling up to 6 hours
const failureRetryMs = (failures) => Math.min(6 * 3600000, 15 * 60000 * 2 ** Math.max(0, failures - 1));
const RETURN_STATUSES = ["cancelled", "partially_delivered"];
// Reconcile owns these; the poll leaves them alone
const UNPOLLED_STATUSES = ["booking", "unknown_booking", "failed"];
// Same account stops as RELEASE_CODES in courierReturn.service.js (recall); keep both in step
const ACCOUNT_CODES = ["COURIER_AUTH_FAILED", "COURIER_ACCOUNT_RESTRICTED", "COURIER_RATE_LIMITED", "COURIER_SUSPENDED", "COURIER_NOT_CONFIGURED"];

const ms = (d) => new Date(d).getTime();
const isReturnReceived = (s) => String(s.returnProgress?.providerStatus ?? "").endsWith("_return_received");

/**
 * When to poll a shipment next. Pure. { at: null } means stop polling; stale marks a parcel that
 * has stayed open for 45 days. A settled parcel (delivered, or its return received) is read on
 * a slow cadence until a week after it settled, and never past 45 days from booking (it is
 * settled, so it stops without being called stale).
 */
const nextPollAt = (shipment, { webhookHealthy = false, now = new Date() } = {}) => {
  if (UNPOLLED_STATUSES.includes(shipment.status)) return { at: null, stale: false };
  const settled = shipment.status === "delivered" || isReturnReceived(shipment);
  const since = shipment.bookedAt ?? shipment.createdAt;
  const old = Boolean(since) && ms(now) - ms(since) > STALE_AFTER_MS;
  if (settled && old) return { at: null, stale: false };
  const finalAt = shipment.sync?.finalAt;
  if (settled && finalAt && ms(now) - ms(finalAt) > STOP_AFTER_FINAL_MS) return { at: null, stale: false };
  if (!settled && old) return { at: null, stale: true };

  let key = shipment.status;
  if (settled) key = "settled";
  else if (RETURN_STATUSES.includes(shipment.status)) key = "returning";
  let interval = INTERVAL_MS[key] ?? INTERVAL_MS.in_transit;
  if (webhookHealthy && shipment.status !== "awaiting_approval") interval *= HEALTHY_FACTOR;
  let at = ms(now) + interval;
  if (shipment.sync?.lastPolledAt) at = Math.max(at, ms(shipment.sync.lastPolledAt) + MIN_GAP_MS);
  return { at: new Date(at), stale: false };
};

// An update that is not newer than the last one applied is old news (webhooks arrive out of order)
const isStaleUpdate = (shipment, updatedAt) =>
  Boolean(updatedAt && shipment.sync?.providerUpdatedAt && ms(updatedAt) <= ms(shipment.sync.providerUpdatedAt));

const outcome = (shipment, changed, result) => ({ shipment, changed, result });

/**
 * Moves a shipment to what the provider reports. A final status never moves (a regression is
 * only noted in the timeline); a return stage updates the return progress; every write is a
 * conditional update, so a concurrent change wins and this one is a no-op.
 */
const applyProviderStatus = async (
  shipment,
  { providerStatus, source = "poll", actor = null, updatedAt = null, finalAt = null, now = () => new Date() } = {},
) => {
  if (isStaleUpdate(shipment, updatedAt)) return outcome(shipment, false, "stale");
  const mapped = getProvider(PROVIDER).mapStatus(providerStatus);
  const reported = mapped.providerStatus ?? providerStatus ?? null;
  const current = shipment.status;
  const currentFinal = Shipment.FINAL_STATUSES.includes(current);
  const guard = { _id: shipment._id, status: current, providerStatus: shipment.providerStatus ?? null };
  const stamp = updatedAt ? { $max: { "sync.providerUpdatedAt": new Date(updatedAt) } } : {};
  // An unchanged or regression result is still news of this moment: an older event must be stale after it
  const advance = async () => {
    if (updatedAt) await Shipment.updateOne({ _id: shipment._id }, stamp);
  };
  const lost = async () => outcome((await Shipment.findById(shipment._id).lean()) ?? shipment, false, "unchanged");

  if (mapped.returnProgress && mapped.status === current) {
    if (reported === (shipment.providerStatus ?? null)) {
      await advance();
      return outcome(shipment, false, "unchanged");
    }
    const at = now();
    const updated = await Shipment.findOneAndUpdate(
      guard,
      { $set: { providerStatus: reported, returnProgress: { providerStatus: reported, at } }, ...stamp },
      { new: true },
    ).lean();
    if (!updated) return lost();
    await insertEvents([{
      shipment: updated._id,
      order: updated.order,
      type: "return_progress",
      source,
      status: current,
      providerStatus: reported,
      text: `Steadfast return: ${reported}`,
      occurredAt: at,
      dedupeKey: `return_progress:${reported}`,
      actor: actorOf(actor),
    }]);
    await shipmentService.notify(updated);
    return outcome(updated, true, "return_progress");
  }

  if (currentFinal && (!mapped.final || mapped.status !== current)) {
    const at = now();
    await insertEvents([{
      shipment: shipment._id,
      order: shipment.order,
      type: "note",
      source,
      status: current,
      providerStatus: reported,
      text: `Steadfast reported ${reported} after ${current}; kept ${current}`,
      occurredAt: at,
      dedupeKey: `regression:${reported}:${current}`,
      actor: actorOf(actor),
    }]);
    await advance();
    return outcome(shipment, false, "regression");
  }

  // A final status has nothing more to say once it is held (return stages are handled above)
  if (mapped.status === current && (currentFinal || reported === (shipment.providerStatus ?? null))) {
    await advance();
    return outcome(shipment, false, "unchanged");
  }

  const at = now();
  const $set = { status: mapped.status, active: Shipment.isActiveStatus(mapped.status), providerStatus: reported };
  // finalAt: a migrated parcel's own finish date, given by the caller (N6)
  if (mapped.final) $set["sync.finalAt"] = finalAt ?? at;
  const updated = await Shipment.findOneAndUpdate(guard, { $set, ...stamp }, { new: true }).lean();
  if (!updated) return lost();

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
  await applyAutoStatus(updated, { now });
  return outcome(updated, true, "applied");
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

// The best date we hold for when a migrated parcel finished, never later than now: the order's
// courier time from before the switch (the old screen and its webhook kept it), else the booking
// date (Steadfast's created_at or the order's own date, set by 022), else its creation. The order
// time is passed over when it is a v2 write: the parcel was received (a receive stamps the
// order), or the time is after the import. A webhook's providerUpdatedAt is never used: it arrived
// after the switch. The one rule for the first poll and for migration 025 (F9).
const legacyFinalAt = (shipment, now, order = null, { importedAt = null } = {}) => {
  const notAfterNow = (d) => (d && ms(d) <= ms(now) ? new Date(d) : null);
  const orderAt = order?.courier?.updatedAt;
  const v2Write = Boolean(shipment.returnReceivedAt) || Boolean(importedAt && orderAt && ms(orderAt) > ms(importedAt));
  return (v2Write ? null : notAfterNow(orderAt)) ?? notAfterNow(shipment.bookedAt ?? shipment.createdAt) ?? now;
};

// legacyFinalAt with the order and the import event read from the database. Called before
// applyProviderStatus, which moves the order's courier time to now.
const legacyFinishOf = async (shipment, now) => {
  const order = await Order.findById(shipment.order).select("courier.updatedAt").lean();
  const imported = await ShipmentEvent.findOne({ shipment: shipment._id, dedupeKey: "legacy-import" }).select("occurredAt").lean();
  return legacyFinalAt(shipment, now, order, { importedAt: imported?.occurredAt });
};

// N6: a migrated parcel on its first poll that turns final finished before the switch, so it
// takes its own date, not now. It is not importedFinal: it was still open at import, so it stays
// receivable and counts in COD (the I3 ruling covers only parcels final at import). The reads
// happen only when the answer is final; any other answer has no use for the date.
const firstPollFinalAt = (shipment, polledBefore, providerStatus, now) =>
  shipment.source === "legacy" && !polledBefore && !shipment.sync?.finalAt && getProvider(PROVIDER).mapStatus(providerStatus).final
    ? legacyFinishOf(shipment, now)
    : null;

// The 60 s claim on sync.lastPolledAt that a poll and a refresh share, so between them Steadfast
// is read at most once a minute per parcel. Returns the claimed document, or null.
const claimPoll = (id, at) =>
  Shipment.findOneAndUpdate(
    { _id: id, $or: [{ "sync.lastPolledAt": null }, { "sync.lastPolledAt": { $lte: new Date(ms(at) - MIN_GAP_MS) } }] },
    { $set: { "sync.lastPolledAt": at } },
    { new: true },
  ).lean();

/**
 * H12: read Steadfast's status and tracking for one shipment now, at most once a minute.
 * Only an active booked parcel can be refreshed. Returns { shipment, changed, eventsAdded }.
 */
const refreshShipment = async (id, { actor = null, now = () => new Date() } = {}) => {
  const shipment = await Shipment.findById(id).lean();
  if (!shipment) throw new customError("Shipment not found", 404);
  if (otherCourier(shipment)) throw notSupportedFor(shipment);
  if (!isRefreshable(shipment)) {
    throw notEligible([{ code: "NOT_REFRESHABLE", message: "Only a booked parcel can be refreshed." }]);
  }

  // A paused or suspended store is told so before a slot is spent
  const { ctx, provider } = await shipmentService.loadContext();
  await integrationState.assertCanCall(PROVIDER);

  const key = refreshKey(getTenantId(), shipment._id);
  const slot = await takeSlot(key);
  if (!slot.ok) throw tooSoon(slot.retryAt);

  // Then the claim a scheduled poll takes too (F8 keeps the Redis slot in front of it)
  const polledBefore = shipment.sync?.lastPolledAt ?? null;
  const claimedAt = now();
  if (!(await claimPoll(shipment._id, claimedAt))) {
    await releaseSlot(key);
    const fresh = await Shipment.findById(shipment._id).select("sync.lastPolledAt").lean();
    throw tooSoon(new Date(ms(fresh?.sync?.lastPolledAt ?? claimedAt) + MIN_GAP_MS));
  }

  const pctx = shipmentService.providerCtx(ctx, shipment._id);
  let status;
  let tracking;
  try {
    status = await provider.getStatus(pctx, { consignmentId: shipment.consignmentId });
    tracking = await provider.getTracking(pctx, { invoice: shipment.invoice });
  } catch (err) {
    // A failed refresh leaves the shipment as it was, claim included
    await Shipment.updateOne({ _id: shipment._id, "sync.lastPolledAt": claimedAt }, { $set: { "sync.lastPolledAt": polledBefore } });
    throw err;
  }
  await shipmentService.recordProviderSuccess();

  const finalAt = await firstPollFinalAt(shipment, polledBefore, status.providerStatus, claimedAt);
  const applied = await applyProviderStatus(shipment, { providerStatus: status.providerStatus, source: "poll", actor, finalAt, now });
  const eventsAdded = await insertEvents(trackingDocs(shipment, tracking));

  const at = now();
  await Shipment.updateOne({ _id: shipment._id }, { $set: { "sync.lastPolledAt": at, "sync.trackingFetchedAt": at } });
  // A stopped parcel (nextPollAt null) stays stopped: $max alone would set a date over null
  await Shipment.updateOne(
    { _id: shipment._id, "sync.nextPollAt": { $ne: null } },
    { $max: { "sync.nextPollAt": new Date(at.getTime() + REFRESH_WINDOW_MS) } },
  );
  return { shipment: applied.shipment, changed: applied.changed, eventsAdded };
};

const webhookHealthyNow = async (now) => {
  const state = await integrationState.getState(PROVIDER);
  return Boolean(state.lastSignedWebhookAt && ms(now) - ms(state.lastSignedWebhookAt) < HEALTHY_WINDOW_MS);
};

/**
 * One poll of one shipment: read Steadfast at most once a minute (the slot is claimed with a
 * conditional update before the call, so parallel runs cannot both read), apply the answer and
 * schedule the next poll. Used by the poll job and by webhooks.
 */
const syncShipment = async (id, { source = "poll", now = () => new Date(), webhookHealthy } = {}) => {
  const setPoll = (at, extra = {}) => Shipment.updateOne({ _id: id }, { $set: { "sync.nextPollAt": at, ...extra } });
  const skipUntilGap = async (polledAt) => {
    // A stopped shipment (nextPollAt null) stays stopped: $max alone would set a date over null
    await Shipment.updateOne(
      { _id: id, "sync.nextPollAt": { $ne: null } },
      { $max: { "sync.nextPollAt": new Date(ms(polledAt) + MIN_GAP_MS) } },
    );
  };

  const shipment = await Shipment.findById(id).lean();
  if (!shipment) return { result: "skipped", shipment: null };
  // Another courier's shipment: nothing is read and nothing about it is changed
  if (otherCourier(shipment)) return { result: "skipped", shipment };
  if (!shipment.consignmentId || UNPOLLED_STATUSES.includes(shipment.status)) {
    await setPoll(null);
    return { result: "skipped", shipment };
  }
  const at = now();
  const gapStart = new Date(ms(at) - MIN_GAP_MS);
  if (shipment.sync?.lastPolledAt && ms(shipment.sync.lastPolledAt) > ms(gapStart)) {
    await skipUntilGap(shipment.sync.lastPolledAt);
    return { result: "skipped", shipment };
  }

  let ctx;
  let provider;
  try {
    ({ ctx, provider } = await shipmentService.loadContext());
    await integrationState.assertCanCall(PROVIDER, { now: at });
  } catch (err) {
    if (!(err instanceof customError) || typeof err.code !== "string") throw err;
    await setPoll(new Date(ms(at) + DEFERRED_MS));
    return { result: "deferred", shipment };
  }

  // Claim the 60 s slot. Only one parallel run (or a refresh) gets it; the others read nothing.
  const claimed = await claimPoll(id, at);
  if (!claimed) {
    const fresh = await Shipment.findById(id).lean();
    if (fresh?.sync?.lastPolledAt) await skipUntilGap(fresh.sync.lastPolledAt);
    return { result: "skipped", shipment: fresh ?? shipment };
  }

  const read = RETURN_STATUSES.includes(claimed.status) ? "getReturnProgress" : "getStatus";
  let answer;
  try {
    answer = await provider[read](shipmentService.providerCtx(ctx, id), { consignmentId: claimed.consignmentId });
  } catch (err) {
    if (err instanceof customError && ACCOUNT_CODES.includes(err.code)) {
      await setPoll(new Date(ms(at) + DEFERRED_MS));
      return { result: "deferred", shipment: claimed };
    }
    console.warn(`[Courier:sync] read failed shipment=${id}`);
    // The count goes up first; the retry waits by the new count
    const failed = await Shipment.findOneAndUpdate({ _id: id }, { $inc: { "sync.failures": 1 } }, { new: true }).lean();
    // Deleted since the claim: nothing left to schedule
    if (failed) await Shipment.updateOne({ _id: id }, { $set: { "sync.nextPollAt": new Date(ms(at) + failureRetryMs(failed.sync.failures)) } });
    return { result: "failed", shipment: claimed };
  }
  await shipmentService.recordProviderSuccess();

  const legacyAt = await firstPollFinalAt(claimed, shipment.sync?.lastPolledAt, answer.providerStatus, at);
  const applied = await applyProviderStatus(claimed, { providerStatus: answer.providerStatus, source, finalAt: legacyAt, now });
  let latest = applied.shipment;
  // A parcel that was final before finalAt existed gets it now, so it stops after a week. A
  // migrated (legacy) one finished before the switch: it takes its own date, never now, so the
  // overview does not count years of history as delivered today, and it is marked importedFinal
  // (its COD predates payout sync and its return was handled on the old screen; final review I2/I3).
  if (Shipment.FINAL_STATUSES.includes(latest.status) && !latest.sync?.finalAt) {
    const legacy = latest.source === "legacy";
    const finalAt = legacy ? (legacyAt ?? (await legacyFinishOf(latest, at))) : at;
    const $set = { "sync.finalAt": finalAt, ...(legacy ? { importedFinal: true } : {}) };
    await Shipment.updateOne({ _id: id, "sync.finalAt": null }, { $set });
    latest = { ...latest, ...(legacy ? { importedFinal: true } : {}), sync: { ...latest.sync, finalAt } };
  }
  const healthy = webhookHealthy ?? (await webhookHealthyNow(at));
  const next = nextPollAt({ ...latest, sync: { ...latest.sync, lastPolledAt: at } }, { webhookHealthy: healthy, now: at });
  await Shipment.updateOne(
    { _id: id },
    { $set: { "sync.lastPolledAt": at, "sync.failures": 0, "sync.stale": next.stale, "sync.nextPollAt": next.at } },
  );
  return { result: applied.result, shipment: (await Shipment.findById(id).lean()) ?? latest };
};

/**
 * Fetches Steadfast's tracking rows for one shipment into its timeline (H10's background job).
 * No status read and no 60 s slot: it only adds timeline rows. Returns
 * { result: "done" | "skipped" | "deferred", eventsAdded }; notify only when something was added.
 */
const refreshTracking = async (id, { now = () => new Date() } = {}) => {
  const shipment = await Shipment.findById(id).lean();
  if (!shipment || otherCourier(shipment) || !isRefreshable(shipment)) return { result: "skipped", eventsAdded: 0 };
  let ctx;
  let provider;
  try {
    ({ ctx, provider } = await shipmentService.loadContext());
    await integrationState.assertCanCall(PROVIDER, { now: now() });
  } catch (err) {
    if (!(err instanceof customError) || typeof err.code !== "string") throw err;
    return { result: "deferred", eventsAdded: 0 };
  }
  let rows;
  try {
    rows = await provider.getTracking(shipmentService.providerCtx(ctx, shipment._id), { invoice: shipment.invoice });
  } catch (err) {
    if (err instanceof customError && ACCOUNT_CODES.includes(err.code)) return { result: "deferred", eventsAdded: 0 };
    throw err;
  }
  await shipmentService.recordProviderSuccess();
  const eventsAdded = await insertEvents(trackingDocs(shipment, rows));
  await Shipment.updateOne({ _id: shipment._id }, { $set: { "sync.trackingFetchedAt": now() } });
  if (eventsAdded > 0) await shipmentService.notify(await Shipment.findById(shipment._id).lean());
  return { result: "done", eventsAdded };
};

module.exports = {
  refreshTracking,
  REFRESH_WINDOW_MS, MIN_GAP_MS, INTERVAL_MS, refreshKey, checkKey, takeSlot, releaseSlot, tooSoon,
  isStaleUpdate, nextPollAt, failureRetryMs, legacyFinalAt, applyProviderStatus, syncShipment, refreshShipment,
};
