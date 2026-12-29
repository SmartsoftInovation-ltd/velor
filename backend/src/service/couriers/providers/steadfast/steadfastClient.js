// The only module that talks to Steadfast over HTTP. It owns timeouts, read retries,
// the 401/403/429/suspension stops, the key pause and the one-line redacted log.
// Everything else (mapping, normalising, pause storage) lives in the pure modules.

const axios = require("axios");
const { customError } = require("../../../../lib/CustomError");
const { logCall } = require("../../courierLog");
const { keyFingerprint, createPauseStore } = require("../../courierPauseStore");
const { createRateLimiter } = require("../../courierRateLimiter");
const { normalizeResponse, networkFailure } = require("./steadfastResponse");

const MAX_READ_ATTEMPTS = 3;
const MAX_RETRY_DELAY_MS = 10000;
const MAX_BULK_ITEMS = 500;
const MAX_REASON_LENGTH = 500;
const PARCEL_STATES = ["in_review", "delivery_processing", "cod_processing", "return_requests"];
const enc = encodeURIComponent;

const validationError = (message) => new customError(message, 422, "COURIER_VALIDATION_FAILED");

// Integer seconds or an HTTP date; null when absent or unusable.
function retryAfterMs(header, now) {
  if (header == null || header === "") return null;
  const value = String(header).trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now());
}

