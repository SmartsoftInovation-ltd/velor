// Steadfast implementation of the CourierProvider contract for booking, bulk booking,
// status and reconcile lookups. No Mongo and no axios here: HTTP lives in steadfastClient.js.
// Account-level errors thrown by the client (401, 403, 429, suspended, not configured,
// local rate limit) propagate unchanged. Methods not listed here stay "not supported".

const crypto = require("crypto");
const { CourierProvider } = require("../CourierProvider");
const { customError } = require("../../../../lib/CustomError");
const { createSteadfastClient } = require("./steadfastClient");
const { parseBulkItems } = require("./steadfastResponse");
const mapper = require("./steadfastMapper");
const { mapStatus } = require("./steadfastStatus");

const MAX_BULK = 500;

const unavailable = (message) => new customError(message, 502, "COURIER_UNAVAILABLE");

function rejectedLocally(fields) {
  return {
    outcome: "rejected",
    error: {
      code: "COURIER_VALIDATION_FAILED",
      message: "Booking details break Steadfast's limits",
      fields,
      fieldSource: "local",
      httpStatus: null,
      retryable: false,
    },
  };
}

// Result for a failed envelope. `uncertain` means the parcel may exist at Steadfast.
function failedResult(env) {
  const { code, message, fields } = env.error;
  const error = { code, message, fields, httpStatus: env.httpStatus };
  if (fields) error.fieldSource = "provider";
  if (env.uncertain) return { outcome: "unknown", error: { ...error, retryable: env.error.retryable } };
  return { outcome: "rejected", error: { ...error, retryable: false } };
}

function bookedResult(c, serviceAlert) {
  return {
    outcome: "booked",
    consignmentId: String(c.consignment_id),
    trackingCode: c.tracking_code,
    trackingLink: c.tracking_link,
    providerStatus: c.status || "in_review",
    serviceAlert,
  };
}

const statusResult = (providerStatus) => ({ providerStatus, ...mapStatus(providerStatus) });

class SteadfastProvider extends CourierProvider {
  constructor({ clientFactory = createSteadfastClient } = {}) {
    super();
    this.clientFactory = clientFactory;
  }

  get name() {
    return "steadfast";
  }

  validate(input) {
    return mapper.validate(input);
  }

  mapStatus(providerStatus) {
    return mapStatus(providerStatus);
  }

  capabilities() {
    return {
      cancel: false,
      sandbox: false,
      bulk: "sync",
      bulkMax: MAX_BULK,
      returnRequest: "none",
      chargeQuote: false,
      balance: true,
      payouts: false,
      webhookAuth: "none",
      weightUnit: null,
    };
  }

  // A new client per call, so credentials are never held between calls.
  client(ctx) {
    return this.clientFactory({
      baseUrl: ctx.baseUrl,
      apiKey: ctx.credentials?.apiKey,
      secretKey: ctx.credentials?.secretKey,
      shipmentId: ctx.shipmentId ?? null,
      onAccountEvent: ctx.onAccountEvent ?? null,
      onCall: ctx.onCall ?? null,
    });
  }

  async book(ctx, input) {
    const mapped = mapper.toCreateOrderPayload(input);
    if (!mapped.ok) return rejectedLocally(mapped.fields);
    const env = await this.client(ctx).createOrder(mapped.payload);
    if (env.ok) return bookedResult(env.data.consignment, env.serviceAlert);
    return failedResult(env);
  }

