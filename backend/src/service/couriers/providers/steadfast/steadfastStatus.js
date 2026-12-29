// Pure status table for Steadfast (ADR-016). No I/O. Never throws on input.
const { SHIPMENT_STATUSES, SHIPMENT_BUCKETS } = require("../CourierProvider");

const STEADFAST_STATUSES = Object.freeze([
  "in_review", "pending", "hold",
  "delivered_approval_pending", "partial_delivered_approval_pending",
  "cancelled_approval_pending", "unknown_approval_pending",
  "delivered", "partial_delivered", "cancelled", "exceptional", "unknown",
]);

// Steadfast really spells it "proccessing"; the correct spelling is deliberately unrecognised.
const STEADFAST_RETURN_STATUSES = Object.freeze([
  "partial_delivered_return_proccessing", "partial_delivered_return_rider_assigned", "partial_delivered_return_received",
  "cancelled_return_proccessing", "cancelled_return_rider_assigned", "cancelled_return_received",
]);

const APPROVAL_PENDING_STATUSES = Object.freeze(STEADFAST_STATUSES.filter((s) => s.endsWith("_approval_pending")));

const ret = (origin, stage) => ({ stage, origin });
const TABLE = {
  in_review: { status: "booked", bucket: "booked", final: false, confirmed: true },
  pending: { status: "in_transit", bucket: "in_transit", final: false, confirmed: true },
  hold: { status: "on_hold", bucket: "in_transit", final: false, confirmed: true },
  delivered_approval_pending: { status: "awaiting_approval", bucket: "awaiting_approval", final: false, confirmed: false, reportedOutcome: "delivered" },
  partial_delivered_approval_pending: { status: "awaiting_approval", bucket: "awaiting_approval", final: false, confirmed: false, reportedOutcome: "partially_delivered" },
  cancelled_approval_pending: { status: "awaiting_approval", bucket: "awaiting_approval", final: false, confirmed: false, reportedOutcome: "cancelled" },
  unknown_approval_pending: { status: "exception", bucket: "exception", final: false, confirmed: false },
  delivered: { status: "delivered", bucket: "final", final: true, confirmed: true },
  partial_delivered: { status: "partially_delivered", bucket: "final", final: true, confirmed: true, awaitsReturn: true },
  cancelled: { status: "cancelled", bucket: "final", final: true, confirmed: true, awaitsReturn: true },
  exceptional: { status: "exception", bucket: "exception", final: false, confirmed: false },
  unknown: { status: "exception", bucket: "exception", final: false, confirmed: false },
  // A return keeps the final status and only moves the bucket; it is not a regression.
  partial_delivered_return_proccessing: { status: "partially_delivered", bucket: "returning", final: true, confirmed: true, returnProgress: ret("partially_delivered", "processing") },
  partial_delivered_return_rider_assigned: { status: "partially_delivered", bucket: "returning", final: true, confirmed: true, returnProgress: ret("partially_delivered", "rider_assigned") },
  partial_delivered_return_received: { status: "partially_delivered", bucket: "returned", final: true, confirmed: true, returnProgress: ret("partially_delivered", "received") },
  cancelled_return_proccessing: { status: "cancelled", bucket: "returning", final: true, confirmed: true, returnProgress: ret("cancelled", "processing") },
  cancelled_return_rider_assigned: { status: "cancelled", bucket: "returning", final: true, confirmed: true, returnProgress: ret("cancelled", "rider_assigned") },
  cancelled_return_received: { status: "cancelled", bucket: "returned", final: true, confirmed: true, returnProgress: ret("cancelled", "received") },
};

// Fail at require time if the table drifts from the provider contract.
for (const [key, row] of Object.entries(TABLE)) {
  if (!SHIPMENT_STATUSES.includes(row.status) || !SHIPMENT_BUCKETS.includes(row.bucket)) {
    throw new Error(`steadfastStatus: row "${key}" uses a status or bucket outside the CourierProvider contract`);
  }
}

const isReturnStatus = (s) => typeof s === "string" && STEADFAST_RETURN_STATUSES.includes(s.trim().toLowerCase());

function mapStatus(providerStatus) {
  const normalised = typeof providerStatus === "string" && providerStatus.trim()
    ? providerStatus.trim().toLowerCase()
    : null;
  const row = normalised !== null && Object.prototype.hasOwnProperty.call(TABLE, normalised) ? TABLE[normalised] : null;
  if (!row) {
    return { providerStatus: normalised, status: "exception", bucket: "exception", final: false, confirmed: false, recognised: false };
  }
  const out = { providerStatus: normalised, ...row, recognised: true };
  if (row.returnProgress) out.returnProgress = { ...row.returnProgress };
  return out;
}

module.exports = { STEADFAST_STATUSES, STEADFAST_RETURN_STATUSES, APPROVAL_PENDING_STATUSES, mapStatus, isReturnStatus };
