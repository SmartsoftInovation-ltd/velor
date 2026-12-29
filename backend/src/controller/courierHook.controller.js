const crypto = require("crypto");
const { asynchandeler } = require("../lib/asyncHandeler");
const { getTenantId } = require("../tenancy/context");
const settings = require("../settings/settings.service");
const CourierWebhookEvent = require("../models/courierWebhookEvent.model");
const { steadfastProvider } = require("../service/couriers/providers/steadfast/steadfastProvider");
const integrationState = require("../service/couriers/courierIntegrationState.service");
const { enqueueWebhook } = require("../queues/courier.queue");
const courierController = require("./courier.controller");
const rateLimits = require("../middleware/rateLimit.middleware");

// W1 (ADR-017): the signed Steadfast webhook receiver. It faces the internet, so:
//  - the raw bytes (express.raw on this path only) are what the HMAC covers;
//  - bad auth is always a 401, never a 5xx, and never reveals which check failed;
//  - nothing from a header, the body or an error object is ever logged: only fixed text;
//  - headers are stored through an allowlist, so the token and the signature never reach Mongo.
const ALLOWED_HEADERS = ["user-agent", "content-type", "content-length", "idempotency-key"];
const MAX_HEADER_VALUE = 200;
const UNAUTH_WINDOW_SECONDS = 60;
const UNAUTH_REDIS_TIMEOUT_MS = 250;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const allowlisted = (headers) => {
  const out = {};
  for (const name of ALLOWED_HEADERS) {
    const value = headers?.[name];
    if (typeof value === "string") out[name] = value.slice(0, MAX_HEADER_VALUE);
  }
  return out;
};

const unauthorized = (res) => res.status(401).json({ status: "error", message: "Unauthorized" });

// One stored row per store per minute, so a flood of bad requests cannot fill the collection.
// Entirely best effort: Redis or Mongo trouble never turns a 401 into a 5xx.
async function recordUnauthorized(req, raw, verdict) {
  try {
    const { cache } = require("../config/redis.config");
    // A 401 must go out fast even while Redis is down (its retries can take 10-20 s)
    if (cache.status !== "ready") return;
    let timer;
    const claimed = await Promise.race([
      cache.set(`p:courier:hook:unauth:${getTenantId()}`, "1", "EX", UNAUTH_WINDOW_SECONDS, "NX"),
      new Promise((resolve) => { timer = setTimeout(resolve, UNAUTH_REDIS_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    if (claimed !== "OK") return;
    await CourierWebhookEvent.create({
      provider: "steadfast",
      receivedAt: new Date(),
      authOk: verdict.authOk,
      signatureOk: verdict.signatureOk,
      result: "unauthorized",
      dedupeKey: `unauth:${sha256(raw)}`,
      headers: allowlisted(req.headers),
      body: null,
      sourceIp: req.ip,
    });
  } catch {
    // a duplicate unauth row (same bytes again) or a store problem: nothing to do
  }
}

// The legacy handler, behind the same raw parser. A body parsed upstream (an object) is used as is.
async function handleLegacy(req, res) {
  // The per-IP limit the global limiter no longer applies to this path; it answers a 429 itself
  let passed = false;
  let failure = null;
  await rateLimits.legacySteadfastHookLimiter(req, res, (err) => {
    if (err) failure = err;
    else passed = true;
  });
  if (failure) throw failure;
  if (!passed) return undefined;
  if (Buffer.isBuffer(req.body)) {
    let parsed = {};
    if (req.body.length && req.is("json")) {
      try {
        parsed = JSON.parse(req.body.toString("utf8"));
      } catch {
        return res.status(400).json({ status: "error", message: "Invalid JSON" });
      }
      // express.json only accepted objects and arrays
      if (parsed === null || typeof parsed !== "object") {
        return res.status(400).json({ status: "error", message: "Invalid JSON" });
      }
    }
    req.body = parsed;
  }
  return courierController.handleSteadfastHook(req, res);
}

const handleSteadfast = asynchandeler(async (req, res) => {
  const tenantId = getTenantId();
  const { steadfast } = await settings.getSettings(tenantId);
  if (!steadfast.courierV2) return handleLegacy(req, res);

  // No raw bytes (an empty POST, or a body parsed upstream): verifyWebhook counts them as empty
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

  const live = steadfast.enabled && steadfast.webhookToken;
  // The rotation time is an internal field (F10): getSettings leaves it out
  const { webhookTokenRotatedAt } = await settings.getInternalValues(tenantId, "steadfast");
  const verdict = steadfastProvider.verifyWebhook(req.headers, req.body, {
    token: live ? steadfast.webhookToken : null,
    previousToken: steadfast.webhookTokenPrevious || null,
    rotatedAt: webhookTokenRotatedAt || null,
  });
  if (!verdict.ok) {
    // Past the store's unauthenticated budget: refused cheaply, nothing stored
    if (!(await rateLimits.hookFailureBudget(req.params.webhookKey))) {
      return res.status(429).json({ status: "error", message: "Too many requests" });
    }
    await recordUnauthorized(req, raw, verdict);
    return unauthorized(res);
  }

  let body = null;
  let parsed = { notificationType: null };
  try {
    body = JSON.parse(raw.toString("utf8"));
    const p = steadfastProvider.parseWebhook(req.headers, body);
    parsed = {
      notificationType: p.notificationType,
      consignmentId: p.consignmentId,
      invoice: p.invoice,
      status: p.status,
      deliveryCharge: p.deliveryCharge,
      codAmount: p.codAmount,
      updatedAt: p.updatedAt,
    };
  } catch {
    body = null;
    parsed = { notificationType: null };
  }
  const unrecognised = body === null;

  const key = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim().slice(0, 200) : "";
  const dedupeKey = key ? `steadfast:${key}` : `steadfast:sha256:${sha256(raw)}`;

  let event;
  try {
    event = await CourierWebhookEvent.create({
      provider: "steadfast",
      receivedAt: new Date(),
      authOk: true,
      signatureOk: true,
      dedupeKey,
      headers: allowlisted(req.headers),
      body,
      sourceIp: req.ip,
      parsed,
      ...(unrecognised ? { result: "unrecognised", processedAt: new Date() } : {}),
    });
  } catch (err) {
    // Steadfast retries a 5xx, so a repeat of an event we already hold is a plain 200
    if (err && err.code === 11000) return res.status(200).json({ status: "success" });
    console.error("[Courier:webhook] could not store the event");
    return res.status(503).json({ status: "error" });
  }

  await integrationState.recordWebhook("steadfast", { signed: true });
  if (!unrecognised) await enqueueWebhook(event);
  return res.status(200).json({ status: "success" });
});

module.exports = { ALLOWED_HEADERS, handleSteadfast };