  async bookMany(ctx, inputs) {
    const results = {};
    const sent = []; // { invoice, payload }
    const seen = new Set();

    (inputs || []).forEach((input, index) => {
      const invoice = input && typeof input.invoice === "string" && input.invoice ? input.invoice : null;
      const mapped = mapper.toCreateOrderPayload(input);
      if (invoice && seen.has(invoice)) {
        // Matching is by invoice, so a repeat cannot share its key.
        results[`#${index}`] = {
          outcome: "rejected",
          error: {
            code: "COURIER_VALIDATION_FAILED",
            message: "Duplicate invoice in batch",
            fields: { invoice: "Duplicate invoice in batch" },
            fieldSource: "local",
            httpStatus: null,
            retryable: false,
          },
        };
        return;
      }
      if (invoice) seen.add(invoice);
      const key = invoice || `#${index}`;
      if (!mapped.ok) {
        results[key] = rejectedLocally(mapped.fields);
        return;
      }
      sent.push({ invoice: mapped.payload.invoice, payload: mapped.payload });
      results[mapped.payload.invoice] = null;
    });

    if (sent.length === 0) return results;
    if (sent.length > MAX_BULK) {
      throw new customError("At most 500 parcels per bulk call", 422, "COURIER_VALIDATION_FAILED");
    }

    const env = await this.client(ctx).createOrdersBulk(sent.map((s) => s.payload));
    if (!env.ok) {
      const failed = failedResult(env);
      sent.forEach((s) => { results[s.invoice] = failed; });
      return results;
    }

    const byInvoice = new Map(parseBulkItems(env.data).map((item) => [item.invoice, item]));
    sent.forEach(({ invoice }) => {
      const item = byInvoice.get(invoice);
      if (!item) {
        results[invoice] = {
          outcome: "unknown",
          error: {
            code: "COURIER_UNAVAILABLE",
            message: "Steadfast did not report this parcel in its answer",
            fields: null,
            httpStatus: env.httpStatus,
            retryable: true,
          },
        };
      } else if (item.ok) {
        results[invoice] = bookedResult(
          { consignment_id: item.consignmentId, tracking_code: item.trackingCode, tracking_link: item.trackingLink, status: item.providerStatus },
          null,
        );
      } else if (item.status === "success" || item.errors.length === 0) {
        // A "success" item, or one with no sentence: Steadfast may still hold the parcel, so reconcile asks by invoice.
        results[invoice] = {
          outcome: "unknown",
          error: {
            code: "COURIER_UNAVAILABLE",
            message: item.status === "success"
              ? "Steadfast accepted this parcel without a consignment id"
              : "Steadfast did not give a reason",
            fields: null,
            httpStatus: env.httpStatus,
            retryable: true,
          },
        };
      } else {
        results[invoice] = {
          outcome: item.duplicate ? "unknown" : "rejected",
          error: {
            code: item.duplicate ? "COURIER_DUPLICATE_INVOICE" : "COURIER_VALIDATION_FAILED",
            message: item.errors.join("; "),
            fields: null,
            httpStatus: env.httpStatus,
            retryable: false,
          },
        };
      }
    });
    return results;
  }

  async getStatus(ctx, ref) {
    const client = this.client(ctx);
    const env = ref && ref.consignmentId != null
      ? await client.statusByCid(ref.consignmentId)
      : await client.statusByInvoice(ref && ref.invoice);
    if (!env.ok) throw unavailable("Steadfast status unavailable");
    return statusResult(env.data.delivery_status);
  }

  async getTracking(ctx, { invoice } = {}) {
    const env = await this.client(ctx).trackingsByInvoice(invoice);
    if (!env.ok) {
      if (env.error.code === "COURIER_NOT_FOUND") return [];
      throw unavailable("Steadfast tracking unavailable");
    }
    const rows = Array.isArray(env.data.tracking) ? env.data.tracking : [];
    const events = [];
    for (const row of rows) {
      const when = new Date(row.created_at);
      if (Number.isNaN(when.getTime())) continue;
      events.push({
        externalId: crypto.createHash("sha1").update(`${row.created_at}|${row.text}`).digest("hex").slice(0, 24),
        text: String(row.text ?? "").slice(0, 500),
        occurredAt: when.toISOString(),
        consignmentId: row.consignment_id != null ? String(row.consignment_id) : null,
      });
    }
    return events;
  }

  async getReturnProgress(ctx, { consignmentId } = {}) {
    const env = await this.client(ctx).statusWithReturnByCid(consignmentId);
    if (!env.ok) throw unavailable("Steadfast status unavailable");
    return statusResult(env.data.delivery_status);
  }

  // found: true | false | null (null = could not tell; reconcile later).
  async findByInvoice(ctx, invoice) {
    const client = this.client(ctx);
    const env = await client.statusByInvoice(invoice);
    if (!env.ok) {
      if (env.error.code === "COURIER_NOT_FOUND") return { found: false };
      return { found: null, error: { code: env.error.code, message: env.error.message } };
    }
    const tracking = await client.trackingsByInvoice(invoice);
    const first = tracking.ok && Array.isArray(tracking.data.tracking) ? tracking.data.tracking[0] : null;
    return {
      found: true,
      providerStatus: env.data.delivery_status,
      consignmentId: first && first.consignment_id != null ? String(first.consignment_id) : null,
    };
  }

  async getBalance(ctx) {
    const env = await this.client(ctx).getBalance();
    if (!env.ok) throw unavailable("Steadfast balance unavailable");
    return { balance: Number(env.data.current_balance) };
  }
}

const steadfastProvider = new SteadfastProvider();

module.exports = { SteadfastProvider, steadfastProvider };
