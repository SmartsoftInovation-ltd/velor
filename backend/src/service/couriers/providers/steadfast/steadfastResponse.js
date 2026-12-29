// Pure normaliser: every Steadfast answer (JSON, HTML, any HTTP status) becomes one envelope.
// No axios, redis or models here; the client (steadfastClient.js) calls these functions.

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Operations whose answer is a bare array (shape unconfirmed by Steadfast).
const ARRAY_BODY_OPERATIONS = new Set(["get_return_requests", "parcel_states"]);

const AUTH_ERRORS = {
  401: { code: "COURIER_AUTH_FAILED", text: "Steadfast rejected the API keys" },
  403: { code: "COURIER_ACCOUNT_RESTRICTED", text: "Steadfast account is inactive or restricted" },
  429: { code: "COURIER_RATE_LIMITED", text: "Steadfast is rate limiting this account" },
};

function failure({ httpStatus, code, providerCode, message, fields = null, retryable, uncertain }) {
  return {
    ok: false,
    httpStatus,
    data: null,
    error: { code, providerCode, message, fields, retryable },
    serviceAlert: null,
    uncertain,
  };
}

function flattenStrings(value, out) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => flattenStrings(v, out));
  else if (isPlainObject(value)) Object.values(value).forEach((v) => flattenStrings(v, out));
  return out;
}

// Only Steadfast's own error fields are searched. Never the whole body: a successful
// answer echoes seller and customer text (address, note) that must not steer classification.
function errorSignals(body) {
  const parts = [];
  if (typeof body.code === "string") parts.push(body.code);
  if (typeof body.message === "string") parts.push(body.message);
  if (typeof body.error === "string") parts.push(body.error);
  flattenStrings(body.errors, parts);
  return parts.join("\n");
}

function buildServiceAlert(body) {
  const alert = body.service_alert;
  if (!alert) return null;
  return {
    code: alert.code ?? null,
    message: alert.message ?? String(alert),
  };
}

function isSuccess(operation, httpStatus, body) {
  if (!(httpStatus >= 200 && httpStatus < 300)) return false;
  switch (operation) {
    case "payments":
      return body.status === 1;
    case "payment":
      return body.status === 1 || body.status === 200 || body.status === undefined;
    case "create_return_request":
      return body.id != null;
    case "create_order":
      return body.status === 200 && body.consignment?.consignment_id != null;
    case "bulk_order_extended":
      return body.status === 200 && Array.isArray(body.data);
    default:
      return body.status === 200 || body.status === undefined;
  }
}

function nonJson(httpStatus) {
  return failure({
    httpStatus,
    code: "COURIER_UNAVAILABLE",
    providerCode: "NON_JSON",
    message: "Steadfast answered with a non-JSON body",
    retryable: true,
    uncertain: true,
  });
}

function normalizeResponse({ operation, httpStatus, body }) {
  const status = httpStatus ?? null;

  if (Array.isArray(body) && ARRAY_BODY_OPERATIONS.has(operation) && status >= 200 && status < 300) {
    return { ok: true, httpStatus: status, data: { items: body }, error: null, serviceAlert: null, uncertain: false };
  }
  if (!isPlainObject(body)) return nonJson(status);

  const signals = errorSignals(body);

  if (signals.includes("SERVICE_TEMPORARILY_SUSPENDED")) {
    return failure({
      httpStatus: status,
      code: "COURIER_SUSPENDED",
      providerCode: "SERVICE_TEMPORARILY_SUSPENDED",
      message: body.message || "Steadfast has suspended this service",
      retryable: false,
      uncertain: false,
    });
  }
  if (signals.includes("SERVICE_AVAILABILITY_UNAVAILABLE")) {
    return failure({
      httpStatus: status,
      code: "COURIER_UNAVAILABLE",
      providerCode: "SERVICE_AVAILABILITY_UNAVAILABLE",
      message: body.message || "Steadfast is briefly unavailable",
      retryable: body.retryable !== false,
      uncertain: true,
    });
  }

  const effective = typeof body.status === "number" && body.status >= 400 ? body.status : status;

  if (AUTH_ERRORS[effective]) {
    return failure({
      httpStatus: status,
      code: AUTH_ERRORS[effective].code,
      providerCode: String(effective),
      message: body.message || AUTH_ERRORS[effective].text,
      retryable: false,
      uncertain: false,
    });
  }

  if (effective >= 500) {
    return failure({
      httpStatus: status,
      code: "COURIER_UNAVAILABLE",
      providerCode: String(effective),
      message: body.message || "Steadfast had a server error",
      retryable: true,
      uncertain: true,
    });
  }

  if (isSuccess(operation, status, body)) {
    return {
      ok: true,
      httpStatus: status,
      data: body,
      error: null,
      serviceAlert: buildServiceAlert(body),
      uncertain: false,
    };
  }

  if (effective >= 400 && effective < 500) {
    const fields = isPlainObject(body.errors) ? body.errors : null;
    const invoiceMessages = flattenStrings(fields?.invoice, []);
    const duplicate =
      signals.includes("THIS_INVOICE_ALREADY_EXISTS") ||
      invoiceMessages.some((m) => /already (exists|been taken)/i.test(m));
    if (duplicate) {
      return failure({
        httpStatus: status,
        code: "COURIER_DUPLICATE_INVOICE",
        providerCode: "THIS_INVOICE_ALREADY_EXISTS",
        message: body.message || "Steadfast already has this invoice",
        fields,
        retryable: false,
        uncertain: true,
      });
    }
    if (effective === 404) {
      return failure({
        httpStatus: status,
        code: "COURIER_NOT_FOUND",
        providerCode: "404",
        message: body.message || "Steadfast could not find it",
        fields,
        retryable: false,
        uncertain: false,
      });
    }
    const firstField = flattenStrings(fields, [])[0];
    return failure({
      httpStatus: status,
      code: "COURIER_VALIDATION_FAILED",
      providerCode: String(effective),
      message: body.message || firstField || "Steadfast rejected the request",
      fields,
      retryable: false,
      uncertain: false,
    });
  }

  return failure({
    httpStatus: status,
    code: "COURIER_UNAVAILABLE",
    providerCode: "UNEXPECTED_BODY",
    message: "Steadfast answered with an unexpected body",
    retryable: true,
    uncertain: true,
  });
}

function networkFailure(errCode) {
  return failure({
    httpStatus: null,
    code: "COURIER_UNAVAILABLE",
    providerCode: errCode || "NETWORK_ERROR",
    message: "Steadfast did not answer (timeout or network error)",
    retryable: true,
    uncertain: true,
  });
}

function toErrorList(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [raw];
    } catch {
      return [raw];
    }
  }
  return [String(raw)];
}

function parseBulkItems(body) {
  if (!isPlainObject(body) || !Array.isArray(body.data)) return [];
  return body.data.map((item) => {
    const ok = item.status === "success" && item.consignment_id != null;
    const errors = toErrorList(item.error);
    return {
      invoice: item.invoice,
      status: item.status ?? null,
      ok,
      consignmentId: item.consignment_id != null ? String(item.consignment_id) : null,
      trackingCode: item.tracking_code ?? null,
      trackingLink: item.tracking_link ?? null,
      providerStatus: ok ? "in_review" : null,
      errors,
      duplicate: errors.some((e) => /THIS_INVOICE_ALREADY_EXISTS|already (exists|been taken)/i.test(e)),
    };
  });
}

module.exports = { normalizeResponse, networkFailure, parseBulkItems };
