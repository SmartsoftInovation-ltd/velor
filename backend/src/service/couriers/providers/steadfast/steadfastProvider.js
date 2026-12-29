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
const webhook = require("./steadfastWebhook");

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

const MAX_TEXT = 500;
const PAYOUT_PAGE_SIZE = 10;
const RETURN_PAGE_SIZE = 10;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const textOf = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_TEXT) : null);
const idOf = (v) => (typeof v === "number" && Number.isFinite(v) ? String(v) : textOf(v));
const numOf = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// List answers are a bare array (items) or an object carrying the rows under `data`.
function rowsOf(data) {
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

// A failed read is "unavailable", except 404 which means there is nothing to list.
function failedRead(env, what) {
  if (env.error?.code === "COURIER_NOT_FOUND") return null;
  throw unavailable(`Steadfast ${what} unavailable`);
}

// What the Shipment stores "as sent": the normalised values Steadfast received.
const snapshotFromPayload = (payload, input) => ({
  recipient: {
    name: payload.recipient_name,
    phone: payload.recipient_phone,
    altPhone: payload.alternative_phone ?? null,
    email: payload.recipient_email ?? null,
    address: payload.recipient_address,
  },
  codAmount: payload.cod_amount,
  note: payload.note ?? null,
  itemDescription: payload.item_description ?? null,
  totalLot: payload.total_lot ?? null,
  deliveryType: input.deliveryType ?? "home",
});

const ACCOUNT_MESSAGES = Object.freeze({
  auth_failed: "Steadfast rejected the API key or secret key. Check both in Courier Settings, then test the connection.",
  restricted: "Your Steadfast account is inactive or its KYC needs to be submitted.",
  lockout: "Steadfast has paused this key after too many attempts. Try again later.",
});

const statusResult = (providerStatus) => ({ providerStatus, ...mapStatus(providerStatus) });

class SteadfastProvider extends CourierProvider {
  constructor({ clientFactory = createSteadfastClient } = {}) {
    super();
    this.clientFactory = clientFactory;
  }

  get name() {
    return "steadfast";
  }

  get label() {
    return "Steadfast";
  }

  validate(input) {
    return mapper.validate(input);
  }

  toPayload(input, ctx) { // eslint-disable-line no-unused-vars
    return mapper.toCreateOrderPayload(input);
  }

  snapshot(payload, input) {
    return snapshotFromPayload(payload, input);
  }

  accountMessages() {
    return { ...ACCOUNT_MESSAGES };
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
      returnRequest: "recall",
      chargeQuote: false,
      balance: true,
      payouts: true,
      webhookAuth: "hmac",
      weightUnit: null,
      statusSource: "poll",
      locations: false,
      stores: false,
      invoiceLookup: true,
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
    // null, "" and text are "no figure", not 0: Number(null) would show a made-up empty wallet
    const raw = env.data.current_balance;
    const balance = typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "") ? Number(raw) : NaN;
    return { balance: Number.isFinite(balance) ? balance : null };
  }

  verifyWebhook(headers, rawBody, secrets) {
    return webhook.verifyWebhook(headers, rawBody, secrets);
  }

  parseWebhook(headers, body) {
    return webhook.parseWebhook(body);
  }

  // Asks Steadfast to bring a parcel back. The write is uncertain after a timeout, a 5xx or a
  // non-JSON answer, so those say "unknown". Account-level errors propagate from the client.
  async requestReturn(ctx, { consignmentId } = {}, reason) {
    const id = /^\d+$/.test(String(consignmentId)) ? Number(consignmentId) : consignmentId;
    const env = await this.client(ctx).createReturnRequest({ consignmentId: id, reason });
    if (env.ok) {
      const status = typeof env.data.status === "string" && env.data.status ? env.data.status : "pending";
      return { outcome: "requested", externalId: String(env.data.id), status };
    }
    if (env.uncertain) return { outcome: "unknown" };
    return { outcome: "refused", reason: String(env.error.message || "Steadfast refused the request").slice(0, MAX_TEXT) };
  }

  async listCancelRequests(ctx, { page = 1, perPage = 100 } = {}) {
    const env = await this.client(ctx).getParcelStates("return_requests", { perPage, page });
    if (!env.ok) {
      failedRead(env, "cancel requests");
      return { items: [], lastPage: page };
    }
    const items = [];
    for (const row of rowsOf(env.data)) {
      if (!isObject(row)) continue;
      const externalId = idOf(row.request_id ?? row.id);
      if (!externalId) continue;
      items.push({
        externalId,
        consignmentId: idOf(row.consignment?.consignment_id ?? row.consignment_id),
        reasonId: numOf(row.reason_id),
        reason: textOf(row.reason),
        note: textOf(row.note),
        requestedAt: webhook.parseDhakaTime(row.requested_at),
      });
    }
    const last = numOf(env.data.meta?.last_page);
    const rows = rowsOf(env.data).length;
    return { items, lastPage: last && last >= 1 ? last : rows >= perPage ? page + 1 : page };
  }

  async listParcels(ctx, state, { page = 1, perPage = 100 } = {}) {
    const env = await this.client(ctx).getParcelStates(state, { perPage, page });
    if (!env.ok) {
      failedRead(env, "parcels");
      return { items: [], lastPage: page };
    }
    const items = [];
    for (const row of rowsOf(env.data)) {
      const consignmentId = isObject(row) ? idOf(row.consignment_id) : null;
      if (!consignmentId) continue;
      items.push({ consignmentId, invoice: textOf(row.invoice), trackingCode: textOf(row.tracking_code) });
    }
    const last = numOf(env.data.meta?.last_page);
    const rows = rowsOf(env.data).length;
    return { items, lastPage: last && last >= 1 ? last : rows >= perPage ? page + 1 : page };
  }

  async listReturns(ctx, { page = 1 } = {}) {
    const env = await this.client(ctx).getReturnRequests({ page });
    if (!env.ok) {
      failedRead(env, "returns");
      return { items: [], hasMore: false };
    }
    const rows = rowsOf(env.data);
    const items = [];
    for (const row of rows) {
      if (!isObject(row)) continue;
      const externalId = idOf(row.id ?? row.request_id);
      const consignmentId = idOf(row.consignment_id ?? row.consignment?.consignment_id);
      if (!externalId && !consignmentId) continue;
      items.push({
        externalId,
        consignmentId,
        invoice: textOf(row.invoice ?? row.consignment?.invoice),
        status: textOf(row.status)?.toLowerCase() ?? null,
        reason: textOf(row.reason),
        updatedAt: webhook.parseDhakaTime(row.updated_at),
      });
    }
    return { items, hasMore: rows.length === RETURN_PAGE_SIZE };
  }

  async listPayouts(ctx, { page = 1 } = {}) {
    const env = await this.client(ctx).listPayments({ page, sort: "desc" });
    if (!env.ok) {
      failedRead(env, "payouts");
      return { items: [], hasMore: false };
    }
    const rows = Array.isArray(env.data.payments) ? env.data.payments : [];
    const items = [];
    for (const row of rows) {
      const paymentId = isObject(row) ? idOf(row.payment_id ?? row.id) : null;
      if (!paymentId) continue;
      items.push({
        paymentId,
        amount: numOf(row.amount),
        charges: numOf(row.charges),
        total: numOf(row.total),
        dueBills: numOf(row.due_bills),
        paidBills: numOf(row.paid_bills),
        method: textOf(row.method),
        statusLabel: textOf(row.status_label),
        providerCreatedAt: webhook.parseDhakaTime(row.created_at),
        readyAt: webhook.parseDhakaTime(row.ready_at),
        paidAt: webhook.parseDhakaTime(row.paid_at),
      });
    }
    return { items, hasMore: rows.length === PAYOUT_PAGE_SIZE };
  }

  // The shape of /payments/{id} is not documented: take the first array at a known place and
  // keep rows that name an invoice or a consignment. Others are counted, not guessed at.
  async getPayout(ctx, paymentId) {
    const env = await this.client(ctx).getPayment(paymentId);
    if (!env.ok) return failedRead(env, "payout");
    const body = env.data;
    const rows = [body.data?.parcels, body.data?.consignments, body.parcels, body.consignments, body.data].find(Array.isArray) || [];
    const parcels = [];
    let dropped = 0;
    for (const row of rows) {
      const invoice = isObject(row) ? textOf(row.invoice) : null;
      const consignmentId = isObject(row) ? idOf(row.consignment_id) : null;
      if (!invoice && !consignmentId) {
        dropped += 1;
        continue;
      }
      parcels.push({
        consignmentId,
        invoice,
        codAmount: numOf(row.cod_amount ?? row.cod),
        charge: numOf(row.delivery_charge ?? row.charge),
      });
    }
    return { paymentId: String(paymentId), parcels, dropped };
  }
}

const steadfastProvider = new SteadfastProvider();

module.exports = { SteadfastProvider, steadfastProvider, snapshotFromPayload };
