// Pure Steadfast webhook helpers: verify the Bearer token and HMAC signature, and parse the body.
// Node crypto only. Nothing here throws on input, and no token, signature or address value
// ever appears in a result.

const crypto = require("crypto");
const { secretEquals } = require("../../../../utils/secretCompare");

const NOTIFICATION_TYPES = [
  "delivery_status", "tracking_update", "consignment_update", "return_list_accepted", "payment_request",
  "cancel_request", "return_request", "pickup_request", "user_update",
];
const WEBHOOK_STATUSES = ["pending", "delivered", "partial_delivered", "cancelled", "unknown"];
const PREVIOUS_TOKEN_GRACE_MS = 48 * 3600000;

const MAX_TEXT = 500;
const MAX_CHANGED = 50;
const DHAKA_WALL = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;
const HAS_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// "YYYY-MM-DD HH:mm:ss" has no zone and means Asia/Dhaka (+06:00). A string with Z or an
// offset keeps its own zone. Anything else is null.
function parseDhakaTime(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  let date = null;
  const wall = DHAKA_WALL.exec(text);
  if (wall && text.includes(" ")) date = new Date(`${wall[1]}T${wall[2]}+06:00`);
  else if (HAS_ZONE.test(text)) date = new Date(text);
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

const header = (headers, name) => {
  if (!isPlainObject(headers)) return null;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key !== undefined && typeof headers[key] === "string" ? headers[key] : null;
};

const bearerOf = (headers) => {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header(headers, "authorization") || "");
  return match ? match[1] : null;
};

const toTime = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") return new Date(value).getTime();
  return NaN;
};

// signatureOk: null = not checked (the Bearer failed), false = missing or wrong.
function verifyWebhook(headers, rawBody, { token, previousToken = null, rotatedAt = null, now = () => new Date() } = {}) {
  if (typeof token !== "string" || !token) return { ok: false, authOk: false, signatureOk: null, reason: "NO_TOKEN" };

  const bearer = bearerOf(headers);
  let matched = null;
  let secret = null;
  if (bearer && secretEquals(bearer, token)) {
    matched = "current";
    secret = token;
  } else if (bearer && typeof previousToken === "string" && previousToken && secretEquals(bearer, previousToken)) {
    const rotated = toTime(rotatedAt);
    const age = toTime(now()) - rotated;
    if (!Number.isNaN(age) && age < PREVIOUS_TOKEN_GRACE_MS) {
      matched = "previous";
      secret = previousToken;
    }
  }
  if (!matched) return { ok: false, authOk: false, signatureOk: null, reason: "BAD_AUTH" };

  const given = (header(headers, "x-signature") || "").trim().toLowerCase();
  if (!given) return { ok: false, authOk: true, signatureOk: false, reason: "NO_SIGNATURE" };

  // A body that is not a Buffer (an empty POST parsed to {}, or a JSON parser ran first) counts as empty.
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.alloc(0);
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(body).digest("hex"));
  const actual = Buffer.from(given);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return { ok: false, authOk: true, signatureOk: false, reason: "BAD_SIGNATURE" };
  }
  return { ok: true, matched };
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

// Field NAMES only. A value (an address, a phone number) never gets this far.
function changedNames(body) {
  const source = body.changed ?? body.values;
  let names = [];
  if (Array.isArray(source)) names = source;
  else if (isPlainObject(source)) names = Object.keys(source);
  else if (isPlainObject(body.values)) names = Object.keys(body.values);
  return names.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().slice(0, 100)).slice(0, MAX_CHANGED);
}

function statusOf(value) {
  const s = text(value);
  if (!s) return null;
  const lower = s.toLowerCase();
  return WEBHOOK_STATUSES.includes(lower) ? lower : "unknown";
}

function parseWebhook(body) {
  const b = isPlainObject(body) ? body : {};
  const notificationType = text(b.notification_type);
  const recognised = NOTIFICATION_TYPES.includes(notificationType);

  const cancelRequest = notificationType === "cancel_request"
    ? {
      externalId: idText(b.cancel_request_id ?? b.request_id ?? b.id),
      reasonId: num(b.reason_id),
      note: text(b.note),
      verifyStatus: text(b.verify_status),
    }
    : null;
  const returnRequest = notificationType === "return_request"
    ? { externalId: idText(b.return_request_id ?? b.request_id ?? b.id), status: text(b.status)?.toLowerCase() ?? null, reason: text(b.reason) }
    : null;
  const paymentRequestId = notificationType === "payment_request"
    ? idText(b.payment_request_id ?? b.payment_id ?? b.id)
    : null;

  return {
    notificationType,
    recognised,
    consignmentId: idText(b.consignment_id),
    invoice: text(b.invoice),
    // only a delivery_status carries a parcel status; a return_request status belongs to its own part
    status: notificationType === "delivery_status" ? statusOf(b.status) : null,
    deliveryCharge: num(b.delivery_charge),
    codAmount: num(b.cod_amount),
    trackingMessage: text(b.tracking_message),
    updatedAt: parseDhakaTime(b.updated_at),
    changed: changedNames(b),
    cancelRequest,
    returnRequest,
    paymentRequestId,
  };
}

module.exports = { NOTIFICATION_TYPES, WEBHOOK_STATUSES, PREVIOUS_TOKEN_GRACE_MS, parseDhakaTime, verifyWebhook, parseWebhook };
