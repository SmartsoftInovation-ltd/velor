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

// One job per tenant, code and Dhaka day: BullMQ drops a second add with the same id, so a
// clear and re-raise the same day does not mail twice.
const alertJobId = (tenantId, code, now) => `courier-alert-${tenantId}-${code}-${dhakaDaySlot(now)}`;

const buildHtml = (storeName, text) =>
  `<p>${escapeHtml(storeName)}</p><p>${escapeHtml(text)}</p><p>Open Courier Settings: /courier/settings</p>`;

/**
 * Never throws. Returns "queued" | "off" | "no-owner-email" | "failed".
 */
async function mailAlert(code, { tenantId = getTenantId(), now = new Date(), queue = emailQueue } = {}) {
  try {
    if (process.env.COURIER_ALERT_EMAIL === "off") return "off";
    const text = ALERT_TEXT[code];
    if (!text || !tenantId) return "failed";

    const tenant = await runAsPlatform(() => Tenant.findById(tenantId).select("ownerUserId name").lean());
    if (!tenant?.ownerUserId) return "no-owner-email";
    const owner = await runForTenant(tenantId, () => User.findById(tenant.ownerUserId).select("email").lean());
    if (!owner?.email) return "no-owner-email";

    const jobId = alertJobId(tenantId, code, now);
    await runForTenant(tenantId, () => queue.add(
      "send-courier-alert",
      { to: owner.email, subject: `Steadfast alert: ${tenant.name}`, html: buildHtml(tenant.name, text) },
      { jobId },
    ));
    return "queued";
  } catch {
    // Fixed text only: the error could echo a connection string.
    console.warn("[Courier:alertMail] failed");
    return "failed";
  }
}

module.exports = { ALERT_TEXT, alertJobId, mailAlert };
