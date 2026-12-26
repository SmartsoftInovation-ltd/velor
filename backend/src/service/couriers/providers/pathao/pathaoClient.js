// The only module that talks to Pathao over HTTP (backend-design §2). It owns base URLs, timeouts,
// the bearer token (from the token manager), the one repeat after a 401, the 429 pause, read
// retries and the one-line redacted log. Normalising, mapping and token caching live elsewhere.
// Tokens, credentials, request bodies and axios config/request/error objects are never logged,
// thrown or returned.

const axios = require("axios");
const { customError } = require("../../../../lib/CustomError");
const { logCall } = require("../../courierLog");
const { createPauseStore } = require("../../courierPauseStore");
const { normalizeResponse, networkFailure } = require("./pathaoResponse");
const { credHash } = require("./pathaoTokenManager");

const PROVIDER = "pathao";
const API_PREFIX = "/aladdin/api/v1";
const PATHAO_BASE_URLS = Object.freeze({
  live: "https://api-hermes.pathao.com",
  sandbox: "https://courier-api-sandbox.pathao.com",
});
const BASE_URL_ENV = { live: "PATHAO_LIVE_BASE_URL", sandbox: "PATHAO_SANDBOX_BASE_URL" };
// The issue-token timeout stays below the token manager's 5 s wait for another worker's token.
const DEFAULT_TIMEOUTS = Object.freeze({ read: 15000, write: 30000, bulk: 60000, token: 4000 });
const MAX_READ_ATTEMPTS = 3;
const MAX_RETRY_DELAY_MS = 10000;
const MIN_BULK_ITEMS = 1;
const MAX_BULK_ITEMS = 50;
const TOKEN_FAILED_TEXT = "Pathao refused the client id, secret, email or password";
const TOKEN_UNAVAILABLE_TEXT = "Pathao could not issue a login token";
const AUTH_FAILED_MESSAGE =
  "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings. " +
  "If you changed your Pathao password, enter the new one here.";
const RATE_LIMITED_MESSAGE = "Pathao is limiting requests for this account. Try again later.";
const enc = encodeURIComponent;

// Pathao publishes no limits yet; a real per-credential limiter is wired with the provider (P2).
const NO_LIMIT = Object.freeze({ acquire: async () => undefined });

const filled = (v) => typeof v === "string" && v !== "";
const notConfigured = () => new customError("Pathao is not configured for this store", 422, "COURIER_NOT_CONFIGURED");
const validationError = (message) => new customError(message, 422, "COURIER_VALIDATION_FAILED");
const authFailed = () => new customError(AUTH_FAILED_MESSAGE, 502, "COURIER_AUTH_FAILED");

function rateLimited(until) {
  const err = new customError(RATE_LIMITED_MESSAGE, 503, "COURIER_RATE_LIMITED");
  err.data = { retryAt: new Date(until).toISOString() };
  return err;
}

const credentialsComplete = (c) =>
  Boolean(c && filled(c.clientId) && filled(c.clientSecret) && filled(c.username) && filled(c.password));

// Platform env var override (read on each call, so a changed env needs no restart), else the S4 default.
function baseUrlFor(environment) {
  if (!Object.prototype.hasOwnProperty.call(PATHAO_BASE_URLS, environment)) throw notConfigured();
  const override = process.env[BASE_URL_ENV[environment]];
  return (filled(override) ? override : PATHAO_BASE_URLS[environment]).replace(/\/+$/, "");
}

const envTimeout = (name, fallback) => Number(process.env[name]) || fallback;
function defaultTimeouts() {
  return {
    read: envTimeout("COURIER_HTTP_READ_TIMEOUT_MS", DEFAULT_TIMEOUTS.read),
    write: envTimeout("COURIER_HTTP_WRITE_TIMEOUT_MS", DEFAULT_TIMEOUTS.write),
    bulk: envTimeout("COURIER_HTTP_BULK_TIMEOUT_MS", DEFAULT_TIMEOUTS.bulk),
    token: DEFAULT_TIMEOUTS.token,
  };
}

// Integer seconds or an HTTP date; null when absent or unusable.
function retryAfterMs(headers, now) {
  const raw = headers && headers["retry-after"];
  if (raw == null || raw === "") return null;
  const value = String(raw).trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now());
}

// One HTTP exchange → normalised envelope. Only the error code of a thrown axios error is read:
// its config and request carry the headers (bearer token) and the body (credentials).
async function exchange({ operation, method, url, params, data, headers, timeout }) {
  try {
    const res = await axios.request({ method, url, params, data, headers, timeout, validateStatus: () => true });
    return { env: normalizeResponse({ operation, httpStatus: res.status, body: res.data, headers: res.headers }), headers: res.headers };
  } catch (err) {
    return { env: networkFailure(err && err.code, operation), headers: null };
  }
}

// The token manager's `issue` dependency: issue({grant, environment, credentials, refreshToken?})
// → the normalizeResponse "issue_token" envelope. One attempt (the token manager decides what to
// do next). On failure Pathao's own text is replaced by a fixed one, in case it echoes a value.
async function issueToken({ grant, environment, credentials, refreshToken, shipmentId = null, timeoutMs = DEFAULT_TIMEOUTS.token } = {}) {
  const c = credentials || {};
  if (!filled(c.clientId) || !filled(c.clientSecret)) throw notConfigured();
  let body;
  if (grant === "password") {
    if (!filled(c.username) || !filled(c.password)) throw notConfigured();
    body = { client_id: c.clientId, client_secret: c.clientSecret, grant_type: "password", username: c.username, password: c.password };
  } else if (grant === "refresh_token") {
    if (!filled(refreshToken)) throw notConfigured();
    body = { client_id: c.clientId, client_secret: c.clientSecret, grant_type: "refresh_token", refresh_token: refreshToken };
  } else {
    throw notConfigured();
  }
  const url = `${baseUrlFor(environment)}${API_PREFIX}/issue-token`;

  const t0 = Date.now();
  const { env } = await exchange({
    operation: "issue_token",
    method: "post",
    url,
    data: body,
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    timeout: timeoutMs,
  });
  logCall({ provider: PROVIDER, operation: "issue_token", httpStatus: env.httpStatus, ms: Date.now() - t0, shipmentId, errorCode: env.error?.code });
  if (env.ok) return { ...env, message: "" };
  const text = env.error.code === "COURIER_TOKEN_FAILED" ? TOKEN_FAILED_TEXT : TOKEN_UNAVAILABLE_TEXT;
  return { ...env, message: text, error: { ...env.error, message: text } };
}

