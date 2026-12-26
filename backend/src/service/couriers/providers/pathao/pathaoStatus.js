// Pure status table for Pathao (PTH-007). No I/O. Never throws on input.
// Source of truth: plan/pathao/04-api-guide/business-rules/status-lifecycle.md. Pathao publishes
// no status list, so every mapping here is ours and needs business sign-off.
const { SHIPMENT_STATUSES, SHIPMENT_BUCKETS } = require("../CourierProvider");

// status null = shipment status unchanged; bucket null = no bucket change; rank null = never applied.
const row = (status, bucket, final, rank, extra = {}) => ({ status, bucket, final, rank, ...extra });
const NONE = row(null, null, false, null);

const EVENT_TABLE = Object.freeze({
  "order.created": row("booked", "booked", false, 10),
  "order.updated": NONE, // triggers one order-info read upstream
  "order.pickup-requested": row("booked", "booked", false, 11),
  "order.assigned-for-pickup": row("booked", "booked", false, 12),
  "order.pickup-failed": row("exception", "exception", false, 13),
  // Parcel never left the merchant: nothing to return.
  "order.pickup-cancelled": row("cancelled", "final", true, 90),
  "order.picked": row("in_transit", "in_transit", false, 20),
  "order.at-the-sorting-hub": row("in_transit", "in_transit", false, 21),
  "order.in-transit": row("in_transit", "in_transit", false, 22),
  "order.received-at-last-mile-hub": row("in_transit", "in_transit", false, 23),
  "order.assigned-for-delivery": row("in_transit", "in_transit", false, 24),
  "order.on-hold": row("on_hold", "in_transit", false, 25),
  "order.delivery-failed": row("on_hold", "in_transit", false, 25, { deliveryFailed: true }),
  "order.delivered": row("delivered", "final", true, 50),
  "order.partial-delivery": row("partially_delivered", "final", true, 50, { awaitsReturn: true }),
  "order.exchanged": row("delivered", "final", true, 50, { exchange: true, awaitsReturn: true }),
  // Returns keep the final status and only move the bucket.
  "order.returned": row("cancelled", "returning", true, 60, { awaitsReturn: true, returnStage: "processing" }),
  "order.paid-return": row("cancelled", "returning", true, 60, { awaitsReturn: true, returnStage: "processing" }),
  "order.return-id-created": row(null, "returning", true, 70, { returnStage: "processing" }),
  "order.return-in-transit": row(null, "returning", true, 71, { returnStage: "in_transit" }),
  "order.returned-to-merchant": row(null, "returned", true, 80, { returnStage: "received" }),
  "order.paid": NONE, // payment invoice: no status change
  "store.created": NONE,
  "store.updated": NONE,
});

// Order-info `order_status_slug`; only Pending is documented. Extend when Pathao publishes the list.
const SLUG_TABLE = Object.freeze({
  Pending: row("booked", "booked", false, 10),
});

// Fail at require time if a table drifts from the provider contract.
for (const [key, r] of [...Object.entries(EVENT_TABLE), ...Object.entries(SLUG_TABLE)]) {
  const badStatus = r.status !== null && !SHIPMENT_STATUSES.includes(r.status);
  const badBucket = r.bucket !== null && !SHIPMENT_BUCKETS.includes(r.bucket);
  if (badStatus || badBucket) {
    throw new Error(`pathaoStatus: row "${key}" uses a status or bucket outside the CourierProvider contract`);
  }
}

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function build(r, recognised) {
  const out = {
    status: r.status,
    bucket: r.bucket,
    final: r.final,
    rank: r.rank,
    flags: { deliveryFailed: !!r.deliveryFailed, exchange: !!r.exchange, awaitsReturn: !!r.awaitsReturn },
    recognised,
  };
  if (r.returnStage) out.returnStage = r.returnStage;
  return out;
}

function mapEvent(event) {
  const key = typeof event === "string" ? event.trim() : null;
  if (key !== null && has(EVENT_TABLE, key)) return build(EVENT_TABLE[key], true);
  return build(NONE, false);
}

function mapStatus(slug) {
  const key = typeof slug === "string" ? slug.trim().toLowerCase() : null;
  const hit = key === null ? undefined : Object.keys(SLUG_TABLE).find((k) => k.toLowerCase() === key);
  return hit ? build(SLUG_TABLE[hit], true) : build(NONE, false);
}

const time = (t) => {
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
};

// current / incoming: { rank, timestamp }. Never regress: higher rank wins, equal rank needs a newer timestamp.
function shouldApply(current, incoming) {
  if (!incoming || typeof incoming.rank !== "number") return false;
  if (!current || typeof current.rank !== "number") return true;
  if (incoming.rank !== current.rank) return incoming.rank > current.rank;
  const inc = time(incoming.timestamp);
  if (inc === null) return false;
  const cur = time(current.timestamp);
  return cur === null || inc > cur;
}

module.exports = { EVENT_TABLE, SLUG_TABLE, mapEvent, mapStatus, shouldApply };
