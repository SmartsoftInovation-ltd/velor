// What each stored Steadfast webhook event does (FR-TR-10); a Pathao event is handed to
// pathaoWebhook.service (the webhook is Pathao's status source, PTH-007). Polling stays the source of truth: a
// webhook never sets Shipment.status. delivery_status and consignment_update ask for a sync, and
// the sync reads Steadfast. The job runs inside the tenant (tenantJob); nothing here trusts a
// tenant id from the body, and nothing logs a body, a value or an error object.
const crypto = require("crypto");
const CourierWebhookEvent = require("../../models/courierWebhookEvent.model");
const Shipment = require("../../models/shipment.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const { getProvider } = require("./providers");
const shipmentService = require("./shipment.service");
const { isStaleUpdate } = require("./shipmentSync.service");
const {
  enqueueSync, enqueueWebhook, enqueuePayoutsSync, courierQueue, webhookJobId, WEBHOOK_ATTEMPTS,
} = require("../../queues/courier.queue");
const integrationState = require("./courierIntegrationState.service");
const { mergeCancelRequest } = require("./courierReturn.service");

const PROVIDER = "steadfast";
const DUPLICATE_KEY = 11000;
const GAP_MS = 60000;
const HOOK_SLOT_MS = 10 * 60000;
const REENQUEUE_AFTER_MS = 2 * 60000;
const MAX_TEXT = 500;
const RETURN_STATUSES = ["pending", "approved", "processing", "completed", "cancelled"];
const COD_STATUSES = ["delivered", "partial_delivered"];
const IGNORED_TYPES = ["pickup_request", "return_list_accepted", "user_update"];

const ms = (d) => new Date(d).getTime();
const cut = (text) => String(text).slice(0, MAX_TEXT);

// The unique {shipment, dedupeKey} index makes a replay a no-op. Returns true when a row was added.
const addEvent = async (shipment, doc) => {
  try {
    await ShipmentEvent.create({ shipment: shipment._id, order: shipment.order, source: "webhook", ...doc, text: cut(doc.text) });
    return true;
  } catch (err) {
    if (err?.code === DUPLICATE_KEY) return false;
    throw err;
  }
};

const findShipment = async (p) => {
  let shipment = null;
  if (p.consignmentId) shipment = await Shipment.findOne({ provider: PROVIDER, consignmentId: p.consignmentId }).lean();
  if (!shipment && p.invoice) shipment = await Shipment.findOne({ provider: PROVIDER, invoice: p.invoice }).lean();
  return shipment;
};

// A shipment whose polling has stopped (final status, nextPollAt null) is not revived by a webhook
const pollingStopped = (s) => (s.sync?.nextPollAt ?? null) === null && Shipment.FINAL_STATUSES.includes(s.status);

// Asks for a sync, no sooner than 60 s after the last read (the sync would skip it otherwise)
const requestSync = async (shipment, now) => {
  if (pollingStopped(shipment)) return false;
  const lastPolledAt = shipment.sync?.lastPolledAt;
  const delayMs = lastPolledAt ? Math.max(0, ms(lastPolledAt) + GAP_MS - ms(now())) : 0;
  return enqueueSync(shipment, { reason: "webhook", delayMs, now });
};

const applied = (shipment) => ({ result: "applied", shipment });

const onDeliveryStatus = async (event, p, shipment, now) => {
  if (isStaleUpdate(shipment, p.updatedAt)) return { result: "stale", shipment };
  const at = now();
  const $set = { "sync.lastWebhookAt": at };
  if (typeof p.deliveryCharge === "number") $set.deliveryCharge = p.deliveryCharge;
  if (COD_STATUSES.includes(p.status) && typeof p.codAmount === "number") $set.codCollected = p.codAmount;
  const filter = { _id: shipment._id };
  // The conditional filter closes the race with a parallel webhook of the same or a newer time
  if (p.updatedAt) {
    filter.$or = [{ "sync.providerUpdatedAt": null }, { "sync.providerUpdatedAt": { $lt: p.updatedAt } }];
  }
  const update = { $set, ...(p.updatedAt ? { $max: { "sync.providerUpdatedAt": p.updatedAt } } : {}) };
  // Retry safety: the deduped note goes first and the providerUpdatedAt stamp (which makes a re-run
  // "stale") last. Nothing after the stamp can throw: notify and enqueueSync catch their own errors.
  await addEvent(shipment, {
    type: "note",
    status: shipment.status,
    providerStatus: p.status,
    text: `Steadfast says: ${p.status}${p.trackingMessage ? ` — ${p.trackingMessage}` : ""}`,
    occurredAt: p.updatedAt ?? at,
    dedupeKey: `hook:${event.dedupeKey}`,
  });
  const updated = await Shipment.findOneAndUpdate(filter, update, { new: true }).lean();
  if (!updated) return { result: "stale", shipment };
  await shipmentService.notify(updated);
  await requestSync(updated, now);
  return applied(updated);
};

const onTracking = async (event, p, shipment, now) => {
  if (!p.trackingMessage) return { result: "ignored", shipment };
  const raw = event.body?.updated_at;
  const externalId = crypto.createHash("sha1").update(`${raw ?? ""}|${p.trackingMessage}`).digest("hex").slice(0, 24);
  const added = await addEvent(shipment, {
    type: "tracking",
    source: "webhook",
    externalId,
    dedupeKey: `tracking:${externalId}`,
    text: p.trackingMessage,
    occurredAt: p.updatedAt ?? now(),
  });
  if (!added) return { result: "duplicate", shipment };
  await shipmentService.notify(shipment);
  return applied(shipment);
};

// Field names only: a value from the portal (an address, a phone number) is never stored or shown
const onConsignmentUpdate = async (event, p, shipment, now) => {
  const at = now();
  const codChanged = p.changed.some((name) => /cod/i.test(name));
  // Raised only on a shipment without an alert: an earlier alert (often more urgent) keeps its
  // text, and the note below records the COD change either way
  const raised = codChanged && !shipment.serviceAlert
    ? await Shipment.findOneAndUpdate(
      { _id: shipment._id, serviceAlert: null },
      { $set: { serviceAlert: { code: "CONSIGNMENT_CHANGED", message: "COD changed at Steadfast. Check the order.", at } } },
      { new: true },
    ).lean()
    : null;
  const updated = raised ?? shipment;
  await addEvent(updated, {
    type: "note",
    text: p.changed.length ? `Changed at Steadfast: ${p.changed.join(", ")}` : "Changed at Steadfast",
    occurredAt: p.updatedAt ?? at,
    dedupeKey: `hook:${event.dedupeKey}`,
  });
  await shipmentService.notify(updated);
  await requestSync(updated, now);
  return applied(updated);
};

const CANCEL_WRITE_TRIES = 3;

// Merged with what is stored (the nightly listing may have settled it), never overwritten. An event
// no newer than the stored request is stale: a replay or a late delivery must not undo newer state.
const onCancelRequest = async (event, p, shipment, now) => {
  const at = now();
  const c = p.cancelRequest ?? {};
  const row = { externalId: c.externalId, reasonId: c.reasonId, note: c.note, verifyStatus: c.verifyStatus, requestedAt: p.updatedAt ?? null };
  let current = shipment;
  let updated = null;
  for (let i = 0; i < CANCEL_WRITE_TRIES && !updated; i += 1) {
    const stored = current.providerCancelRequest ?? null;
    if (p.updatedAt && stored?.requestedAt && ms(p.updatedAt) <= ms(stored.requestedAt)) return { result: "stale", shipment: current };
    // The attention list keys on a string externalId, so a request that came without one still shows
    const next = mergeCancelRequest(stored, row, at, { fallbackId: String(event._id) });
    // Written only over the version merged from; a parallel writer in between means read and merge again
    const filter = stored ? { _id: shipment._id, "providerCancelRequest.syncedAt": stored.syncedAt ?? null } : { _id: shipment._id, providerCancelRequest: null };
    updated = await Shipment.findOneAndUpdate(filter, { $set: { providerCancelRequest: next } }, { new: true }).lean();
    if (!updated) current = (await Shipment.findById(shipment._id).lean()) ?? current;
  }
  if (!updated) return { result: "stale", shipment: current };
  await addEvent(updated, {
    type: "provider_cancel_request",
    text: "Steadfast cancel request received",
    occurredAt: p.updatedAt ?? at,
    dedupeKey: `hook:${event.dedupeKey}`,
  });
  await shipmentService.notify(updated);
  return applied(updated);
};

const onReturnRequest = async (event, p, shipment, now) => {
  const at = now();
  const r = p.returnRequest ?? {};
  const status = RETURN_STATUSES.includes(r.status) ? r.status : null;
  const externalId = r.externalId ?? null;

  // A recall started in the Steadfast portal has no returnRequest yet: the whole subdoc is written
  // (a dotted $set on null is rejected). The filters keep a concurrent writer's value.
  let updated = null;
  if (!shipment.returnRequest) {
    updated = await Shipment.findOneAndUpdate(
      { _id: shipment._id, returnRequest: null },
      { $set: { returnRequest: { externalId, status: status ?? "pending", reason: r.reason ?? null, at: p.updatedAt ?? at, syncedAt: at } } },
      { new: true },
    ).lean();
  }
  if (!updated) {
    const $set = { "returnRequest.syncedAt": at };
    if (externalId !== null) $set["returnRequest.externalId"] = externalId;
    if (status) $set["returnRequest.status"] = status;
    updated = await Shipment.findOneAndUpdate({ _id: shipment._id, returnRequest: { $ne: null } }, { $set }, { new: true }).lean();
  }
  if (!updated) return { result: "ignored", shipment };

  await addEvent(updated, {
    type: "return_status",
    text: `Steadfast return request: ${status ?? "updated"}`,
    occurredAt: p.updatedAt ?? at,
    dedupeKey: `hook:${event.dedupeKey}`,
  });
  await shipmentService.notify(updated);
  return applied(updated);
};

const onPaymentRequest = async (event, p, shipment, now) => {
  // One job per 10-minute slot for the tenant: a burst of payment webhooks makes one sync
  await enqueuePayoutsSync({ slot: `hook-${Math.floor(ms(now()) / HOOK_SLOT_MS)}` });
  return { result: "applied", shipment: null };
};

const HANDLERS = {
  delivery_status: onDeliveryStatus,
  tracking_update: onTracking,
  consignment_update: onConsignmentUpdate,
  cancel_request: onCancelRequest,
  return_request: onReturnRequest,
};

const dispatch = async (event, now) => {
  // The stored `parsed` keeps seven fields; the rest comes from the body again (pure parse)
  const p = getProvider(PROVIDER).parseWebhook({}, event.body);
  if (!p.recognised) return { result: "unrecognised", shipment: null };
  if (IGNORED_TYPES.includes(p.notificationType)) return { result: "ignored", shipment: null };
  if (p.notificationType === "payment_request") return onPaymentRequest(event, p, null, now);
  const shipment = await findShipment(p);
  if (!shipment) return { result: "ignored", shipment: null };
  return HANDLERS[p.notificationType](event, p, shipment, now);
};

// Required lazily: the Pathao service requires shipment.service like this one, and only Pathao
// events need it
const pathaoWebhook = () => require("./pathaoWebhook.service");

/**
 * A Pathao event whose shipment is mid-booking (a live lease): the run that holds it settles it
 * first, so the event waits a minute in a job of its own (the original job id is taken while BullMQ
 * keeps the completed job). processedAt stays null. After MAX_DEFERRALS it is left as an error.
 */
const deferPathao = async (event, now) => {
  const { DEFER_MS, MAX_DEFERRALS } = pathaoWebhook();
  const deferrals = (event.deferrals ?? 0) + 1;
  if (deferrals > MAX_DEFERRALS) {
    await CourierWebhookEvent.updateOne({ _id: event._id }, { $set: { result: "error", error: "Shipment stayed mid-booking" } });
    await integrationState.recordWebhookError("pathao", { code: "WEBHOOK_DEFERRED_TOO_LONG", message: "A webhook waited too long for its booking to finish", now: now() });
    return { result: "error", shipmentId: null };
  }
  await CourierWebhookEvent.updateOne({ _id: event._id }, { $set: { deferrals } });
  try {
    await courierQueue.add(
      "webhook",
      { eventId: String(event._id) },
      { jobId: `${webhookJobId(event._id)}-d${deferrals}`, delay: DEFER_MS, attempts: WEBHOOK_ATTEMPTS, backoff: { type: "exponential", delay: 30000 } },
    );
  } catch {
    // The unprocessed-event sweeper cannot re-add this id: the job fails so BullMQ retries it
    console.warn(`[Courier:webhook] deferral enqueue failed event=${event._id}`);
    throw new Error("Webhook deferral failed");
  }
  return { result: "deferred", shipmentId: null };
};

/**
 * Applies one stored event and records its result. Re-run safe: an event with processedAt keeps
 * its result. A throw sets result "error" with fixed text, leaves processedAt null (so the
 * BullMQ retry runs it again) and rethrows. Runs inside the event's tenant.
 */
const processWebhookEvent = async (eventId, { now = () => new Date() } = {}) => {
  const event = await CourierWebhookEvent.findById(eventId).lean();
  if (!event) return { result: "ignored", shipmentId: null };
  if (event.processedAt) return { result: event.result, shipmentId: event.shipment ? String(event.shipment) : null };
  // Only an authenticated event is ever processed (an unauthorized row is a log line)
  if (event.authOk !== true) return { result: "ignored", shipmentId: null };

  const pathao = event.provider === "pathao";
  let outcome;
  try {
    outcome = pathao ? await pathaoWebhook().dispatch(event, now) : await dispatch(event, now);
  } catch (err) {
    if (pathao && err instanceof pathaoWebhook().DeferredWebhook) return deferPathao(event, now);
    await CourierWebhookEvent.updateOne({ _id: event._id }, { $set: { result: "error", error: "Processing failed" } }).catch(() => {});
    if (pathao) await integrationState.recordWebhookError("pathao", { now: now() });
    console.warn(`[Courier:webhook] processing failed event=${event._id}`);
    throw new Error("Webhook processing failed");
  }
  if (pathao) await integrationState.clearWebhookError("pathao");

  const shipmentId = outcome.shipment?._id ?? null;
  await CourierWebhookEvent.updateOne(
    { _id: event._id },
    { $set: { result: outcome.result, error: null, shipment: shipmentId, processedAt: now() } },
  );
  return { result: outcome.result, shipmentId: shipmentId ? String(shipmentId) : null };
};

/**
 * Queues the events whose processing never started (stored, then the enqueue failed or timed out,
 * or an E11000 repeat). Inside one tenant. An event that ran and failed has result "error" and is
 * left to a human, so a permanently failing event cannot loop. Returns how many were queued.
 */
const reenqueueUnprocessed = async ({ now = new Date(), limit = 200 } = {}) => {
  const events = await CourierWebhookEvent.find({
    processedAt: null,
    result: null,
    authOk: true,
    receivedAt: { $lt: new Date(ms(now) - REENQUEUE_AFTER_MS) },
  })
    .sort({ receivedAt: 1 })
    .limit(limit)
    .lean();
  let queued = 0;
  for (const event of events) {
    if (await enqueueWebhook(event)) queued += 1;
  }
  return queued;
};

module.exports = { processWebhookEvent, reenqueueUnprocessed };