function createPathaoClient({
  environment,
  credentials,
  tenantId,
  shipmentId = null,
  tokenManager,
  pauseStore,
  rateLimiter = NO_LIMIT,
  timeouts,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random = Math.random,
} = {}) {
  if (!Object.prototype.hasOwnProperty.call(PATHAO_BASE_URLS, environment)) throw notConfigured();
  if (!credentialsComplete(credentials)) throw notConfigured();
  if (!tokenManager) throw new Error("createPathaoClient needs a tokenManager");

  const ctx = { tenantId, environment, credentials };
  const hash = credHash(ctx);
  const store = pauseStore || createPauseStore({ now });
  const limits = { ...defaultTimeouts(), ...(timeouts || {}) };

  async function checkPause() {
    const pause = await store.getKeyPause(PROVIDER, hash);
    if (!pause || !(pause.until.getTime() > now())) return;
    if (pause.reason === "auth") throw authFailed();
    throw rateLimited(pause.until);
  }

  async function call({ operation, method, path, kind, params, body }) {
    await checkPause();
    await rateLimiter.acquire(hash);
    const isRead = kind === "read";
    const url = `${baseUrlFor(environment)}${API_PREFIX}${path}`;
    let reauthed = false;
    let readAttempts = 0;

    for (let attempt = 1; ; attempt += 1) {
      const token = await tokenManager.getAccessToken(ctx);
      const t0 = Date.now();
      const { env, headers } = await exchange({
        operation,
        method,
        url,
        params,
        data: body,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        timeout: limits[kind],
      });
      logCall({ provider: PROVIDER, operation, httpStatus: env.httpStatus, ms: Date.now() - t0, shipmentId, errorCode: env.error?.code, attempt });
      const code = env.error?.code;

      // 401: the token was revoked or expired early. Drop it and repeat once (writes too: A-P4,
      // Pathao refuses before processing); a second 401 is a login failure.
      if (code === "COURIER_AUTH_FAILED") {
        if (reauthed) throw authFailed();
        reauthed = true;
        await tokenManager.invalidate(ctx);
        continue;
      }
      if (code === "COURIER_RATE_LIMITED") {
        // normalizeResponse always sets retryAfterSeconds on a 429 (Retry-After, else 60).
        const until = now() + env.error.retryAfterSeconds * 1000;
        await store.setKeyPause(PROVIDER, hash, { reason: "lockout", until });
        throw rateLimited(until);
      }

      readAttempts += 1;
      if (isRead && env.error?.retryable && readAttempts < MAX_READ_ATTEMPTS) {
        const fallback = 500 * 2 ** (readAttempts - 1) + Math.floor(random() * 250);
        await sleep(Math.min(retryAfterMs(headers, now) ?? fallback, MAX_RETRY_DELAY_MS));
        continue;
      }
      // A read can be repeated, so a failed read is never "uncertain".
      return isRead ? { ...env, uncertain: false } : env;
    }
  }

  const read = (operation, path, params) => call({ operation, method: "get", path, kind: "read", params });
  const write = (operation, path, body, kind = "write") => call({ operation, method: "post", path, kind, body });

  return {
    credHash: hash,
    issueToken: () => issueToken({ grant: "password", environment, credentials, shipmentId, timeoutMs: limits.token }),
    refreshToken: (refreshToken) =>
      issueToken({ grant: "refresh_token", environment, credentials, refreshToken, shipmentId, timeoutMs: limits.token }),
    createOrder: (payload) => write("create_order", "/orders", payload),
    async createOrdersBulk(items) {
      if (!Array.isArray(items) || items.length < MIN_BULK_ITEMS || items.length > MAX_BULK_ITEMS) {
        throw validationError(`Bulk booking needs between ${MIN_BULK_ITEMS} and ${MAX_BULK_ITEMS} orders`);
      }
      return write("bulk_order", "/orders/bulk", { orders: items }, "bulk");
    },
    async orderInfo(consignmentId) {
      if (consignmentId == null || String(consignmentId) === "") throw validationError("Consignment id is required");
      return read("order_info", `/orders/${enc(consignmentId)}/info`);
    },
    listStores: ({ page = 1 } = {}) => read("list_stores", "/stores", { page }),
    createStore: (payload) => write("create_store", "/stores", payload),
    cities: () => read("city_list", "/city-list"),
    zones: (cityId) => read("zone_list", `/cities/${enc(cityId)}/zone-list`),
    areas: (zoneId) => read("area_list", `/zones/${enc(zoneId)}/area-list`),
    // A quote creates nothing, so it is retried like a read even though it is a POST.
    pricePlan: (payload) => call({ operation: "price_plan", method: "post", path: "/merchant/price-plan", kind: "read", body: payload }),
  };
}

module.exports = { createPathaoClient, issueToken, PATHAO_BASE_URLS, DEFAULT_TIMEOUTS, MAX_BULK_ITEMS };
