// Per-store courier health (FR-CM-7): whether the keys work, whether the account is restricted
// and whether Steadfast has paused this key. The client's account events and successful calls
// feed it; bookings read it first so a paused or failed store is refused without any HTTP.
// Everything runs inside a tenant context (the model is tenant-scoped).

const CourierIntegrationState = require("../../models/courierIntegrationState.model");
const { customError } = require("../../lib/CustomError");

// A healthy store makes many calls in a row; one write per half minute is enough.
const SUCCESS_DEBOUNCE_MS = 30000;

const defaults = (provider) => ({
  provider,
  authStatus: "unknown",
  lastAuthErrorAt: null,
  lastSuccessAt: null,
  lastWebhookAt: null,
  lastSignedWebhookAt: null,
  pausedUntil: null,
  pauseReason: null,
  consecutiveFailures: 0,
  lastError: null,
});

async function getState(provider) {
  const doc = await CourierIntegrationState.findOne({ provider }).lean();
  return doc || defaults(provider);
}

async function assertCanCall(provider, { now = new Date() } = {}) {
  const state = await getState(provider);
  if (state.authStatus === "failed") {
    throw new customError(
      "Steadfast rejected the API key or secret key. Check both in Courier Settings, then test the connection.",
      502,
      "COURIER_AUTH_FAILED",
    );
  }
  if (state.authStatus === "restricted") {
    throw new customError(
      "Your Steadfast account is inactive or its KYC needs to be submitted.",
      502,
      "COURIER_ACCOUNT_RESTRICTED",
    );
  }
  if (state.pausedUntil && new Date(state.pausedUntil).getTime() > now.getTime()) {
    const err = new customError(
      "Steadfast has paused this key after too many attempts. Try again later.",
      503,
      "COURIER_RATE_LIMITED",
    );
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

const ERRORS = {
  auth_failed: { code: "COURIER_AUTH_FAILED", message: "Steadfast rejected the API key or secret key." },
  restricted: { code: "COURIER_ACCOUNT_RESTRICTED", message: "Steadfast account is inactive or needs KYC." },
  lockout: { code: "COURIER_RATE_LIMITED", message: "Steadfast paused this key after too many attempts." },
};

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
          lastError: { ...ERRORS[type], at: now },
        },
        $inc: { consecutiveFailures: 1 },
      };
    } else if (type === "lockout") {
      update = {
        $set: {
          pausedUntil: new Date(event.until),
          pauseReason: "lockout",
          lastError: { ...ERRORS.lockout, at: now },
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
  }
}

async function recordSuccess(provider, { now = new Date() } = {}) {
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
    // A manual pause is the seller's own decision; a good call must not lift it.
    if (!state || state.pauseReason !== "manual") {
      $set.pausedUntil = null;
      $set.pauseReason = null;
    }
    await write(provider, { $set });
  } catch {
    console.warn("[Courier:state] write failed");
  }
}

// New keys deserve a clean slate: the old failure belonged to the old keys.
async function resetForNewKeys(provider) {
  await write(provider, {
    $set: { authStatus: "unknown", pausedUntil: null, pauseReason: null, consecutiveFailures: 0, lastError: null },
  });
}

const accountEventHandler = (provider) => (event) => recordAccountEvent(provider, event);

const iso = (d) => (d ? new Date(d).toISOString() : null);

function toHealth(state, { providerSuspended = null, now = new Date() } = {}) {
  const pausedActive = state.pausedUntil && new Date(state.pausedUntil).getTime() > now.getTime();
  return {
    authStatus: state.authStatus,
    lastSuccessAt: iso(state.lastSuccessAt),
    lastWebhookAt: iso(state.lastWebhookAt),
    lastSignedWebhookAt: iso(state.lastSignedWebhookAt),
    pausedUntil: pausedActive ? iso(state.pausedUntil) : null,
    pauseReason: state.pauseReason,
    providerSuspended,
  };
}

module.exports = {
  SUCCESS_DEBOUNCE_MS,
  getState,
  assertCanCall,
  recordAccountEvent,
  recordSuccess,
  resetForNewKeys,
  accountEventHandler,
  toHealth,
};
