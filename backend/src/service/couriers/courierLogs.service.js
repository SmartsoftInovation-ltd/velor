// FR-OP-1/2/4: the integration logs a seller or a platform operator reads. API rows were redacted
// when written; webhook bodies are stored as received, so they are masked here, on the way out.
// Webhook headers (and so the token and signature) are never stored and never served.

const mongoose = require("mongoose");
const CourierApiLog = require("../../models/courierApiLog.model");
const CourierWebhookEvent = require("../../models/courierWebhookEvent.model");
const { publicErrorCode } = require("./courierErrors");

const MASK = /phone|address|name|email/i;
// Defence in depth: a credential in a stored body is never served either
const SECRET = /key|secret|token|signature|authorization|password/i;
const REDACTED = "<redacted>";
const MAX_DEPTH = 8;

const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);

// Everything under a `values` key is customer data: keep the key names, hide every value
function maskValues(value) {
  if (Array.isArray(value)) return value.map(() => REDACTED);
  if (isPlain(value)) return Object.fromEntries(Object.keys(value).map((k) => [k, REDACTED]));
  return REDACTED;
}

/** Deep copy of `body` with personal and secret keys, and every value under `values`, hidden. Pure. */
function maskBody(body, depth = 0) {
  if (body === null || body === undefined) return body ?? null;
  // A body stored as text (a raw or JSON string) cannot be masked key by key, so it is hidden
  // whole. Only at the top: a nested string such as `note: "ok"` is an ordinary value.
  if (typeof body === "string") return depth === 0 ? REDACTED : body;
  if (typeof body !== "object" || body instanceof Date) return body;
  if (depth > MAX_DEPTH) return "[depth]";
  if (Array.isArray(body)) return body.map((v) => maskBody(v, depth + 1));
  const out = {};
  for (const [key, val] of Object.entries(isPlain(body) && body.toObject ? body.toObject() : body)) {
    if (MASK.test(key) || SECRET.test(key)) out[key] = REDACTED;
    else if (key === "values") out[key] = maskValues(val);
    else out[key] = maskBody(val, depth + 1);
  }
  return out;
}

const oid = (id) => new mongoose.Types.ObjectId(id);
const idOf = (v) => (v ? String(v._id ?? v) : null);

const range = (from, to) => (from || to ? { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lte: new Date(to) } : {}) } : null);

function apiItem(row) {
  return {
    id: String(row._id),
    operation: row.operation,
    method: row.method ?? null,
    path: row.path ?? null,
    httpStatus: row.httpStatus ?? null,
    ok: row.ok,
    durationMs: row.durationMs ?? null,
    errorCode: publicErrorCode(row.errorCode ?? null),
    shipmentId: idOf(row.shipment),
    invoice: row.shipment?.invoice ?? null,
    createdAt: row.createdAt,
    request: maskBody(row.request),
    response: maskBody(row.response),
  };
}

const webhookItem = (row, canSeeBody) => ({
  id: String(row._id),
  receivedAt: row.receivedAt,
  authOk: row.authOk ?? null,
  signatureOk: row.signatureOk ?? null,
  result: row.result ?? null,
  parsed: {
    notificationType: row.parsed?.notificationType ?? null,
    consignmentId: row.parsed?.consignmentId ?? null,
    invoice: row.parsed?.invoice ?? null,
    status: row.parsed?.status ?? null,
    updatedAt: row.parsed?.updatedAt ?? null,
  },
  shipmentId: idOf(row.shipment),
  body: canSeeBody ? maskBody(row.body) : null,
});

/**
 * Keyset page (_id, newest first) of one store's call or webhook log. Runs inside a tenant
 * context. canSeeBody: only the owner role and platform operators; others get body null.
 */
async function listLogs({ provider, type = "api", ok, from, to, shipmentId, cursor, limit = 50 } = {}, { canSeeBody = false } = {}) {
  const isApi = type === "api";
  const Model = isApi ? CourierApiLog : CourierWebhookEvent;
  const clauses = [];
  if (provider) clauses.push({ provider });
  if (ok !== undefined) clauses.push(isApi ? { ok } : { authOk: ok });
  const dates = range(from, to);
  if (dates) clauses.push({ [isApi ? "createdAt" : "receivedAt"]: dates });
  if (shipmentId) clauses.push({ shipment: oid(shipmentId) });
  if (cursor) clauses.push({ _id: { $lt: oid(cursor) } });

  let query = Model.find(clauses.length ? { $and: clauses } : {}).sort({ _id: -1 }).limit(limit + 1);
  if (isApi) query = query.populate("shipment", "invoice");
  const rows = await query.lean();
  const page = rows.slice(0, limit);
  return {
    items: page.map((row) => (isApi ? apiItem(row) : webhookItem(row, canSeeBody))),
    nextCursor: rows.length > limit ? String(page[page.length - 1]._id) : null,
  };
}

module.exports = { MASK, maskBody, listLogs };