function createSteadfastClient({
  baseUrl,
  apiKey,
  secretKey,
  shipmentId = null,
  pauseStore,
  rateLimiter = createRateLimiter(),
  onAccountEvent = null,
  onCall = null,
  timeouts = {
    read: Number(process.env.COURIER_HTTP_READ_TIMEOUT_MS) || 15000,
    write: Number(process.env.COURIER_HTTP_WRITE_TIMEOUT_MS) || 30000,
    bulk: Number(process.env.COURIER_HTTP_BULK_TIMEOUT_MS) || 60000,
  },
  lockoutMinutes = Number(process.env.COURIER_STEADFAST_LOCKOUT_PAUSE_MIN) || 60,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random = Math.random,
  now = () => Date.now(),
} = {}) {
  if (!baseUrl || !apiKey || !secretKey) {
    throw new customError("Steadfast is not configured for this store", 422, "COURIER_NOT_CONFIGURED");
  }
  const store = pauseStore || createPauseStore({ now });
  const keyHash = keyFingerprint(apiKey);
  const http = axios.create({
    baseURL: baseUrl.replace(/\/+$/, ""),
    headers: {
      "Api-Key": apiKey,
      "Secret-Key": secretKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    // Every status is a normal answer for the normaliser; never let axios throw on one.
    validateStatus: () => true,
  });

  // A broken listener must never change what the caller sees.
  async function emit(event) {
    if (!onAccountEvent) return;
    try {
      await onAccountEvent(event);
    } catch {
      // ignored on purpose
    }
  }

  // Same rule for the call observer: it only watches, so it can never change the outcome.
  async function observe(entry) {
    if (!onCall) return;
    try {
      await onCall(entry);
    } catch {
      // ignored on purpose
    }
  }

  async function call({ operation, method, path, kind, params, body }) {
    const pause = await store.getKeyPause("steadfast", keyHash);
    if (pause && pause.until.getTime() > now()) {
      const err = new customError(
        "Steadfast has paused this key after too many attempts. Try again later.",
        503,
        "COURIER_RATE_LIMITED",
      );
      err.data = { retryAt: pause.until.toISOString() };
      throw err;
    }
    const isRead = kind === "read";
    if (!isRead) {
      const suspension = await store.getProviderSuspension("steadfast");
      if (suspension) {
        const err = new customError("Steadfast has temporarily suspended this service.", 503, "COURIER_SUSPENDED");
        err.data = { alert: suspension.message };
        throw err;
      }
    }
    await rateLimiter.acquire(keyHash);

    const maxAttempts = isRead ? MAX_READ_ATTEMPTS : 1;
    for (let attempt = 1; ; attempt += 1) {
      const t0 = Date.now();
      let res = null;
      let env;
      try {
        res = await http.request({ method, url: path, params, data: body, timeout: timeouts[kind] });
        env = normalizeResponse({ operation, httpStatus: res.status, body: res.data });
      } catch (err) {
        // Only the error code is read: err.config and err.request carry the headers.
        env = networkFailure(err && err.code);
      }
      logCall({
        provider: "steadfast",
        operation,
        httpStatus: env.httpStatus,
        ms: Date.now() - t0,
        shipmentId,
        errorCode: env.error?.code,
        attempt,
      });
      // Before any throw below, so a 401 or a lockout still leaves a trace.
      await observe({
        provider: "steadfast",
        operation,
        method: method.toUpperCase(),
        path,
        params: params || null,
        request: body ?? null,
        response: res ? res.data : null,
        httpStatus: env.httpStatus,
        ok: env.ok,
        durationMs: Date.now() - t0,
        errorCode: env.error?.code ?? null,
        attempt,
      });

      const code = env.error?.code;
      if (code === "COURIER_AUTH_FAILED") {
        await emit({ type: "auth_failed" });
        throw new customError(
          "Steadfast rejected the API key or secret key. Check both in the Steadfast portal (Tools > API).",
          502,
          "COURIER_AUTH_FAILED",
        );
      }
      if (code === "COURIER_ACCOUNT_RESTRICTED") {
        await emit({ type: "restricted" });
        throw new customError(
          "Steadfast says this account is inactive or its KYC needs to be submitted.",
          502,
          "COURIER_ACCOUNT_RESTRICTED",
        );
      }
      if (code === "COURIER_RATE_LIMITED") {
        const until = new Date(now() + lockoutMinutes * 60000);
        await store.setKeyPause("steadfast", keyHash, { reason: "lockout", until });
        await emit({ type: "lockout", until });
        const err = new customError(
          `Steadfast has paused this key after too many attempts. Wait ${lockoutMinutes} minutes.`,
          503,
          "COURIER_RATE_LIMITED",
        );
        err.data = { retryAt: until.toISOString() };
        throw err;
      }
      if (code === "COURIER_SUSPENDED") {
        const message = env.error.message;
        await store.setProviderSuspension("steadfast", { message, at: new Date(now()) });
        await emit({ type: "suspended", message });
        const err = new customError("Steadfast has temporarily suspended this service.", 503, "COURIER_SUSPENDED");
        err.data = { alert: message };
        throw err;
      }

      if (isRead && env.error?.retryable && attempt < maxAttempts) {
        const fallback = 500 * 2 ** (attempt - 1) + Math.floor(random() * 250);
        const delay = Math.min(retryAfterMs(res?.headers?.["retry-after"], now) ?? fallback, MAX_RETRY_DELAY_MS);
        await sleep(delay);
        continue;
      }
      // A read can be repeated, so a failed read is never "uncertain".
      return isRead ? { ...env, uncertain: false } : env;
    }
  }

  const read = (operation, path, params) => call({ operation, method: "get", path, kind: "read", params });
  const write = (operation, path, body) => call({ operation, method: "post", path, kind: "write", body });

  return {
    keyHash,
    ping: () => read("ping", "/ping"),
    createOrder: (payload) => write("create_order", "/create_order", payload),
    async createOrdersBulk(items) {
      if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BULK_ITEMS) {
        throw validationError(`Bulk booking needs between 1 and ${MAX_BULK_ITEMS} orders`);
      }
      return call({
        operation: "bulk_order_extended",
        method: "post",
        path: "/create_order/bulk-order/extended",
        kind: "bulk",
        body: { data: items },
      });
    },
    statusByCid: (cid) => read("status_by_cid", `/status_by_cid/${enc(cid)}`),
    statusByInvoice: (invoice) => read("status_by_invoice", `/status_by_invoice/${enc(invoice)}`),
    statusByTrackingCode: (code) => read("status_by_trackingcode", `/status_by_trackingcode/${enc(code)}`),
    statusWithReturnByCid: (cid) =>
      read("status_with_return_status_by_cid", `/status_with_return_status_by_cid/${enc(cid)}`),
    trackingsByInvoice: (invoice) => read("trackings_by_invoice", `/trackings_by_invoice/${enc(invoice)}`),
    getBalance: () => read("get_balance", "/get_balance"),
    listPayments: ({ page = 1, sort = "desc" } = {}) => read("payments", "/payments", { page, sort }),
    getPayment: (paymentId) => read("payment", `/payments/${enc(paymentId)}`),
    async createReturnRequest({ consignmentId, invoice, trackingCode, reason } = {}) {
      const ids = [
        ["consignment_id", consignmentId],
        ["invoice", invoice],
        ["tracking_code", trackingCode],
      ].filter(([, v]) => v !== undefined && v !== null && v !== "");
      if (ids.length !== 1) {
        throw validationError("Give exactly one of consignment id, invoice or tracking code");
      }
      if (reason !== undefined && reason !== null && [...String(reason)].length > MAX_REASON_LENGTH) {
        throw validationError(`Return reason must be at most ${MAX_REASON_LENGTH} characters`);
      }
      const body = { [ids[0][0]]: ids[0][1] };
      if (reason !== undefined && reason !== null) body.reason = reason;
      return write("create_return_request", "/create_return_request", body);
    },
    getReturnRequests: ({ page = 1 } = {}) => read("get_return_requests", "/get_return_requests", { page }),
    async getParcelStates(state, { sort = "desc", perPage = 20, page = 1 } = {}) {
      if (!PARCEL_STATES.includes(state)) throw validationError("Unknown Steadfast parcel state");
      return read("parcel_states", `/parcel_states/${enc(state)}`, { sort, per_page: perPage, page });
    },
  };
}

module.exports = { createSteadfastClient };
