// Writes one redacted CourierApiLog row per Steadfast HTTP attempt (FR-OP-1). The client reports
// calls through its onCall hook, so providers/** never touch Mongo. A log write must never
// change a booking, so every failure here is swallowed after one fixed warning.

const CourierApiLog = require("../../models/courierApiLog.model");
const { redact } = require("./courierLog");

const MAX_BODY_CHARS = 8192;

// Redacted value, or a truncated preview when its JSON is too long for one log row.
function clip(value) {
  if (value === undefined) return null;
  const safe = redact(value);
  const json = JSON.stringify(safe);
  if (json === undefined || json.length <= MAX_BODY_CHARS) return safe;
  return { truncated: true, preview: json.slice(0, MAX_BODY_CHARS) };
}

async function recordCall(entry, { shipmentId = null, batchId = null } = {}) {
  try {
    await CourierApiLog.create({
      provider: entry.provider,
      operation: entry.operation,
      method: entry.method,
      path: entry.path,
      httpStatus: entry.httpStatus,
      ok: entry.ok,
      durationMs: entry.durationMs,
      errorCode: entry.errorCode,
      attempt: entry.attempt,
      shipment: shipmentId,
      batch: batchId,
      request: clip({ params: entry.params, body: entry.request }),
      response: clip(entry.response),
    });
  } catch {
    // Fixed text only: the error could echo a payload.
    console.warn("[Courier:apilog] write failed");
  }
}

const createCallRecorder = ({ shipmentId = null, batchId = null } = {}) =>
  (entry) => recordCall(entry, { shipmentId, batchId });

module.exports = { MAX_BODY_CHARS, clip, recordCall, createCallRecorder };
