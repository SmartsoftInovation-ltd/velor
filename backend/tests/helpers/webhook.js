// Test helpers for signed Steadfast webhooks. Only fake placeholder tokens live here.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const DEFAULT_TOKEN = "test-webhook-token";
const DIR = path.join(__dirname, "../fixtures/steadfast/webhooks");

// Hex HMAC-SHA256 of the exact bytes, keyed by the token.
const signWebhook = (raw, token = DEFAULT_TOKEN) => crypto.createHmac("sha256", token).update(raw).digest("hex");

function webhookHeaders(raw, { token = DEFAULT_TOKEN, idempotencyKey = "idem-1", signature } = {}) {
  return {
    authorization: `Bearer ${token}`,
    "x-signature": signature !== undefined ? signature : signWebhook(raw, token),
    "idempotency-key": idempotencyKey,
    "content-type": "application/json",
    "user-agent": "Steadfast-Webhook/1.0",
  };
}

function loadWebhookFixture(name) {
  if (!/^[\w.]+$/.test(String(name))) throw new Error(`Unknown webhook fixture: ${name}`);
  const { source, body } = JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), "utf8"));
  return { source, body, raw: JSON.stringify(body) };
}

module.exports = { DEFAULT_TOKEN, signWebhook, webhookHeaders, loadWebhookFixture };
