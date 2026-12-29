// Shared fixtures for the courier security suite (Sprint 6 Task 17). Every value here is a fake
// that exists only to be searched for: if one turns up in a log line, a stored document, a queued
// job or an API answer, a secret leaked.
const mongoose = require("mongoose");
const request = require("supertest");
const { tenantFactory, forTenant } = require("../factories");
const { signWebhook } = require("../helpers/webhook");
const Tenant = require("../../src/models/platform/tenant.model");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierPayout = require("../../src/models/courierPayout.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");

const CANARY = {
  apiKey: "SFKEY-CANARY-7f3a91",
  secretKey: "SFSECRET-CANARY-91bd04",
  webhookToken: "whk-CANARY-55c2e8a1",
  phone: "01799000111",
  address: "Canary Road 7, Dhaka",
};
// A second store's canaries. None is a substring of A's (CANARYB, not CANARY-B), so a scan can say
// which store a value came from.
const CANARY_B = {
  apiKey: "SFKEY-CANARYB-2c8e17",
  secretKey: "SFSECRET-CANARYB-40aa93",
  webhookToken: "whk-CANARYB-8d1f6b02",
  phone: "01799000222",
  address: "Canary Lane 9, Chattogram",
};

// Names that hold a credential. The phone and address are customer data: some answers and jobs
// legitimately carry them (a shipment, an order email), so they are scanned on their own terms.
const SECRET_KINDS = ["apiKey", "secretKey", "webhookToken", "signature", "rotatedToken"];

const registry = new Map(); // value -> name
const register = (name, value) => {
  if (value) registry.set(String(value), name);
};
const registerCanary = (canary, prefix = "") => {
  for (const [name, value] of Object.entries(canary)) register(`${prefix}${name}`, value);
};
registerCanary(CANARY);
registerCanary(CANARY_B, "B.");

// Every X-Signature the suite computes is remembered and searched for too
const trackSignature = (signature) => {
  if (signature) register("signature", signature);
  return signature;
};
// A token minted during the run (S4) is a secret from then on
const trackRotatedToken = (token) => {
  if (token) register("rotatedToken", token);
  return token;
};

const kindOf = (name) => name.replace(/^B\./, "");

/** Names of the canaries (and run-time signatures and tokens) found in `text`. `personal: false` leaves out the phone and address. */
const scanForCanaries = (text, { personal = true } = {}) => {
  const haystack = String(text ?? "");
  const found = [];
  for (const [value, name] of registry) {
    if (!personal && !SECRET_KINDS.includes(kindOf(name))) continue;
    if (haystack.includes(value)) found.push(name);
  }
  return found;
};

/**
 * One store with courierV2 on, canary keys and a canary recipient, plus one document of each kind
 * the courier screens list. `tag` keeps invoices and consignment ids apart between stores.
 */
