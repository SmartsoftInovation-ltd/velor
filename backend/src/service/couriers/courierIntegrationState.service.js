// Per-store courier health (FR-CM-7): whether the keys work, whether the account is restricted
// and whether Steadfast has paused this key. The client's account events and successful calls
// feed it; bookings read it first so a paused or failed store is refused without any HTTP.
// Everything runs inside a tenant context (the model is tenant-scoped).

const { createHash } = require("crypto");
const CourierIntegrationState = require("../../models/courierIntegrationState.model");
const { customError } = require("../../lib/CustomError");
const { getTenantId } = require("../../tenancy/context");
const { createPauseStore } = require("./courierPauseStore");
const courierEvents = require("./courierEvents");
const { getProvider } = require("./providers");

// A healthy store makes many calls in a row; one write per half minute is enough.
const SUCCESS_DEBOUNCE_MS = 30000;

// UNKNOWN_BOOKING_24H (Pathao): a booking still unconfirmed a day later needs staff to check the portal
const ALERT_CODES = ["NO_SUCCESS_2H", "BULK_FAILURE_RATE", "WEBHOOK_UNSIGNED", "WEBHOOK_SILENT", "UNKNOWN_BOOKING_24H"];

const defaults = (provider) => ({
  provider,
  authStatus: "unknown",
  lastAuthErrorAt: null,
  lastSuccessAt: null,
  lastWebhookAt: null,
  lastSignedWebhookAt: null,
  lastWebhookError: null,
  pausedUntil: null,
  pauseReason: null,
  consecutiveFailures: 0,
  lastError: null,
});

async function getState(provider) {
  const doc = await CourierIntegrationState.findOne({ provider }).lean();
  return doc || defaults(provider);
}

// Staff-facing texts come from the provider (accountMessages); codes and statuses are shared.
const messagesFor = (provider) => getProvider(provider).accountMessages();

async function assertCanCall(provider, { now = new Date() } = {}) {
  const state = await getState(provider);
  if (state.authStatus === "failed") {
    throw new customError(messagesFor(provider).auth_failed, 502, "COURIER_AUTH_FAILED");
  }
  if (state.authStatus === "restricted") {
    throw new customError(messagesFor(provider).restricted, 502, "COURIER_ACCOUNT_RESTRICTED");
  }
  if (state.pausedUntil && new Date(state.pausedUntil).getTime() > now.getTime()) {
    const err = new customError(messagesFor(provider).lockout, 503, "COURIER_RATE_LIMITED");
    err.data = { retryAt: new Date(state.pausedUntil).toISOString() };
    throw err;
  }
}

// Upsert; two concurrent first writes can both try to insert, so the loser retries as a plain update.
async function write(provider, update) {
  try {
    await CourierIntegrationState.updateOne({ provider }, update, { upsert: true });
  } catch (err) {
    if (err && err.code === 11000) {
      await CourierIntegrationState.updateOne({ provider }, update);
      return;
    }
    throw err;
  }
}

const ERROR_CODES = {
  auth_failed: "COURIER_AUTH_FAILED",
  restricted: "COURIER_ACCOUNT_RESTRICTED",
  lockout: "COURIER_RATE_LIMITED",
};
const lastErrorOf = (provider, type, at) => ({ code: ERROR_CODES[type], message: messagesFor(provider)[type], at });

async function recordAccountEvent(provider, event, { now = new Date() } = {}) {
  try {
    const type = event && event.type;
    let update;
    if (type === "auth_failed" || type === "restricted") {
      update = {
        $set: {
          authStatus: type === "auth_failed" ? "failed" : "restricted",
          pauseReason: type === "auth_failed" ? "auth" : "restricted",
          lastAuthErrorAt: now,
          lastError: lastErrorOf(provider, type, now),
        },
        $inc: { consecutiveFailures: 1 },
      };
    } else if (type === "lockout") {
      update = {
        $set: {
          pausedUntil: new Date(event.until),
          pauseReason: "lockout",
          lastError: lastErrorOf(provider, "lockout", now),
        },
        $inc: { consecutiveFailures: 1 },
      };
    } else if (type === "suspended") {
      // Provider-wide suspension stays in Redis; the store only remembers the last error.
      update = { $set: { lastError: { code: "COURIER_SUSPENDED", message: event.message, at: now } } };
    } else {
      return;
    }
    await write(provider, update);
  } catch {
    console.warn("[Courier:state] write failed");
    return;
  }
  // A suspension only touched lastError, which the dashboards do not show
  if (event.type !== "suspended") await publishHealth(provider);
}

