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
const { credHash, pauseScope } = require("./pathaoTokenManager");

const PROVIDER = "pathao";
const API_PREFIX = "/aladdin/api/v1";
const PATHAO_BASE_URLS = Object.freeze({
  live: "https://api-hermes.pathao.com",
  sandbox: "https://courier-api-sandbox.pathao.com",
});
const BASE_URL_ENV = { live: "PATHAO_LIVE_BASE_URL", sandbox: "PATHAO_SANDBOX_BASE_URL" };
// The issue-token timeout stays below the token manager's 5 s wait for another worker's token.
const DEFAULT_TIMEOUTS = Object.freeze({ read: 15000, write: 30000, bulk: 60000, token: 4000 });
// The token manager waits 5 s for a token; an issue-token call may never take longer than this.
const MAX_TOKEN_TIMEOUT_MS = 4500;
// Path ids: a consignment id is word characters and dashes only; city and zone ids are positive
// integers. Checked before the path is built, so "..", "/" or "?" can never reshape the URL.
const CONSIGNMENT_ID = /^[\w-]+$/;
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
// A second 401 on a data call: the login worked, the data call did not. A short pause, not the
// 30-day token one; forget() on a settings save clears it.
const REPEATED_401_PAUSE_MS = 10 * 60 * 1000;
const enc = encodeURIComponent;
// Pathao's own error text is shown and stored; it is capped and scrubbed of every credential.
const MAX_UPSTREAM_TEXT = 300;
const REDACTED = "[redacted]";
// Shorter values are not scrubbed: replacing them would mangle ordinary words.
const MIN_SCRUB_LENGTH = 4;

// Pathao publishes no limits yet; a real per-credential limiter is wired with the provider (P2).
const NO_LIMIT = Object.freeze({ acquire: async () => undefined });

const filled = (v) => typeof v === "string" && v !== "";
const notConfigured = () => new customError("Pathao is not configured for this store", 422, "COURIER_NOT_CONFIGURED");
const validationError = (message) => new customError(message, 422, "COURIER_VALIDATION_FAILED");
const authFailed = () => new customError(AUTH_FAILED_MESSAGE, 502, "COURIER_AUTH_FAILED");
const accountRestricted = () => new customError("Pathao refused this account", 403, "COURIER_ACCOUNT_RESTRICTED");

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

const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
// An unset, negative, zero or non-numeric value falls back to the default.
const envTimeout = (name, fallback) => {
  const raw = process.env[name];
  const n = raw == null || String(raw).trim() === "" ? NaN : Number(raw);
  return positive(n) ? n : fallback;
};
const tokenTimeout = (ms) => Math.min(positive(ms) ? ms : DEFAULT_TIMEOUTS.token, MAX_TOKEN_TIMEOUT_MS);
const positiveIntId = (v) => {
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v ?? "")) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
function defaultTimeouts() {
  return {
    read: envTimeout("COURIER_HTTP_READ_TIMEOUT_MS", DEFAULT_TIMEOUTS.read),
    write: envTimeout("COURIER_HTTP_WRITE_TIMEOUT_MS", DEFAULT_TIMEOUTS.write),
    bulk: envTimeout("COURIER_HTTP_BULK_TIMEOUT_MS", DEFAULT_TIMEOUTS.bulk),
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
async function issueToken({ grant, environment, credentials, refreshToken, shipmentId = null, timeoutMs } = {}) {
  const timeout = tokenTimeout(timeoutMs);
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
    timeout,
  });
  logCall({ provider: PROVIDER, operation: "issue_token", httpStatus: env.httpStatus, ms: Date.now() - t0, shipmentId, errorCode: env.error?.code });
  if (env.ok) return { ...env, message: "" };
  const text = env.error.code === "COURIER_TOKEN_FAILED" ? TOKEN_FAILED_TEXT : TOKEN_UNAVAILABLE_TEXT;
  return { ...env, message: text, error: { ...env.error, message: text } };
}

// Replaces every known secret in `text` with [redacted] (longest first, so a secret holding
// another is removed whole), then caps the length. Non-strings pass through unchanged.
function scrubText(text, secrets) {
  if (typeof text !== "string") return text;
  let out = text;
  for (const s of secrets) out = out.split(s).join(REDACTED);
  return out.length > MAX_UPSTREAM_TEXT ? `${out.slice(0, MAX_UPSTREAM_TEXT - 3)}...` : out;
}

function scrubSecrets(values) {
  const list = values.filter((v) => typeof v === "string" && v.length >= MIN_SCRUB_LENGTH);
  return [...new Set(list)].sort((a, b) => b.length - a.length);
}

// A failed envelope with Pathao's message and field messages scrubbed and capped.
function scrubEnvelope(env, secrets) {
  if (env.ok || !env.error) return env;
  let fields = env.error.fields;
  if (fields && typeof fields === "object") {
    fields = Object.fromEntries(Object.entries(fields).map(([k, v]) =>
      [k, Array.isArray(v) ? v.map((m) => scrubText(m, secrets)) : scrubText(v, secrets)]));
  }
  return {
    ...env,
    message: scrubText(env.message, secrets),
    error: { ...env.error, message: scrubText(env.error.message, secrets), fields },
  };
}