async function seedCanaryStore(ctx, { slug = "canaryshop", tag = "A", canary = tag === "A" ? CANARY : CANARY_B } = {}) {
  const tenant = await tenantFactory.create({ slug });
  await settings.updateSection(tenant._id, "steadfast", {
    enabled: true,
    baseUrl: TEST_BASE_URL,
    apiKey: canary.apiKey,
    secretKey: canary.secretKey,
    webhookToken: canary.webhookToken,
    courierV2: true,
  });
  settings.clearSettingsCache();
  const owner = await createUserIn(tenant, { owner: true, name: `Owner ${tag}` });
  const token = tokenFor(owner);
  const base = tag === "A" ? 7100 : 8100;
  const recipient = { name: `Canary ${tag}`, phone: canary.phone, address: canary.address };
  const shipping = { fullName: recipient.name, phone: canary.phone, address: canary.address };
  const day = new Date("2026-06-01T09:00:00.000Z");

  await Tenant.updateOne({ _id: tenant._id }, { $set: { ownerUserId: owner._id } });
  const product = await forTenant(tenant).product.create({ stock: 10, totalSales: 5 });

  const docs = await runForTenant(tenant._id, async () => {
    const order = (n, over = {}) => Order.create({
      items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
      totalAmount: 1000,
      finalAmount: 1060,
      paymentMethod: "cod",
      orderStatus: "Confirmed",
      invoiceId: `SL-${tag}-${n}`,
      shippingInfo: shipping,
      ...over,
    });
    const shipmentOrder = await order("S1", { orderStatus: "Shipped" });
    const returnOrder = await order("R1", { orderStatus: "Shipped", items: [{ name: "T-Shirt", quantity: 2, product: product._id }] });
    const readyOrder = await order("READY");
    const shipment = await Shipment.create({
      order: shipmentOrder._id,
      provider: "steadfast",
      invoice: `INV-${tag}-1`,
      status: "in_transit",
      active: true,
      consignmentId: String(base + 1),
      trackingCode: `TRK${tag}1`,
      recipient,
      codAmount: 1060,
      bookedAt: day,
      sync: { nextPollAt: new Date("2026-05-31T00:00:00.000Z") },
    });
    const returnShipment = await Shipment.create({
      order: returnOrder._id,
      provider: "steadfast",
      invoice: `INV-${tag}-2`,
      status: "cancelled",
      active: false,
      consignmentId: String(base + 2),
      trackingCode: `TRK${tag}2`,
      recipient,
      codAmount: 500,
      bookedAt: day,
      returnProgress: { providerStatus: "cancelled_return_received", at: day },
    });
    const batch = await CourierBatch.create({
      provider: "steadfast",
      status: "completed",
      total: 1,
      counts: { booked: 1, failed: 0, skipped: 0, pending: 0, checking: 0 },
      orderIds: [shipmentOrder._id],
      items: [{ order: shipmentOrder._id, shipment: shipment._id, invoice: shipment.invoice, chunk: 0, round: 0, status: "booked" }],
      chunks: 1,
      chunkSize: 100,
      createdBy: owner._id,
      finishedAt: day,
    });
    const payout = await CourierPayout.create({
      provider: "steadfast",
      paymentId: `SFC-${tag}-1`,
      amount: 1000,
      charges: 60,
      total: 1000,
      method: "bKash",
      statusLabel: "Paid",
      providerCreatedAt: day,
      paidAt: day,
      parcels: [{ consignmentId: shipment.consignmentId, invoice: shipment.invoice, codAmount: 1060, charge: 60 }],
      matchedShipments: 1,
      raw: { paymentId: `SFC-${tag}-1` },
      syncedAt: day,
    });
    const webhookEvent = await CourierWebhookEvent.create({
      provider: "steadfast",
      dedupeKey: `seed-${tag}-1`,
      authOk: true,
      signatureOk: true,
      result: "applied",
      headers: { "user-agent": "Steadfast-Webhook/1.0" },
      body: { notification_type: "delivery_status", consignment_id: Number(shipment.consignmentId), invoice: shipment.invoice, status: "delivered" },
      parsed: { notificationType: "delivery_status", consignmentId: shipment.consignmentId, invoice: shipment.invoice, status: "delivered" },
      shipment: shipment._id,
    });
    const apiLog = await CourierApiLog.create({
      provider: "steadfast",
      operation: "statusByCid",
      method: "GET",
      path: `/status_by_cid/${shipment.consignmentId}`,
      httpStatus: 200,
      ok: true,
      durationMs: 40,
      shipment: shipment._id,
      request: { consignment_id: shipment.consignmentId },
      response: { status: 200, delivery_status: "in_transit" },
    });
    return { shipmentOrder, returnOrder, readyOrder, shipment, returnShipment, batch, payout, webhookEvent, apiLog };
  });

  return { ctx, tag, slug, canary, tenant, owner, token, product, webhookKey: tenant.webhookKey, ...docs };
}

const oid = () => new mongoose.Types.ObjectId();

