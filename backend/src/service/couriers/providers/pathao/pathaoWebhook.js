// Pure Pathao webhook helpers: verify the shared secret, parse the body, build the dedupe key
// and the response header. Node crypto only. Nothing here throws on input, and no secret ever
// appears in a parse result.

const crypto = require("crypto");
const { secretEquals } = require("../../../../utils/secretCompare");
const { mapEvent } = require("./pathaoStatus");

const HEADER = "X-PATHAO-Signature";
const INTEGRATION_HEADER = "X-Pathao-Merchant-Webhook-Integration-Secret";
const PREVIOUS_SECRET_GRACE_MS = 48 * 3600000;
const RETURN_TYPES = ["return", "paid-return", "exchange", "partial-delivery"];
const STORE_EVENTS = ["store.created", "store.updated"];
const MAX_TEXT = 500;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const headerValue = (headers, name) => {
  if (!isPlainObject(headers)) return null;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key !== undefined && typeof headers[key] === "string" ? headers[key] : null;
};

const toTime = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") return new Date(value).getTime();
  return NaN;
};

// previousUntil is when the old secret stops working (rotation time + 48 h).
function verify(headers, { secret, previousSecret, previousUntil, now = () => new Date() } = {}) {
  const given = headerValue(headers, HEADER);
  if (!given) return false;
  if (secretEquals(given, secret)) return true;
  if (secretEquals(given, previousSecret)) {
    const until = toTime(previousUntil);
    const current = toTime(typeof now === "function" ? now() : now);
    return !Number.isNaN(until) && current < until;
  }
  return false;
}

function text(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_TEXT) : null;
}

// ids may arrive as numbers or strings
function idText(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return text(value);
}

function num(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function flag(value) {
  if (value === true || value === 1 || value === "1") return true;
  if (value === false || value === 0 || value === "0") return false;
  return null;
}

function timeOf(value) {
  const t = toTime(value);
  return typeof value === "string" && !Number.isNaN(t) ? new Date(t) : null;
}

function typeOf(event) {
  if (STORE_EVENTS.includes(event)) return "store";
  if (event && event.startsWith("order.") && mapEvent(event).recognised) return "order";
  return "unrecognised";
}

function parse(body) {
  const b = isPlainObject(body) ? body : {};
  const event = text(b.event);
  const type = typeOf(event);
  const returnType = text(b.return_type);
  return {
    type,
    event,
    consignmentId: idText(b.consignment_id),
    merchantOrderId: idText(b.merchant_order_id),
    storeId: num(b.store_id),
    occurredAt: timeOf(b.timestamp),
    deliveryFee: num(b.delivery_fee),
    collectedAmount: num(b.collected_amount),
    reason: text(b.reason),
    invoiceId: idText(b.invoice_id),
    returnConsignmentId: idText(b.return_consignment_id),
    returnType: RETURN_TYPES.includes(returnType) ? returnType : null,
    store: type === "store"
      ? { name: text(b.store_name), address: text(b.store_address), isActive: flag(b.is_active) }
      : null,
  };
}

// sha256 of event|consignment_id or store_id|timestamp|return_consignment_id
function dedupeKey(body) {
  const b = isPlainObject(body) ? body : {};
  const part = (v) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
  const id = part(b.consignment_id) || part(b.store_id);
  const raw = [part(b.event), id, part(b.timestamp), part(b.return_consignment_id)].join("|");
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function responseHeaders({ integration, secret } = {}) {
  const value = integration || secret;
  return value ? { [INTEGRATION_HEADER]: value } : {};
}

module.exports = { HEADER, INTEGRATION_HEADER, PREVIOUS_SECRET_GRACE_MS, verify, parse, dedupeKey, responseHeaders };
