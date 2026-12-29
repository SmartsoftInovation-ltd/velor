// Pathao implementation of the CourierProvider contract (backend-design §1.3-§1.4): booking one
// order at a time, status from order info, stores, locations, price quotes and the webhook
// helpers. No Mongo and no HTTP client here: HTTP lives in pathaoClient.js, tokens in
// pathaoTokenManager.js. Redis, the client factory and the clock come in injected; the default
// Redis client is resolved on first use, so requiring this file never opens a connection.
// Account-level errors thrown by the client (auth, rate limit, not configured) propagate from
// single calls. Methods not listed here stay "not supported" (findByInvoice included).

const { CourierProvider } = require("../CourierProvider");
const { customError } = require("../../../../lib/CustomError");
const courierEvents = require("../../courierEvents");
const { createPauseStore } = require("../../courierPauseStore");
const { createRateLimiter } = require("../../courierRateLimiter");
const { createPathaoClient, issueToken } = require("./pathaoClient");
const { createTokenManager, credHash } = require("./pathaoTokenManager");
const { createLocations, matchCity } = require("./pathaoLocations");
const mapper = require("./pathaoMapper");
const { mapStatus, mapEvent, EVENT_TABLE } = require("./pathaoStatus");
const webhook = require("./pathaoWebhook");

// Our batch cap (backend-design §1.4); Pathao's own bulk endpoint is not used (bulk: "queued").
const MAX_BULK = 500;
const BULK_CONCURRENCY = 2;
const MAX_STORE_PAGES = 20;
const HOUR_MS = 3600000;
const DEFAULT_STALE_HOURS = 12;
const POLL_EVERY_MS = 6 * HOUR_MS;
const POLL_EVERY_RED_MS = 2 * HOUR_MS;
const WEIGHT = Object.freeze({ min: 0.5, max: 10 });
const DELIVERY_TYPE = Object.freeze({ normal: 48, on_demand: 12 });
const ITEM_TYPE = Object.freeze({ document: 1, parcel: 2 });
// Thrown before Pathao processed anything and true for every later order in a batch. A token
// 403 is thrown by the token manager (or the client's restricted pause) as ACCOUNT_RESTRICTED.
const ACCOUNT_CODES = new Set(["COURIER_AUTH_FAILED", "COURIER_RATE_LIMITED", "COURIER_NOT_CONFIGURED", "COURIER_ACCOUNT_RESTRICTED"]);
// A 403 comes back as an envelope (not thrown) but is just as true for every later order.
const ACCOUNT_RESULT_CODES = new Set(["COURIER_ACCOUNT_RESTRICTED"]);
const RETRYABLE_CODES = new Set(["COURIER_RATE_LIMITED", "COURIER_UNAVAILABLE"]);

const unavailable = (message) => new customError(message, 502, "COURIER_UNAVAILABLE");
const accountRestricted = () => new customError("Pathao refused this account", 403, "COURIER_ACCOUNT_RESTRICTED");
const isRestricted = (env) => Boolean(env && env.error && env.error.code === "COURIER_ACCOUNT_RESTRICTED");
const validationError = (message, fields) => {
  const err = new customError(message, 422, "COURIER_VALIDATION_FAILED");
  if (fields) err.data = { fields };
  return err;
};

const positiveIntId = (v) => {
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v ?? "")) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const numOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textOrNull = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const idText = (v) => (typeof v === "number" && Number.isFinite(v) ? String(v) : textOrNull(v));
const isTrue = (v) => v === true || v === 1 || v === "1";
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function rejectedLocally(fields) {
  return {
    outcome: "rejected",
    error: {
      code: "COURIER_VALIDATION_FAILED",
      message: "Booking details break Pathao's limits",
      fields,
      fieldSource: "local",
      httpStatus: null,
      retryable: false,
    },
  };
}

// Result for a failed envelope. `uncertain` means the order may exist at Pathao.
function failedResult(env) {
  const { code, message, fields } = env.error;
  const error = { code, message, fields: fields ?? null, httpStatus: env.httpStatus };
  if (fields) error.fieldSource = "provider";
  if (env.uncertain) return { outcome: "unknown", error: { ...error, retryable: Boolean(env.error.retryable) } };
  return { outcome: "rejected", error: { ...error, retryable: false } };
}