async function recordSuccess(provider, { now = new Date() } = {}) {
  let changed = false;
  try {
    const state = await CourierIntegrationState.findOne({ provider }).lean();
    if (
      state &&
      state.authStatus === "ok" &&
      state.lastSuccessAt &&
      new Date(state.lastSuccessAt).getTime() > now.getTime() - SUCCESS_DEBOUNCE_MS
    ) {
      return;
    }
    const $set = { authStatus: "ok", lastSuccessAt: now, consecutiveFailures: 0, lastError: null };
    // A good call ends the "no success for 2 hours" alert
    const hadAlert = Boolean(state?.alerts?.some((a) => a.code === "NO_SUCCESS_2H"));
    // A manual pause is the seller's own decision; a good call must not lift it.
    const liftsPause = !state || state.pauseReason !== "manual";
    if (liftsPause) {
      $set.pausedUntil = null;
      $set.pauseReason = null;
    }
    await write(provider, hadAlert ? { $set, $pull: { alerts: { code: "NO_SUCCESS_2H" } } } : { $set });
    // Only a visible change is pushed: a healthy store's periodic ok -> ok write is not
    changed = hadAlert || !state || state.authStatus !== "ok" || (liftsPause && (state.pausedUntil != null || state.pauseReason != null));
  } catch {
    console.warn("[Courier:state] write failed");
    return;
  }
  if (changed) await publishHealth(provider);
}

// A busy store gets many deliveries a minute; the dashboards only need the last minute.
const WEBHOOK_DEBOUNCE_MS = 60000;

/**
 * Remembers that a webhook arrived (lastWebhookAt) and, when it passed Bearer and HMAC,
 * that a signed one did (lastSignedWebhookAt). Debounced to one write per minute per
 * field. Best effort: a failure is logged with fixed text and never changes the answer.
 */
async function recordWebhook(provider, { signed = false, now = new Date() } = {}) {
  try {
    const state = await CourierIntegrationState.findOne({ provider }).lean();
    const fresh = (at) => at && new Date(at).getTime() > now.getTime() - WEBHOOK_DEBOUNCE_MS;
    const $set = {};
    if (!fresh(state?.lastWebhookAt)) $set.lastWebhookAt = now;
    if (signed && !fresh(state?.lastSignedWebhookAt)) $set.lastSignedWebhookAt = now;
    if (Object.keys($set).length) await write(provider, { $set });
  } catch {
    console.warn("[Courier:state] write failed");
  }
}

/**
 * Remembers the last webhook the worker could not process (code and fixed text, never a body or
 * an error object). Best effort: a failure is one fixed warning line.
 */
async function recordWebhookError(provider, { code = "WEBHOOK_PROCESSING_FAILED", message = "A webhook could not be processed", now = new Date() } = {}) {
  try {
    await write(provider, { $set: { lastWebhookError: { code, message, at: now } } });
  } catch {
    console.warn("[Courier:state] write failed");
  }
}

/** Clears the last webhook error once an event went through. One no-op write while none is set. */
async function clearWebhookError(provider) {
  try {
    await CourierIntegrationState.updateOne({ provider, lastWebhookError: { $ne: null } }, { $set: { lastWebhookError: null } });
  } catch {
    console.warn("[Courier:state] write failed");
  }
}

// New keys deserve a clean slate: the old failure belonged to the old keys.
async function resetForNewKeys(provider) {
  await write(provider, {
    $set: { authStatus: "unknown", pausedUntil: null, pauseReason: null, consecutiveFailures: 0, lastError: null },
  });
  await publishHealth(provider);
}

const accountEventHandler = (provider) => (event) => recordAccountEvent(provider, event);

const iso = (d) => (d ? new Date(d).toISOString() : null);

const alertsOf = (state) => (state.alerts ?? []).map((a) => ({ code: a.code, at: iso(a.at) }));

