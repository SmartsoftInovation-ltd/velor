// Provider-neutral courier contract (ADR-002). Services call getProvider(name) and
// never branch on a provider name. No Mongo, models or axios in this folder.
const { customError } = require("../../../lib/CustomError");

const SHIPMENT_STATUSES = ["booking", "booked", "unknown_booking", "failed", "in_transit", "on_hold",
  "awaiting_approval", "delivered", "partially_delivered", "cancelled", "exception"];

// The last bucket is called "needs_attention" in status-lifecycle.md; its code value is
// "exception" (UI label "Needs attention"). booking / unknown_booking / failed have no
// provider bucket: the shipment DTO decides those.
const SHIPMENT_BUCKETS = ["booked", "in_transit", "awaiting_approval", "final", "returning", "returned", "exception"];

const DEFAULT_CAPABILITIES = Object.freeze({
  cancel: false,
  sandbox: false,
  bulk: "none", // "sync" | "async" | "queued" | "none"
  bulkMax: 0,
  returnRequest: "none",
  chargeQuote: false,
  balance: false,
  payouts: false,
  webhookAuth: "none",
  weightUnit: null,
  statusSource: "poll", // "poll" | "webhook"
  locations: false,
  stores: false,
  invoiceLookup: false, // findByInvoice can answer "is this invoice booked?"
});

const DEFAULT_ACCOUNT_MESSAGES = Object.freeze({
  auth_failed: "The courier refused the login. Check Courier Settings.",
  restricted: "The courier account is restricted.",
  lockout: "The courier paused this account after too many requests. Try again later.",
});

/**
 * @typedef {Object} BookingInput  // built by ShipmentService from Order + settings
 * @property {string} invoice
 * @property {{name: string, phone: string, altPhone: (string|null), email: (string|null), address: string}} recipient
 * @property {number} codAmount
 * @property {string} [note] @property {string} [itemDescription] @property {number} [totalLot]
 * @property {string|null} [defaultNote]
 * @property {boolean} [exchange]
 * @property {"home"|"hub"} deliveryType
 * @property {number} [weightKg]                    // pathao: 0.5-10; ignored by Steadfast
 * @property {"document"|"parcel"} [itemType]       // pathao 1|2
 * @property {"normal"|"on_demand"} [deliverySpeed] // pathao 48|12
 * @property {number} [itemQuantity]
 * @property {{cityId: (number|null), zoneId: (number|null), areaId: (number|null)}} [destination] // null -> key omitted
 * @property {number} [storeId]                     // overrides ctx.storeId
 *
 * @typedef {Object} BookingResult
 * @property {"booked"|"rejected"|"unknown"} outcome
 * @property {string} [consignmentId] @property {string} [trackingCode] @property {string} [trackingLink]
 * @property {string} [providerStatus]
 * @property {{code,message}} [serviceAlert]       // SF `service_alert`: booked, but show a banner
 * @property {{code,message,fields,httpStatus,retryable}} [error]
 *
 * @typedef {Object} CourierContext
 * @property {string} tenantId
 * @property {Object} credentials   // provider-shaped:
 *   // steadfast: {apiKey, secretKey}
 *   // pathao:    {clientId, clientSecret, username, password}
 * @property {string} baseUrl       // pathao: from the environment table, never typed by a user
 * @property {"sandbox"|"live"} [environment]
 * @property {number} [storeId]     // pathao default pickup store
 * @property {string} [shipmentId]
 * @property {string} [batchId]
 */

function notSupported(provider, method) {
  return new customError(`${method} is not supported by ${provider.name}`, 422, "ACTION_NOT_SUPPORTED");
}

class CourierProvider {
  get name() {
    throw new Error("CourierProvider subclasses must define name");
  }

  // The name staff read ("Steadfast", "Pathao").
  get label() {
    return this.name;
  }

  validate(input) { // eslint-disable-line no-unused-vars
    return { ok: true, fields: {} };
  }

  // BookingInput -> {ok, payload?, fields?, warnings, codOverride?}: what book() would send.
  toPayload(input, ctx) { throw notSupported(this, "toPayload"); } // eslint-disable-line no-unused-vars
  // Sent payload -> the Shipment's "as sent" fields.
  snapshot(payload, input) { throw notSupported(this, "snapshot"); } // eslint-disable-line no-unused-vars

