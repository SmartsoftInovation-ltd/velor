// One place that formats courier log lines and redacts objects, so no courier
// code ever prints a header or key. Only the formatted string is ever logged.

const SECRET_KEY = /^(api[-_]?key|secret[-_]?key|authorization|x-signature|password|token|webhook[-_]?token|secret|client[-_]?secret|access[-_]?token|refresh[-_]?token|x-pathao-signature|x-pathao-merchant-webhook-integration-secret)$/i;
const PHONE_KEYS = new Set(["recipient_phone", "alternative_phone", "phone", "contact_number",
  "recipient_secondary_phone", "secondary_contact", "otp_number"]);
const MAX_DEPTH = 8;

function formatCallLine({ provider, operation, httpStatus, ms, shipmentId, errorCode, attempt }) {
  let line = `[Courier:${provider}] ${operation} ${httpStatus ?? "ERR"} ${Math.round(ms)}ms shipment=${shipmentId || "-"}`;
  if (errorCode) line += ` code=${errorCode}`;
  if (attempt > 1) line += ` attempt=${attempt}`;
  return line;
}

function logCall(fields) {
  const line = formatCallLine(fields);
  if (fields.errorCode) console.warn(line);
  else console.log(line);
}

function maskPhone(value) {
  if (typeof value !== "string" || value.length < 5) return value;
  return value.slice(0, 2) + "*".repeat(value.length - 4) + value.slice(-2);
}

function isPlainObject(v) {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function redact(value, depth = 0) {
  if (value === null || typeof value !== "object") return value;
  if (depth > MAX_DEPTH) return "[depth]";
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (!isPlainObject(value)) return "[object]";
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) out[key] = "[redacted]";
    else if (PHONE_KEYS.has(key) && typeof val === "string") out[key] = maskPhone(val);
    else out[key] = redact(val, depth + 1);
  }
  return out;
}

module.exports = { formatCallLine, logCall, maskPhone, redact };
