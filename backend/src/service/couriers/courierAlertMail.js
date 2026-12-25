// FR-OP-5 "email to owner": a newly raised courier health alert is queued once as a mail to
// the store owner. Fixed sentences only: no key, token, phone or address ever goes in a mail.
const Tenant = require("../../models/platform/tenant.model");
const User = require("../../models/user.model");
const { emailQueue } = require("../../queues/email.queue");
const { dhakaDaySlot } = require("../../queues/courier.queue");
const { runAsPlatform, runForTenant, getTenantId } = require("../../tenancy/context");

const ALERT_TEXT = {
  NO_SUCCESS_2H: "No answer from Steadfast for 2 hours. Tracking may be out of date.",
  BULK_FAILURE_RATE: "Many orders in the last bulk booking failed.",
  WEBHOOK_UNSIGNED: "Steadfast's last webhooks failed the signature check. Generate a new token and paste it into Steadfast.",
  WEBHOOK_SILENT: "No signed webhooks for 24 hours. Polling keeps statuses current.",
};

// The store name is typed by the owner and lands in HTML
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// One job per tenant, code and Dhaka day: BullMQ drops a second add with the same id. That only
// holds while the job is still in Redis, and the email queue keeps just the last 500 completed
// jobs for the whole platform, so the jobId is the second guard, not the first.
const alertJobId = (tenantId, code, now) => `courier-alert-${tenantId}-${code}-${dhakaDaySlot(now)}`;

// The first guard: a marker set with NX that lives until the Dhaka day is over (plus a margin
// for clock skew), whatever the email queue keeps.
const DAY_MS = 86400000;
const DHAKA_OFFSET_MS = 6 * 3600000; // Asia/Dhaka is UTC+6 all year
const MARKER_MARGIN_SEC = 3600;
const alertMarkerKey = (tenantId, code, now) => `p:courier:alert-mail:${tenantId}:${code}:${dhakaDaySlot(now)}`;
const alertMarkerTtlSec = (now = new Date()) => {
  const t = new Date(now).getTime();
  const endOfDhakaDay = (Math.floor((t + DHAKA_OFFSET_MS) / DAY_MS) + 1) * DAY_MS - DHAKA_OFFSET_MS;
  return Math.ceil((endOfDhakaDay - t) / 1000) + MARKER_MARGIN_SEC;
};
const redisCache = () => require("../../config/redis.config").cache;

// true = this call owns today's mail; false = already sent today. A Redis error answers true
// (fail open): one extra mail beats a missed alert, and the jobId still catches most repeats.
async function claimDay(redis, key, ttl) {
  try {
    return (await redis.set(key, "1", "EX", ttl, "NX")) === "OK";
  } catch {
    return true;
  }
}

const buildHtml = (storeName, text) =>
  `<p>${escapeHtml(storeName)}</p><p>${escapeHtml(text)}</p><p>Open Courier Settings: /courier/settings</p>`;

/**
 * Never throws. Returns "queued" | "already-sent" | "off" | "no-owner-email" | "failed".
 */
async function mailAlert(code, { tenantId = getTenantId(), now = new Date(), queue = emailQueue, redis } = {}) {
  let releaseMarker = null;
  try {
    if (process.env.COURIER_ALERT_EMAIL === "off") return "off";
    const text = ALERT_TEXT[code];
    if (!text || !tenantId) return "failed";

    const tenant = await runAsPlatform(() => Tenant.findById(tenantId).select("ownerUserId name").lean());
    if (!tenant?.ownerUserId) return "no-owner-email";
    const owner = await runForTenant(tenantId, () => User.findById(tenant.ownerUserId).select("email").lean());
    if (!owner?.email) return "no-owner-email";

    const client = redis ?? redisCache();
    const markerKey = alertMarkerKey(tenantId, code, now);
    if (!(await claimDay(client, markerKey, alertMarkerTtlSec(now)))) return "already-sent";
    releaseMarker = () => Promise.resolve(client.del(markerKey)).catch(() => {});

    const jobId = alertJobId(tenantId, code, now);
    await runForTenant(tenantId, () => queue.add(
      "send-courier-alert",
      { to: owner.email, subject: `Steadfast alert: ${tenant.name}`, html: buildHtml(tenant.name, text) },
      { jobId },
    ));
    return "queued";
  } catch {
    // The mail did not go out: free today's marker so the next raise can try again
    if (releaseMarker) await releaseMarker();
    // Fixed text only: the error could echo a connection string.
    console.warn("[Courier:alertMail] failed");
    return "failed";
  }
}

module.exports = { ALERT_TEXT, alertJobId, alertMarkerKey, alertMarkerTtlSec, mailAlert };