// Result for an error thrown while booking one order of a batch. A coded error from the client
// or token manager was raised before Pathao processed the order; anything else may have
// happened after it was sent, so it is uncertain, never failed. Its text is not passed on.
function thrownResult(err) {
  if (err instanceof customError && err.code) {
    const error = {
      code: err.code,
      message: err.message,
      fields: null,
      httpStatus: err.statusCode ?? null,
      retryable: RETRYABLE_CODES.has(err.code),
    };
    if (err.data && typeof err.data.retryAt === "string") error.retryAt = err.data.retryAt;
    return { outcome: "rejected", error };
  }
  return {
    outcome: "unknown",
    error: { code: "COURIER_UNAVAILABLE", message: "Pathao booking ended unexpectedly", fields: null, httpStatus: null, retryable: false },
  };
}

const given = (v) => v != null && v !== "";

// The default call hooks, resolved on first use (they write Mongo and need the tenant, which this
// file never touches directly): one API log row per HTTP attempt and the store's last success.
function defaultHooks() {
  const { createCallRecorder } = require("../../courierApiLog.service");
  const integrationState = require("../../courierIntegrationState.service");
  const { getTenantId } = require("../../../../tenancy/context");
  return { createCallRecorder, recordSuccess: () => integrationState.recordSuccess("pathao"), getTenantId };
}

// Every Pathao call feeds the API log and "last success" (so NO_SUCCESS_2H works for Pathao).
// ctx.onCall / ctx.onSuccess replace the defaults (a caller with its own recorder, a test); null
// turns one off. Outside a tenant nothing is recorded (the models are tenant-scoped). Each hook
// is guarded: a failure never changes the call.
function callObserver(ctx) {
  let hooks = null;
  const resolve = () => {
    if (!hooks) {
      try {
        hooks = defaultHooks();
      } catch {
        hooks = {};
      }
    }
    return hooks;
  };
  const inTenant = () => {
    const h = resolve();
    return typeof h.getTenantId === "function" && Boolean(h.getTenantId());
  };
  const onCall = ctx.onCall !== undefined
    ? ctx.onCall
    : (entry) => (inTenant() ? resolve().createCallRecorder({ shipmentId: ctx.shipmentId ?? null })(entry) : undefined);
  const onSuccess = ctx.onSuccess !== undefined
    ? ctx.onSuccess
    : () => (inTenant() ? resolve().recordSuccess() : undefined);
  return async (entry) => {
    if (typeof onCall === "function") {
      try {
        await onCall(entry);
      } catch {
        // ignored: the call result stands
      }
    }
    if (entry && entry.ok && typeof onSuccess === "function") {
      try {
        await onSuccess();
      } catch {
        // ignored: the call result stands
      }
    }
  };
}

// Tells the caller (ctx.onAccountEvent, e.g. the integration state) about an account stop. A
// listener that throws or rejects never changes the call's result.
function reportAccount(ctx, event) {
  const listener = ctx && ctx.onAccountEvent;
  if (typeof listener !== "function") return;
  try {
    const out = listener(event);
    if (out && typeof out.catch === "function") out.catch(() => {});
  } catch {
    // ignored: the booking result stands
  }
}

function reportThrown(ctx, err) {
  const code = err && err.code;
  if (code === "COURIER_AUTH_FAILED") reportAccount(ctx, { type: "auth_failed" });
  else if (code === "COURIER_ACCOUNT_RESTRICTED") reportAccount(ctx, { type: "restricted" });
  else if (code === "COURIER_RATE_LIMITED" && err.data && typeof err.data.retryAt === "string") {
    reportAccount(ctx, { type: "lockout", until: err.data.retryAt });
  }
}

