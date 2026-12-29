// Pure normaliser: every Pathao answer (JSON, HTML, any HTTP status) becomes the shared envelope
// {ok, httpStatus, data, error{code,message,fields,retryable}|null, uncertain} (+ message, the
// tag-stripped text Pathao sent). Rules: plan/pathao/04-api-guide/request-response/errors.md.
// No HTTP client, redis or models here; pathaoClient.js calls these functions.

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Writes: a lost or odd answer may still have created the order/store, so never retry them.
const WRITE_OPERATIONS = new Set(["create_order", "bulk_order", "create_store"]);
const LOCATION_LIST_OPERATIONS = new Set(["city_list", "zone_list", "area_list"]);
const DEFAULT_RETRY_AFTER_SECONDS = 60;

function stripTags(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

function envelope({ ok, httpStatus, data = null, message = "", error = null, uncertain = false }) {
  return { ok, httpStatus, data, message, error, uncertain };
}

function failure({ operation, httpStatus, code, providerCode, message, fields = null, retryable, uncertain, retryAfterSeconds }) {
  const error = { code, providerCode, message, fields, retryable };
  if (retryAfterSeconds !== undefined) error.retryAfterSeconds = retryAfterSeconds;
  return envelope({
    ok: false,
    httpStatus,
    message,
    error,
    uncertain: Boolean(uncertain) && WRITE_OPERATIONS.has(operation),
  });
}

function unavailable(operation, httpStatus, providerCode, message, retryable) {
  return failure({
    operation,
    httpStatus,
    code: "COURIER_UNAVAILABLE",
    providerCode,
    message,
    // Writes are never retried; reads may be (client backoff).
    retryable: retryable && !WRITE_OPERATIONS.has(operation),
    uncertain: true,
  });
}

function retryAfterSeconds(headers) {
  const raw = headers && (headers["retry-after"] ?? headers["Retry-After"]);
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RETRY_AFTER_SECONDS;
}

// errors: {field: ["msg", ...]} (Laravel style, assumed). Anything else is ignored.
function pickFields(errors) {
  if (!isPlainObject(errors)) return null;
  const entries = Object.entries(errors);
  if (!entries.length || !entries.every(([, v]) => Array.isArray(v))) return null;
  return errors;
}

function isSuccess(operation, body) {
  if (operation === "issue_token") return typeof body.access_token === "string" && body.access_token !== "";
  if (body.type !== undefined && body.type !== "success") return false;
  switch (operation) {
    case "create_order":
      return isPlainObject(body.data) && body.data.consignment_id != null;
    case "bulk_order":
      return body.data === true;
    case "create_store":
      return isPlainObject(body.data) && body.data.store_name != null;
    default:
      return body.data !== undefined && body.data !== null;
  }
}

function normalizeResponse({ operation, httpStatus, body, headers }) {
  const status = httpStatus ?? null;
  const json = isPlainObject(body);
  const message = json ? stripTags(body.message) : "";
  const fail = (code, providerCode, text, extra = {}) =>
    failure({ operation, httpStatus: status, code, providerCode, message: message || text, retryable: false, uncertain: false, ...extra });

  if (status >= 500) {
    return unavailable(operation, status, String(status), message || "Pathao had a server error", true);
  }

  if (status === 401) {
    if (operation === "issue_token") {
      return fail("COURIER_TOKEN_FAILED", "401", "Pathao refused the client id, secret, email or password");
    }
    // The client refreshes the token once and repeats reads; after that it is a login failure.
    return fail("COURIER_AUTH_FAILED", "401", "Pathao refused the login", { retryable: true });
  }
  if (status === 403) {
    return fail("COURIER_ACCOUNT_RESTRICTED", "403", "Pathao refused this account");
  }
  if (status === 429) {
    return fail("COURIER_RATE_LIMITED", "429", "Pathao is limiting requests", {
      retryable: true,
      retryAfterSeconds: retryAfterSeconds(headers),
    });
  }
  if (status === 404) {
    if (LOCATION_LIST_OPERATIONS.has(operation)) {
      return fail("COURIER_VALIDATION_FAILED", "404", "Unknown city/zone");
    }
    return fail("COURIER_NOT_FOUND", "404", "Pathao could not find it");
  }
  if (status === 400 || status === 422) {
    if (operation === "issue_token") {
      return fail("COURIER_TOKEN_FAILED", String(status), "Pathao refused the client id, secret, email or password");
    }
    const fields = json ? pickFields(body.errors) : null;
    return fail("COURIER_VALIDATION_FAILED", String(status), "Pathao rejected the request", { fields });
  }

  if (status >= 200 && status < 300) {
    if (!json) {
      return unavailable(operation, status, "NON_JSON", "Pathao answered with a non-JSON body", false);
    }
    if (isSuccess(operation, body)) {
      return envelope({ ok: true, httpStatus: status, data: body.data ?? body, message });
    }
    if (operation === "issue_token") {
      return fail("COURIER_TOKEN_FAILED", "NO_TOKEN", "Pathao did not return an access token");
    }
    return unavailable(operation, status, "UNEXPECTED_BODY", message || "Pathao answered with an unexpected body", true);
  }

  return unavailable(operation, status, "UNEXPECTED_STATUS", "Pathao answered with an unexpected status", true);
}

function networkFailure(errCode, operation) {
  return unavailable(operation, null, errCode || "NETWORK_ERROR", "Pathao did not answer (timeout or network error)", true);
}

module.exports = { normalizeResponse, networkFailure, stripTags };