function createPathaoClient({
  environment,
  credentials,
  tenantId,
  shipmentId = null,
  tokenManager,
  pauseStore,
  rateLimiter = NO_LIMIT,
  // Watches every HTTP attempt (the API log, the integration state's last success). It only
  // watches: a throw or rejection never changes the call's result.
  onCall = null,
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
  // Pauses are per credential including the secret (shared helper with the token manager), so a
  // wrong password typed elsewhere never pauses these credentials. Never logged or thrown.
  const scope = pauseScope(ctx);
  const store = pauseStore || createPauseStore({ now });
  const limits = { ...defaultTimeouts(), ...(timeouts || {}) };

  async function checkPause() {
    const pause = await store.getKeyPause(PROVIDER, scope);
    if (!pause || !(pause.until.getTime() > now())) return;
    if (pause.reason === "auth") throw authFailed();
    if (pause.reason === "restricted") throw accountRestricted();
    throw rateLimited(pause.until);
  }

  // Everything Pathao could echo back: the bearer token just sent, the cached refresh token and
  // the four credentials. A token manager without secretsFor (or a failing one) still scrubs the rest.
  async function knownSecrets(token) {
    let cachedTokens = [];
    if (typeof tokenManager.secretsFor === "function") {
      try {
        cachedTokens = (await tokenManager.secretsFor(ctx)) || [];
      } catch {
        cachedTokens = [];
      }
    }
    const c = credentials;
    return scrubSecrets([token, ...cachedTokens, c.clientId, c.clientSecret, c.username, c.password]);
  }

  async function observe(entry) {
    if (typeof onCall !== "function") return;
    try {
      await onCall(entry);
    } catch {
      // ignored on purpose
    }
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
      const { env: raw, headers } = await exchange({
        operation,
        method,
        url,
        params,
        data: body,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        timeout: limits[kind],
      });
      const env = raw.ok ? raw : scrubEnvelope(raw, await knownSecrets(token));
      logCall({ provider: PROVIDER, operation, httpStatus: env.httpStatus, ms: Date.now() - t0, shipmentId, errorCode: env.error?.code, attempt });
      // Before any throw below, so a 401 or a lockout still leaves a trace. The request body is
      // ours (the log hides personal fields); the answer is the normalised, scrubbed envelope.
      await observe({
        provider: PROVIDER,
        operation,
        method: method.toUpperCase(),
        path,
        params: params || null,
        request: body ?? null,
        response: env.ok ? (env.data ?? null) : { error: env.error ?? null },
        httpStatus: env.httpStatus,
        ok: env.ok,
        durationMs: Date.now() - t0,
        errorCode: env.error?.code ?? null,
        attempt,
      });
      const code = env.error?.code;

      // 401: the token was revoked or expired early. Drop it and repeat once (writes too: A-P4,
      // Pathao refuses before processing); a second 401 is a login failure.
      if (code === "COURIER_AUTH_FAILED") {
        if (reauthed) {
          await store.setKeyPause(PROVIDER, scope, { reason: "auth", until: now() + REPEATED_401_PAUSE_MS });
          throw authFailed();
        }
        reauthed = true;
        await tokenManager.invalidate(ctx);
        continue;
      }
      if (code === "COURIER_RATE_LIMITED") {
        // normalizeResponse always sets retryAfterSeconds on a 429 (Retry-After, else 60).
        const until = now() + env.error.retryAfterSeconds * 1000;
        await store.setKeyPause(PROVIDER, scope, { reason: "lockout", until });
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
    createOrder: (payload) => write("create_order", "/orders", payload),
    async createOrdersBulk(items) {
      if (!Array.isArray(items) || items.length < MIN_BULK_ITEMS || items.length > MAX_BULK_ITEMS) {
        throw validationError(`Bulk booking needs between ${MIN_BULK_ITEMS} and ${MAX_BULK_ITEMS} orders`);
      }
      return write("bulk_order", "/orders/bulk", { orders: items }, "bulk");
    },
    async orderInfo(consignmentId) {
      if (consignmentId == null || !CONSIGNMENT_ID.test(String(consignmentId))) {
        throw validationError("Consignment id must be letters, digits, underscores or dashes");
      }
      return read("order_info", `/orders/${enc(consignmentId)}/info`);
    },
    listStores: ({ page = 1 } = {}) => read("list_stores", "/stores", { page }),
    createStore: (payload) => write("create_store", "/stores", payload),
    cities: () => read("city_list", "/city-list"),
    async zones(cityId) {
      const id = positiveIntId(cityId);
      if (id == null) throw validationError("City id must be a positive integer");
      return read("zone_list", `/cities/${id}/zone-list`);
    },
    async areas(zoneId) {
      const id = positiveIntId(zoneId);
      if (id == null) throw validationError("Zone id must be a positive integer");
      return read("area_list", `/zones/${id}/area-list`);
    },
    // A quote creates nothing, so it is retried like a read even though it is a POST.
    pricePlan: (payload) => call({ operation: "price_plan", method: "post", path: "/merchant/price-plan", kind: "read", body: payload }),
  };
}

const pathaoBaseUrl = baseUrlFor;

module.exports = { createPathaoClient, pathaoBaseUrl, issueToken, PATHAO_BASE_URLS, DEFAULT_TIMEOUTS, MAX_TOKEN_TIMEOUT_MS, MAX_BULK_ITEMS };