// Runs fn; a thrown account error is reported, then rethrown unchanged.
async function reporting(ctx, fn) {
  try {
    return await fn();
  } catch (err) {
    reportThrown(ctx, err);
    throw err;
  }
}
const ITEM_TYPE_NAME = Object.freeze({ 1: "document", 2: "parcel" });
const DELIVERY_SPEED_NAME = Object.freeze({ 48: "normal", 12: "on_demand" });
const ACCOUNT_MESSAGES = Object.freeze({
  auth_failed: "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings.",
  restricted: "Pathao has restricted this account.",
  lockout: "Pathao is limiting requests for this account. Try again later.",
});

// The pickup store: the input's (a digit string becomes an integer), else the settings one. An
// input store id that is not a positive integer is kept as sent, so the mapper refuses it; it is
// never silently replaced by the settings store.
function storeIdFor(src, ctx) {
  if (given(src.storeId)) return positiveIntId(src.storeId) ?? src.storeId;
  // Settings keep the store id as a digit string (database-design §2); the mapper wants an integer.
  const fallback = ctx ? ctx.storeId : undefined;
  return given(fallback) ? (positiveIntId(fallback) ?? fallback) : src.storeId;
}

// A prepaid order collects nothing (PTH-011).
function prepare(input, ctx) {
  const src = input && typeof input === "object" ? input : {};
  const out = { ...src };
  const storeId = storeIdFor(src, ctx);
  if (storeId !== undefined) out.storeId = storeId;
  if (src.prepaid === true) out.codAmount = 0;
  return out;
}

function normaliseStore(row) {
  if (!row || typeof row !== "object") return null;
  const storeId = positiveIntId(row.store_id);
  if (storeId === null) return null;
  return {
    storeId,
    name: textOrNull(row.store_name),
    address: textOrNull(row.store_address),
    active: isTrue(row.is_active),
    cityId: positiveIntId(row.city_id),
    zoneId: positiveIntId(row.zone_id),
    isDefault: row.is_default_store === true,
    isDefaultReturn: row.is_default_return_store === true,
  };
}

// Tells the tenant's dashboards the login was refused. Called through the module object so tests
// can spy; the hash never goes into the payload.
function publishAuthFailed({ tenantId }) {
  return courierEvents.publish(
    String(tenantId),
    courierEvents.EVENTS.INTEGRATION_STATUS,
    courierEvents.integrationStatusPayload("pathao", { authStatus: "failed", pauseReason: "auth", pausedUntil: null, providerSuspended: null, alerts: [] }),
  );
}

const CONNECTION_STATUS = { COURIER_AUTH_FAILED: "auth_failed", COURIER_NOT_CONFIGURED: "not_configured" };

function connectionFailed(err, tokenIssued) {
  if (!(err instanceof customError) || !err.code) throw err;
  return {
    ok: false,
    status: CONNECTION_STATUS[err.code] || "unavailable",
    message: err.message,
    error: { code: err.code, message: err.message },
    detail: { tokenIssued, storeFound: false, storeActive: false, stores: [] },
  };
}

const toTime = (v) => (v instanceof Date ? v.getTime() : typeof v === "string" || typeof v === "number" ? new Date(v).getTime() : NaN);

function staleAfterMs() {
  const raw = process.env.PATHAO_POLL_STALE_HOURS;
  const n = raw == null || String(raw).trim() === "" ? NaN : Number(raw);
  return (Number.isFinite(n) && n > 0 ? n : DEFAULT_STALE_HOURS) * HOUR_MS;
}

class PathaoProvider extends CourierProvider {
  constructor({
    clientFactory = createPathaoClient,
    redis = null,
    now = () => Date.now(),
    sleep,
    tokenManager = null,
    pauseStore = null,
    locations = null,
    issue = issueToken,
    rateLimiter = null,
    onAuthFailed = publishAuthFailed,
  } = {}) {
    super();
    this.clientFactory = clientFactory;
    this.now = now;
    this.sleep = sleep;
    this.issue = issue;
    this.onAuthFailed = onAuthFailed;
    this.redisClient = redis;
    this.injected = { tokenManager, pauseStore, locations, rateLimiter };
    this.cached = {};
  }

  get name() {
    return "pathao";
  }

  get label() {
    return "Pathao";
  }

  // Resolved on first use: requiring redis.config opens a connection.
  redis() {
    return this.redisClient || require("../../../../config/redis.config").cache;
  }