function toHealth(state, { providerSuspended = null, now = new Date() } = {}) {
  const pausedActive = state.pausedUntil && new Date(state.pausedUntil).getTime() > now.getTime();
  return {
    authStatus: state.authStatus,
    lastSuccessAt: iso(state.lastSuccessAt),
    lastWebhookAt: iso(state.lastWebhookAt),
    lastSignedWebhookAt: iso(state.lastSignedWebhookAt),
    lastWebhookError: state.lastWebhookError
      ? { code: state.lastWebhookError.code ?? null, message: state.lastWebhookError.message ?? null, at: iso(state.lastWebhookError.at) }
      : null,
    pausedUntil: pausedActive ? iso(state.pausedUntil) : null,
    pauseReason: state.pauseReason,
    providerSuspended,
    alerts: alertsOf(state),
  };
}

// The last health pushed per store and provider. A store failing with 401 again and again, or a
// lock-out re-recorded, would otherwise push the same health every time. Kept in Redis because
// both the API and worker:courier publish: a per-process copy would suppress a needed push after
// the other process changed the health. The value is a hash of the health, never the health.
const HEALTH_SIG_TTL_SEC = 86400;
const healthSigKey = (provider) => `p:courier:health-sig:${getTenantId()}:${provider}`;
const redisCache = () => require("../../config/redis.config").cache;

const healthSignature = (h) =>
  createHash("sha1")
    .update(JSON.stringify([h.authStatus, h.pauseReason, h.pausedUntil, h.providerSuspended, (h.alerts ?? []).map((a) => a.code)]))
    .digest("hex");

// Fails open: an unreadable or missing signature means "publish"
async function lastSignature(key) {
  try {
    return await redisCache().get(key);
  } catch {
    return null;
  }
}

/**
 * Pushes the store's health to its dashboards (courier:integration-status) after a write
 * that changed authStatus, pausedUntil or pauseReason. Sent only when the health differs from
 * the last one pushed for this store, unless force is set. Best effort: a Redis or read problem
 * is logged with fixed text and never changes the caller's result.
 */
async function publishHealth(provider, { force = false } = {}) {
  try {
    const suspension = await createPauseStore().getProviderSuspension(provider);
    const health = toHealth(await getState(provider), { providerSuspended: suspension?.message ?? null });
    const key = healthSigKey(provider);
    const signature = healthSignature(health);
    if (!force && (await lastSignature(key)) === signature) return;
    const sent = await courierEvents.publish(
      getTenantId(),
      courierEvents.EVENTS.INTEGRATION_STATUS,
      courierEvents.integrationStatusPayload(provider, health),
    );
    // A publish that did not reach Redis is not remembered, so the next change tries again
    if (sent !== false) await redisCache().set(key, signature, "EX", HEALTH_SIG_TTL_SEC).catch(() => {});
  } catch {
    console.warn("[Courier:events] publish failed");
  }
}

/**
 * Raises a health alert once: a second call with the code already set changes nothing.
 * Returns true when it was added (and pushed to the dashboards).
 */
async function setAlert(provider, code, { now = new Date() } = {}) {
  if (!ALERT_CODES.includes(code)) return false;
  let changed = false;
  try {
    const res = await CourierIntegrationState.updateOne(
      { provider, "alerts.code": { $ne: code } },
      { $push: { alerts: { code, at: now } } },
      { upsert: true },
    );
    changed = res.modifiedCount > 0 || res.upsertedCount > 0;
  } catch (err) {
    // The row exists and already carries the code: the upsert insert lost the unique index
    if (!(err && err.code === 11000)) {
      console.warn("[Courier:state] write failed");
      return false;
    }
  }
  if (changed) await publishHealth(provider);
  return changed;
}

/** Clears a health alert. Returns true when it was set (and pushes the change). */
async function clearAlert(provider, code) {
  let changed = false;
  try {
    const res = await CourierIntegrationState.updateOne({ provider, "alerts.code": code }, { $pull: { alerts: { code } } });
    changed = res.modifiedCount > 0;
  } catch {
    console.warn("[Courier:state] write failed");
    return false;
  }
  if (changed) await publishHealth(provider);
  return changed;
}

module.exports = {
  ALERT_CODES,
  setAlert,
  clearAlert,
  publishHealth,
  SUCCESS_DEBOUNCE_MS,
  getState,
  assertCanCall,
  recordAccountEvent,
  recordSuccess,
  WEBHOOK_DEBOUNCE_MS,
  recordWebhook,
  recordWebhookError,
  clearWebhookError,
  resetForNewKeys,
  accountEventHandler,
  toHealth,
};