  // Texts for an account stop (auth refused, restricted, locked out), shown to staff.
  accountMessages() {
    return { ...DEFAULT_ACCOUNT_MESSAGES };
  }

  // Best-effort city match for an address's district: {id, name} or null. Never throws.
  async suggestCity(ctx, name) { return null; } // eslint-disable-line no-unused-vars

  async book(ctx, input) { throw notSupported(this, "book"); }
  async bookMany(ctx, inputs) { throw notSupported(this, "bookMany"); }
  async getStatus(ctx, ref) { throw notSupported(this, "getStatus"); }
  async getTracking(ctx, ref) { throw notSupported(this, "getTracking"); }
  async findByInvoice(ctx, invoice) { throw notSupported(this, "findByInvoice"); }
  async getReturnProgress(ctx, ref) { throw notSupported(this, "getReturnProgress"); }
  async requestReturn(ctx, ref, reason) { throw notSupported(this, "requestReturn"); }
  async listCancelRequests(ctx, page) { throw notSupported(this, "listCancelRequests"); }
  async listReturns(ctx, page) { throw notSupported(this, "listReturns"); }
  async listPayouts(ctx, page) { throw notSupported(this, "listPayouts"); }
  async getPayout(ctx, id) { throw notSupported(this, "getPayout"); }
  async listParcels(ctx, state, page) { throw notSupported(this, "listParcels"); }
  async getBalance(ctx) { throw notSupported(this, "getBalance"); }

  // OAuth couriers, stores, locations and quotes (Pathao). Unsupported by default.
  async testConnection(ctx) { throw notSupported(this, "testConnection"); }
  async listStores(ctx) { throw notSupported(this, "listStores"); }
  async createStore(ctx, input) { throw notSupported(this, "createStore"); }
  async lookupLocations(ctx, level, parentId) { throw notSupported(this, "lookupLocations"); }
  async quoteCharge(ctx, input) { throw notSupported(this, "quoteCharge"); }

  // Settings hooks, called for every courier so they never throw. accountKey identifies the
  // credential set (null: the courier has no per-account state to reset); forgetCredentials drops
  // cached tokens and pauses for it; tokenExpiresAt is the cached token's expiry as ISO text.
  accountKey(ctx) { return null; } // eslint-disable-line no-unused-vars
  async forgetCredentials(ctx) {} // eslint-disable-line no-unused-vars
  async tokenExpiresAt(ctx) { return null; } // eslint-disable-line no-unused-vars

  // Headers a webhook reply must carry; none by default.
  webhookResponseHeaders(secrets) { return {}; } // eslint-disable-line no-unused-vars

  // Milliseconds until the next status poll; null means "use the scheduler default".
  nextPollDelay(shipment, health) { return null; } // eslint-disable-line no-unused-vars

  // Whether a webhook courier heard about this shipment recently enough that a safety-net poll
  // has nothing to catch. A polled courier is never "fresh": its poll is the status source.
  isStatusFresh(shipment) { return false; } // eslint-disable-line no-unused-vars

  // Stored providerStatus values that mean the goods are coming back ({ comingBack, received }),
  // for a courier whose returns are events rather than statuses. null: the shipment status tells.
  returnStatusValues() { return null; }

  // Webhooks are deferred, so these are synchronous and unsupported by default.
  verifyWebhook(headers, rawBody, secrets) { throw notSupported(this, "verifyWebhook"); }
  parseWebhook(headers, body) { throw notSupported(this, "parseWebhook"); }

  // Unknown values must never throw: they land in the exception bucket.
  mapStatus(providerStatus) { // eslint-disable-line no-unused-vars
    return { status: "exception", bucket: "exception", final: false, confirmed: false, recognised: false };
  }

  // Fresh copy so callers can't mutate the shared defaults.
  capabilities() {
    return { ...DEFAULT_CAPABILITIES };
  }
}

module.exports = { CourierProvider, SHIPMENT_STATUSES, SHIPMENT_BUCKETS, DEFAULT_CAPABILITIES, DEFAULT_ACCOUNT_MESSAGES };