  // Shared helpers, built lazily so the module-level singleton needs no Redis until first used.
  shared(name) {
    if (this.injected[name]) return this.injected[name];
    if (!this.cached[name]) {
      const provider = this;
      const lazyRedis = {
        get: (...a) => this.redis().get(...a),
        set: (...a) => this.redis().set(...a),
        del: (...a) => this.redis().del(...a),
        // Only when the real client has eval (ioredis does); a fake without it keeps get-then-del.
        get eval() {
          const client = provider.redis();
          return typeof client.eval === "function" ? (...a) => client.eval(...a) : undefined;
        },
      };
      if (name === "pauseStore") this.cached[name] = createPauseStore({ redis: this.redisClient || undefined, now: this.now });
      if (name === "tokenManager") {
        this.cached[name] = createTokenManager({ redis: lazyRedis, issue: this.issue, pauseStore: this.shared("pauseStore"), now: this.now, onAuthFailed: this.onAuthFailed });
      }
      if (name === "rateLimiter") this.cached[name] = createRateLimiter({ provider: "pathao", redis: this.redisClient || undefined, now: this.now });
      if (name === "locations") this.cached[name] = createLocations({ redis: lazyRedis });
    }
    return this.cached[name];
  }

  // A new client per call, so credentials are never held between calls. ctx.background (a bulk
  // chunk, review H1): its calls wait longer for the rate limiter and give way to staff's calls.
  client(ctx) {
    const limiter = this.shared("rateLimiter");
    const opts = {
      environment: ctx.environment,
      credentials: ctx.credentials,
      tenantId: ctx.tenantId,
      shipmentId: ctx.shipmentId ?? null,
      tokenManager: this.shared("tokenManager"),
      pauseStore: this.shared("pauseStore"),
      rateLimiter: ctx.background ? { acquire: (hash) => limiter.acquire(hash, { background: true }) } : limiter,
      onCall: callObserver(ctx),
      now: this.now,
    };
    if (this.sleep) opts.sleep = this.sleep;
    return this.clientFactory(opts);
  }

  capabilities() {
    return {
      cancel: false,
      sandbox: true,
      bulk: "queued",
      bulkMax: MAX_BULK,
      returnRequest: "none",
      chargeQuote: true,
      balance: false,
      payouts: false,
      webhookAuth: "sharedSecret",
      weightUnit: "kg",
      statusSource: "webhook",
      locations: true,
      stores: true,
      invoiceLookup: false,
    };
  }

  // Settings hooks. credHash throws on incomplete credentials; settings code gets null / a no-op.
  accountKey(ctx) {
    try {
      return credHash(ctx);
    } catch {
      return null;
    }
  }

  // The old credential's token and pause are no longer valid once settings change.
  async forgetCredentials(ctx) {
    const hash = this.accountKey(ctx);
    if (hash === null) return;
    await this.shared("tokenManager").forget(ctx.tenantId, hash, ctx);
  }

  async tokenExpiresAt(ctx) {
    if (this.accountKey(ctx) === null) return null;
    const peeked = await this.shared("tokenManager").peek(ctx);
    return peeked && Number.isFinite(peeked.expiresAt) ? new Date(peeked.expiresAt).toISOString() : null;
  }

  // ctx is optional; it supplies the default pickup store.
  validate(input, ctx) {
    return mapper.validate(prepare(input, ctx));
  }

  // A stored providerStatus is a webhook event name ("order.delivered") or an order-info slug
  // ("Pending"); slugs never start with "order.", so each goes to its own table.
  mapStatus(providerStatus) {
    if (typeof providerStatus === "string" && providerStatus.trim().startsWith("order.")) return mapEvent(providerStatus);
    return mapStatus(providerStatus);
  }

  // What book() sends: the settings store filled in, a prepaid order collecting 0 (with the
  // original amount kept as codOverride), else the mapper's own rounding override.
  toPayload(input, ctx) {
    const mapped = mapper.toCreateOrderPayload(prepare(input, ctx));
    if (!mapped.ok) return mapped;
    const original = input && input.codAmount;
    if (input && input.prepaid === true) {
      const { codOverride, ...rest } = mapped; // eslint-disable-line no-unused-vars
      return typeof original === "number" && original !== 0 ? { ...rest, codOverride: { original, reason: "prepaid" } } : rest;
    }
    return mapped;
  }

