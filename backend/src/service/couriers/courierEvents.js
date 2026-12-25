// Courier events for the dashboards. Any process (API or worker:courier)
// publishes on the Redis channel `<queue prefix>:courier-events`; the API process subscribes
// and hands each message to emitToTenant (a no-op in a worker, which has no
// socket server). Payloads are built from an allowlist, field by field, so a
// key, phone or address can never ride along. A message without a string
// tenantId is dropped: an event never crosses stores.

const IORedis = require("ioredis");
const { getTenantId } = require("../../tenancy/context");
const { queuePrefix } = require("../../queues/prefix");

// Built at call time, like queuePrefix: Redis pub/sub ignores the database index, so a test run
// and a live server on one Redis would otherwise hear each other's events. Restart the API and
// the worker together after changing NODE_ENV, or they stop hearing each other.
const channel = () => `${queuePrefix()}:courier-events`;
const EVENTS = Object.freeze({
  SHIPMENT_UPDATED: "courier:shipment-updated",
  INTEGRATION_STATUS: "courier:integration-status",
  BATCH_PROGRESS: "courier:batch-progress",
});
const COUNT_FIELDS = ["booked", "failed", "skipped", "pending", "checking"];
const PAYLOAD_FIELDS = {
  "courier:shipment-updated": ["shipmentId", "orderId", "status", "providerStatus", "trackingCode"],
  "courier:integration-status": ["provider", "authStatus", "pausedUntil", "pauseReason", "providerSuspended", "alerts"],
  "courier:batch-progress": ["batchId", "status", "counts"],
};

const WARN_DROPPED = "[Courier:events] dropped";
const WARN_SUBSCRIBER = "[Courier:events] subscriber error";
const WARN_FAILED = "[Courier:events] publish failed";

const isKnownEvent = (event) => Object.prototype.hasOwnProperty.call(PAYLOAD_FIELDS, event);

function countsOf(counts) {
  const out = {};
  for (const key of COUNT_FIELDS) {
    // A counter is a tally: Infinity or a negative value (a drifted $inc) shows as 0
    const n = Number(counts?.[key]);
    out[key] = Number.isFinite(n) && n >= 0 ? n : 0;
  }
  return out;
}

const MAX_ALERTS = 4;

// Rebuilt item by item, like counts: only a code and a time string can pass
function alertsOf(alerts) {
  if (!Array.isArray(alerts)) return [];
  return alerts.slice(0, MAX_ALERTS).map((a) => ({
    code: String(a?.code ?? ""),
    at: a?.at == null ? null : String(a.at),
  }));
}

function pick(event, payload) {
  const source = payload && typeof payload === "object" ? payload : {};
  const out = {};
  for (const field of PAYLOAD_FIELDS[event]) {
    if (source[field] !== undefined) out[field] = source[field];
  }
  // counts is rebuilt field by field: a nested extra key must not ride along
  if (event === EVENTS.BATCH_PROGRESS && "counts" in out) out.counts = countsOf(out.counts);
  if (event === EVENTS.INTEGRATION_STATUS && "alerts" in out) out.alerts = alertsOf(out.alerts);
  return out;
}

function shipmentUpdatedPayload(shipment) {
  const s = shipment;
  return {
    shipmentId: String(s._id),
    orderId: String(s.order?._id ?? s.order),
    status: s.status,
    providerStatus: s.providerStatus ?? null,
    trackingCode: s.trackingCode ?? null,
  };
}

function integrationStatusPayload(provider, health) {
  const h = health || {};
  return {
    provider,
    authStatus: h.authStatus,
    pausedUntil: h.pausedUntil,
    pauseReason: h.pauseReason,
    providerSuspended: h.providerSuspended,
    alerts: alertsOf(h.alerts),
  };
}

function batchProgressPayload(batch) {
  return { batchId: String(batch._id), status: batch.status, counts: countsOf(batch.counts) };
}

// Never throws. Resolves true once the message went to Redis.
async function publish(tenantId, event, payload, { redis } = {}) {
  if (!tenantId || !isKnownEvent(event)) {
    console.warn(WARN_DROPPED);
    return false;
  }
  try {
    // Resolved on first use: requiring redis.config opens a connection.
    const client = redis || require("../../config/redis.config").cache;
    await client.publish(channel(), JSON.stringify({ tenantId: String(tenantId), event, payload: pick(event, payload) }));
    return true;
  } catch {
    console.warn(WARN_FAILED);
    return false;
  }
}

function publishShipmentUpdated(shipment, opts) {
  return publish(getTenantId() ?? shipment.tenantId, EVENTS.SHIPMENT_UPDATED, shipmentUpdatedPayload(shipment), opts);
}

function publishBatchProgress(batch, opts) {
  return publish(getTenantId() ?? batch.tenantId, EVENTS.BATCH_PROGRESS, batchProgressPayload(batch), opts);
}

let subscriberPromise = null;

function handleMessage(message, emit) {
  let data;
  try {
    data = JSON.parse(message);
  } catch {
    return;
  }
  if (!data || typeof data.tenantId !== "string" || data.tenantId === "" || !isKnownEvent(data.event)) return;
  try {
    emit(data.tenantId, data.event, pick(data.event, data.payload));
  } catch {
    // a failing socket emit must not stop later messages
  }
}

// One subscriber per process; a second call returns the same one.
function startCourierEventsBridge({
  redisUrl = process.env.REDIS_URL,
  emit = require("../../socket/socket").emitToTenant,
} = {}) {
  if (subscriberPromise) return subscriberPromise;
  const topic = channel();
  const subscriber = new IORedis(redisUrl);
  subscriber.on("error", () => console.warn(WARN_SUBSCRIBER));
  subscriber.on("message", (received, message) => {
    if (received === topic) handleMessage(message, emit);
  });
  subscriberPromise = subscriber.subscribe(topic).then(
    () => subscriber,
    (err) => {
      subscriberPromise = null;
      subscriber.disconnect();
      throw err;
    },
  );
  return subscriberPromise;
}

async function stopCourierEventsBridge() {
  if (!subscriberPromise) return;
  const pending = subscriberPromise;
  subscriberPromise = null;
  try {
    const subscriber = await pending;
    await subscriber.quit();
  } catch {
    // already closed
  }
}

module.exports = {
  channel,
  EVENTS,
  shipmentUpdatedPayload,
  integrationStatusPayload,
  batchProgressPayload,
  publish,
  publishShipmentUpdated,
  publishBatchProgress,
  startCourierEventsBridge,
  stopCourierEventsBridge,
};