// ---- One concrete request per courier route, shared by the three suites ----------------------
// Keyed "METHOD /api/v1/path/pattern" exactly as routeInventory() spells it. `params` overrides
// the default value of a :param, `body` and `query` are sent as is. `webhook` and `platform` mark
// the two routes that do not use a store staff token.
const routeSpecs = (S) => {
  const lines = [{ productId: String(S.product._id), variantId: null, quantity: 1 }];
  return {
    "POST /api/v1/courier/pathao-create-order": { body: {} },
    "POST /api/v1/courier/pathao-bulk-create-orders": { body: {} },
    "GET /api/v1/courier/order-shortinfo/:id": { params: { id: "123" } },
    "GET /api/v1/courier/cities": {},
    "GET /api/v1/courier/zone/:cityId": { params: { cityId: "1" } },
    "GET /api/v1/courier/areas/:zoneId": { params: { zoneId: "1" } },
    "POST /api/v1/courier/steadfast-create-order": { body: {} },
    "POST /api/v1/courier/steadfast-bulk-create-orders": { body: {} },
    "PATCH /api/v1/courier/settings/:courier": { body: { defaultNote: "Call before delivery" } },
    "GET /api/v1/courier/settings/:courier": {},
    "POST /api/v1/courier/settings/:courier/test": {},
    "GET /api/v1/courier/settings/:courier/stores": {},
    "POST /api/v1/courier/settings/:courier/webhook-token": {},
    "GET /api/v1/courier/settings/:courier/logs": {},
    "GET /api/v1/courier-finance/steadfast/balance": {},
    "GET /api/v1/courier-finance/steadfast/payouts": {},
    "GET /api/v1/courier-finance/steadfast/payouts/:paymentId": {},
    "GET /api/v1/courier-finance/cod-report": {},
    "GET /api/v1/courier-locations/:provider/cities": { params: { provider: "pathao" } },
    "GET /api/v1/courier-locations/:provider/cities/:cityId/zones": { params: { provider: "pathao", cityId: "1" } },
    "GET /api/v1/courier-locations/:provider/zones/:zoneId/areas": { params: { provider: "pathao", zoneId: "1" } },
    "POST /api/v1/courier-return/create-courier-return": { body: { orderId: String(S.returnOrder._id) } },
    "GET /api/v1/courier-return/get-all-courier-returns": {},
    "POST /api/v1/hooks/steadfast/:webhookKey": { webhook: true },
    "GET /api/v1/shipments/ready": {},
    "POST /api/v1/shipments/preview": { body: { orderId: String(S.readyOrder._id) } },
    "POST /api/v1/shipments/quote": { body: { provider: "pathao", cityId: 1, zoneId: 1 } },
    "GET /api/v1/shipments/counts": {},
    "GET /api/v1/shipments/attention": {},
    "GET /api/v1/shipments/overview": { query: { from: "2026-01-01T00:00:00Z", to: "2026-12-31T00:00:00Z" } },
    "GET /api/v1/shipments/health": {},
    "GET /api/v1/shipments/couriers": {},
    "GET /api/v1/shipments/couriers/:provider/stores": { params: { provider: "steadfast" } },
    "GET /api/v1/shipments/returns": {},
    "GET /api/v1/shipments": {},
    "POST /api/v1/shipments": { body: { orderId: String(S.readyOrder._id) } },
    "POST /api/v1/shipments/bulk": { body: { orderIds: [String(S.readyOrder._id)] } },
    "GET /api/v1/shipments/batches/:batchId": {},
    "POST /api/v1/shipments/batches/:batchId/retry-failed": { body: {} },
    "GET /api/v1/shipments/by-order/:orderId": {},
    "GET /api/v1/shipments/:id": {},
    "GET /api/v1/shipments/:id/events": {},
    "POST /api/v1/shipments/:id/refresh": { body: {} },
    "POST /api/v1/shipments/:id/check": { body: {} },
    "POST /api/v1/shipments/:id/retry": { body: {} },
    "POST /api/v1/shipments/:id/resolve": { body: { found: false } },
    "POST /api/v1/shipments/:id/cancel-request": { body: { reason: "Customer called" } },
    "POST /api/v1/shipments/:id/return-request": { body: { reason: "Customer refused" } },
    "POST /api/v1/shipments/:id/receive": { params: { id: String(S.returnShipment._id) }, body: { lines, note: "All good" } },
    "GET /api/v1/platform/tenants/:tenantId/courier/health": { platform: true },
    "GET /api/v1/platform/tenants/:tenantId/courier/logs": { platform: true },
    "GET /api/v1/platform/tenants/:tenantId/settings": { platform: true },
    "GET /api/v1/platform/tenants/:tenantId/settings/webhooks": { platform: true },
    "PATCH /api/v1/platform/tenants/:tenantId/settings/*": { platform: true, params: { "*": "couriers/steadfast" }, body: { defaultNote: "Platform note" } },
  };
};

const WEBHOOK_RAW = JSON.stringify({
  notification_type: "delivery_status", consignment_id: 7101, invoice: "INV-A-1", cod_amount: 1060, status: "Delivered", delivery_charge: 60, tracking_message: "Delivered", updated_at: "2026-06-01 10:00:00",
});

// The path of a route with its :params filled in
const buildPath = (route, S, spec = {}) => {
  const values = {
    id: String(S.shipment._id), batchId: String(S.batch._id), orderId: String(S.shipmentOrder._id), paymentId: S.payout.paymentId,
    courier: "steadfast", webhookKey: S.webhookKey, tenantId: String(S.tenant._id), ...(spec.params || {}),
  };
  return route.fullPath.replace(/:(\w+)/g, (_, name) => values[name]).replace("*", values["*"] ?? "x");
};

/**
 * Sends one route's request. auth: { token } for a store staff user, { headers } for a platform
 * operator; the webhook signs with the store's own canary token (the signature is remembered).
 */
const execute = (server, route, S, spec, { token, headers = {}, bearer, webhookToken = S.canary.webhookToken, tenant = S.slug, noToken = false } = {}) => {
  const url = buildPath(route, S, spec);
  const method = route.method.toLowerCase();
  if (spec.webhook) {
    const raw = WEBHOOK_RAW;
    const signature = trackSignature(signWebhook(raw, webhookToken));
    return request(server)[method](url).set({
      authorization: `Bearer ${bearer ?? webhookToken}`,
      "x-signature": signature,
      "idempotency-key": `route-${Math.random().toString(36).slice(2)}`,
      "content-type": "application/json",
      "user-agent": "Steadfast-Webhook/1.0",
    }).send(raw);
  }
  let req = request(server)[method](url);
  if (!spec.platform) req = req.set("x-tenant", tenant);
  if (token && !noToken) req = req.set("Authorization", `Bearer ${token}`);
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  if (spec.query) req = req.query(spec.query);
  if (spec.body !== undefined) req = req.send(spec.body);
  return req;
};

module.exports = {
  routeSpecs, buildPath, execute, WEBHOOK_RAW,
  CANARY, CANARY_B, SECRET_KINDS, seedCanaryStore, scanForCanaries, trackSignature, trackRotatedToken, register, oid,
};