  snapshot(payload, input) {
    const p = payload || {};
    const dest = input && input.destination && typeof input.destination === "object" ? input.destination : {};
    return {
      recipient: {
        name: p.recipient_name,
        phone: p.recipient_phone,
        altPhone: p.recipient_secondary_phone ?? null,
        email: null,
        address: p.recipient_address,
      },
      codAmount: p.amount_to_collect,
      note: p.special_instruction ?? null,
      itemDescription: p.item_description ?? null,
      totalLot: null,
      deliveryType: "home",
      storeId: String(p.store_id),
      destination: {
        cityId: p.recipient_city ?? null,
        zoneId: p.recipient_zone ?? null,
        areaId: p.recipient_area ?? null,
        cityName: dest.cityName ?? null,
        zoneName: dest.zoneName ?? null,
        areaName: dest.areaName ?? null,
        source: dest.source ?? "pathao",
      },
      weightKg: p.item_weight,
      itemType: ITEM_TYPE_NAME[p.item_type],
      deliverySpeed: DELIVERY_SPEED_NAME[p.delivery_type],
      itemQuantity: p.item_quantity,
    };
  }

  accountMessages() {
    return { ...ACCOUNT_MESSAGES };
  }

  // A city for the address's district from the cached city list; any failure is "no suggestion".
  async suggestCity(ctx, name) {
    try {
      const row = matchCity(name, await this.lookupLocations(ctx, "city"));
      return row ? { id: row.id, name: row.name } : null;
    } catch {
      return null;
    }
  }

  async book(ctx, input) {
    const mapped = this.toPayload(input, ctx);
    if (!mapped.ok) return rejectedLocally(mapped.fields);
    const env = await reporting(ctx, () => this.client(ctx).createOrder(mapped.payload));
    if (!env.ok) {
      if (isRestricted(env)) reportAccount(ctx, { type: "restricted" });
      return failedResult(env);
    }
    const d = env.data;
    const result = {
      outcome: "booked",
      consignmentId: String(d.consignment_id),
      // Pathao has no separate tracking code: the consignment id is what customers track.
      trackingCode: String(d.consignment_id),
      providerStatus: textOrNull(d.order_status) || "Pending",
      deliveryFee: numOrNull(d.delivery_fee),
      warnings: mapped.warnings,
    };
    if (mapped.codOverride) result.codOverride = mapped.codOverride;
    return result;
  }

  // One order at a time, two in flight, results keyed by invoice (a repeat or a missing invoice
  // gets "#<index>"). After an account-level error the orders not yet sent get the same result
  // without a call: each would only fail the same way (and a 401 costs two requests).
  async bookMany(ctx, inputs) {
    const list = Array.isArray(inputs) ? inputs : [];
    if (list.length > MAX_BULK) {
      throw validationError(`At most ${MAX_BULK} parcels per bulk call`);
    }
    const results = {};
    const queue = [];
    const seen = new Set();
    list.forEach((input, index) => {
      const invoice = input && typeof input.invoice === "string" && input.invoice ? input.invoice : null;
      if (invoice && seen.has(invoice)) {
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
      results[key] = null;
      queue.push({ key, input });
    });

    let next = 0;
    let stopped = null;
    const worker = async () => {
      while (next < queue.length) {
        const { key, input } = queue[next];
        next += 1;
        if (stopped) {
          results[key] = stopped;
          continue;
        }
        try {
          results[key] = await this.book(ctx, input);
          const r = results[key];
          if (r.outcome === "rejected" && ACCOUNT_RESULT_CODES.has(r.error && r.error.code)) stopped = r;
        } catch (err) {
          results[key] = thrownResult(err);
          if (ACCOUNT_CODES.has(err && err.code)) stopped = results[key];
        }
      }
    };
    await Promise.all(Array.from({ length: BULK_CONCURRENCY }, worker));
    return results;
  }

  // Order info by consignment id; Pathao has no lookup by invoice.
  async getStatus(ctx, ref) {
    const cid = ref && ref.consignmentId;
    if (cid == null || cid === "") throw validationError("Pathao status needs a consignment id");
    const env = await reporting(ctx, () => this.client(ctx).orderInfo(cid));
    if (!env.ok) {
      if (env.error && env.error.code === "COURIER_NOT_FOUND") {
        throw new customError("Pathao does not know this consignment", 404, "COURIER_NOT_FOUND");
      }
      if (isRestricted(env)) {
        reportAccount(ctx, { type: "restricted" });
        throw accountRestricted();
      }
      throw unavailable("Pathao status unavailable");
    }
    const d = env.data || {};
    const slug = textOrNull(d.order_status_slug);
    return {
      providerStatus: slug,
      ...mapStatus(slug),
      statusText: textOrNull(d.order_status),
      updatedAt: textOrNull(d.updated_at),
      invoiceId: idText(d.invoice_id),
      consignmentId: idText(d.consignment_id),
      merchantOrderId: textOrNull(d.merchant_order_id),
    };
  }

  // Every page until current_page reaches last_page (capped, in case Pathao never says so).
  async listStores(ctx) {
    const client = this.client(ctx);
    const stores = [];
    for (let page = 1; page <= MAX_STORE_PAGES; page += 1) {
      const env = await client.listStores({ page });
      if (!env.ok) {
        if (isRestricted(env)) throw accountRestricted();
        throw unavailable("Pathao stores unavailable");
      }
      const data = env.data || {};
      for (const row of Array.isArray(data.data) ? data.data : []) {
        const store = normaliseStore(row);
        if (store) stores.push(store);
      }
      const current = Number(data.current_page);
      const last = Number(data.last_page);
      if (!(Number.isFinite(current) && Number.isFinite(last) && current < last)) break;
    }
    return stores;
  }

  // Token through the token manager, then GET /stores; checks the saved pickup store. Never
  // throws for a coded failure: the settings page shows the result.
  async testConnection(ctx) {
    try {
      await this.shared("tokenManager").getAccessToken(ctx);
    } catch (err) {
      return connectionFailed(err, false);
    }
    let stores;
    try {
      stores = await this.listStores(ctx);
    } catch (err) {
      return connectionFailed(err, true);
    }
    const storeId = positiveIntId(ctx.storeId);
    const store = storeId === null ? null : stores.find((s) => s.storeId === storeId);
    const detail = { tokenIssued: true, storeFound: Boolean(store), storeActive: Boolean(store && store.active), stores };
    if (store && store.active) return { ok: true, status: "store_found", message: "Connected", detail };
    let message;
    if (store) message = `Connected, but store ${storeId} is not active on this Pathao account`;
    else if (storeId === null) message = "Connected. Choose a pickup store.";
    else message = `Connected, but store ${storeId} is not on this Pathao account`;
    return { ok: false, status: store ? "store_inactive" : "store_missing", message, detail };
  }

  // level: "city" | "zone" | "area" → [{id, name, homeDelivery?, pickup?}] (platform cache, 7 days).
  async lookupLocations(ctx, level, parentId) {
    const client = this.client(ctx);
    return this.shared("locations").list(ctx.environment, level, parentId, client);
  }

  // Price plan for the six inputs (price-plan.md). Never cached here and never blocks booking.
  async quoteCharge(ctx, input) {
    const src = input && typeof input === "object" ? input : {};
    const dest = src.destination && typeof src.destination === "object" ? src.destination : {};
    const fields = {};
    // A given input store id must itself be a positive integer (a digit string is fine); only a
    // missing one falls back to the settings store.
    const storeId = given(src.storeId) ? positiveIntId(src.storeId) : positiveIntId(ctx.storeId);
    if (storeId === null) fields.storeId = "A Pathao store must be selected";
    const city = positiveIntId(dest.cityId);
    if (city === null) fields["destination.cityId"] = "Choose a city";
    const zone = positiveIntId(dest.zoneId);
    if (zone === null) fields["destination.zoneId"] = "Choose a zone";
    const kind = src.itemType ?? "parcel";
    if (!has(ITEM_TYPE, kind)) fields.itemType = "Item type must be document or parcel";
    const speed = src.deliverySpeed ?? "normal";
    if (!has(DELIVERY_TYPE, speed)) fields.deliverySpeed = "Delivery speed must be normal or on_demand";
    const w = src.weightKg ?? WEIGHT.min;
    if (typeof w !== "number" || !Number.isFinite(w) || w < 0) fields.weightKg = "Weight must be a number of kilograms";
    else if (w > WEIGHT.max) fields.weightKg = "Pathao takes up to 10 kg per parcel";
    if (Object.keys(fields).length) throw validationError("A quote needs a store, city, zone and a valid weight", fields);

    const env = await reporting(ctx, () => this.client(ctx).pricePlan({
      store_id: storeId,
      item_type: ITEM_TYPE[kind],
      delivery_type: DELIVERY_TYPE[speed],
      item_weight: Math.max(WEIGHT.min, Math.round(w * 100) / 100),
      recipient_city: city,
      recipient_zone: zone,
    }));
    if (!env.ok) {
      if (isRestricted(env)) {
        reportAccount(ctx, { type: "restricted" });
        throw accountRestricted();
      }
      throw unavailable("Pathao quote unavailable");
    }
    const d = env.data || {};
    return {
      finalPrice: numOrNull(d.final_price),
      price: numOrNull(d.price),
      discount: numOrNull(d.discount),
      promoDiscount: numOrNull(d.promo_discount),
      additionalCharge: numOrNull(d.additional_charge),
      codPercentage: numOrNull(d.cod_percentage),
      codEnabled: isTrue(d.cod_enabled),
      planId: numOrNull(d.plan_id),
    };
  }

  // secrets: {secret, previousSecret?, previousUntil?} (previousUntil = rotation + 48 h).
  verifyWebhook(headers, rawBody, secrets) {
    return webhook.verify(headers, { ...(secrets || {}), now: () => new Date(this.now()) });
  }

  parseWebhook(headers, body) {
    return { ...webhook.parse(body), dedupeKey: webhook.dedupeKey(body) };
  }

  webhookResponseHeaders(secrets) {
    return webhook.responseHeaders(secrets || {});
  }

  // The webhook is the truth; polling only catches gaps (polling-alternative.md): first poll
  // once the last webhook (or creation) is older than PATHAO_POLL_STALE_HOURS, then every 6 h
  // (every 2 h while the tenant's webhook health is red). Stop rules stay with the scheduler.
  // The event names that send goods back (returned, paid return, partial delivery, exchange and the
  // return stages) and the one that says they arrived (returned-to-merchant)
  returnStatusValues() {
    const rows = Object.entries(EVENT_TABLE);
    return {
      comingBack: rows.filter(([, r]) => (r.awaitsReturn || r.returnStage) && r.returnStage !== "received").map(([k]) => k),
      received: rows.filter(([, r]) => r.returnStage === "received").map(([k]) => k),
    };
  }

  // True while the shipment heard from its webhook within PATHAO_POLL_STALE_HOURS: the safety-net
  // poll then has nothing to catch and does not call Pathao.
  isStatusFresh(shipment) {
    const last = toTime(shipment && shipment.sync && shipment.sync.lastWebhookAt);
    return !Number.isNaN(last) && this.now() - last < staleAfterMs();
  }

  nextPollDelay(shipment, health) {
    const red = health === "red" || Boolean(health && (health.webhook === "red" || health.status === "red"));
    const every = red ? POLL_EVERY_RED_MS : POLL_EVERY_MS;
    const s = shipment || {};
    const last = toTime((s.sync && s.sync.lastWebhookAt) || s.createdAt);
    if (Number.isNaN(last)) return every;
    // Only stale shipments are polled; red health shortens the interval, not the staleness rule.
    const untilStale = last + staleAfterMs() - this.now();
    return untilStale > 0 ? untilStale : every;
  }
}

const pathaoProvider = new PathaoProvider();

module.exports = { PathaoProvider, pathaoProvider };
