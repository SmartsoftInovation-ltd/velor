"use strict";
// Seeding for the courier load test: tenants (courierV2 on, baseUrl = the local stub, distinct
// fake keys "perf-key-<n>"), parcels, one big tenant for the list timing, and the orders that the
// bulk batches book. Only ever called after loadTest.js passed assertPerfTarget(), so every write
// lands in the local perf database. Nothing here prints a key, a secret or a token.
const crypto = require("crypto");
const axios = require("axios");

const SLUG_PREFIX = "perf-courier-";
const BIG_SLUG = `${SLUG_PREFIX}big`;
const CHUNK = 1000;
const STUB_CHUNK = 250;
const DUE_WINDOW_MS = 10 * 60000; // parcels fall due over the first 10 minutes
const CANCELLED_SHARE = 0.01;

const rand = (seed) => {
  // Small deterministic generator so two runs seed the same shapes
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

const lazy = () => ({
  mongoose: require("mongoose"),
  Tenant: require("../../src/models/platform/tenant.model"),
  Order: require("../../src/models/order.model"),
  Shipment: require("../../src/models/shipment.model"),
  settings: require("../../src/settings/settings.service"),
  ctx: require("../../src/tenancy/context"),
});

const chunks = (n, size) => Array.from({ length: Math.ceil(n / size) }, (_, i) => [i * size, Math.min(n, (i + 1) * size)]);

// The Sprint 2 fixture order (Confirmed, COD) the bulk booking tests use
const orderDoc = (invoiceId, status = "Confirmed") => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: status,
  invoiceId,
  shippingInfo: {
    fullName: "Perf Customer",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Load test",
  },
});

/**
 * Removes what an earlier run left: every document of the load-test tenants, in every model that
 * has a tenantId, then the tenants and their settings. Other tenants are never touched.
 */
async function cleanup() {
  const { mongoose, Tenant } = lazy();
  const rows = await Tenant.collection.find({ slug: { $regex: `^${SLUG_PREFIX}` } }, { projection: { _id: 1 } }).toArray();
  const ids = rows.map((r) => r._id);
  if (ids.length === 0) return 0;
  for (const name of mongoose.modelNames()) {
    const Model = mongoose.model(name);
    if (name === "Tenant" || !Model.schema.path("tenantId")) continue;
    await Model.collection.deleteMany({ tenantId: { $in: ids } });
  }
  await Tenant.collection.deleteMany({ _id: { $in: ids } });
  return ids.length;
}

/** Creates the tenants and their Steadfast settings. Returns [{ id, slug, webhookKey, apiKey, secretKey, webhookToken }]. */
async function seedTenants({ count, baseUrl }) {
  const { Tenant, settings } = lazy();
  const out = [];
  for (let i = 1; i <= count; i += 1) {
    const tenant = await Tenant.create({ name: `Perf Courier ${i}`, slug: `${SLUG_PREFIX}${i}`, status: "active" });
    const t = { id: tenant._id, slug: tenant.slug, webhookKey: tenant.webhookKey, apiKey: `perf-key-${i}`, secretKey: `perf-secret-${i}`, webhookToken: `perf-webhook-token-${i}` };
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, courierV2: true, baseUrl, apiKey: t.apiKey, secretKey: t.secretKey, webhookToken: t.webhookToken,
    });
    out.push(t);
  }
  return out;
}

// Registers parcels at the stub so its status routes know them; returns invoice -> { cid, code }
async function registerAtStub(stubUrl, tenant, invoices) {
  const known = new Map();
  for (const [from, to] of chunks(invoices.length, STUB_CHUNK)) {
    const data = invoices.slice(from, to).map((invoice) => ({
      invoice, recipient_name: "Perf Customer", recipient_phone: "01712345678", recipient_address: "House 12, Road 5, Dhanmondi, Dhaka-1209", cod_amount: 1060,
    }));
    const res = await axios.post(`${stubUrl}/create_order/bulk-order/extended`, { data }, {
      headers: { "Api-Key": tenant.apiKey, "Secret-Key": tenant.secretKey }, timeout: 60000,
    });
    for (const item of res.data.data) {
      if (item.status !== "success") throw new Error("stub refused a seed parcel");
      known.set(item.invoice, { cid: String(item.consignment_id), code: item.tracking_code });
    }
  }
  return known;
}

/**
 * Parcels spread across the tenants, booked / in_transit (and about 1 % cancelled), each with an
 * order, a consignment known to the stub, and nextPollAt due over the 10 minutes after baseTime.
 * Returns a Map shipmentId -> { dueAt, tenantId, cid } for the poll-lag measure.
 */
async function seedParcels({ tenants, parcels, stubUrl, baseTime }) {
  const { Order, Shipment, ctx } = lazy();
  const random = rand(20261225);
  const parcelMap = new Map();
  const perTenant = Math.floor(parcels / tenants.length);
  const extra = parcels - perTenant * tenants.length;
  for (let ti = 0; ti < tenants.length; ti += 1) {
    const tenant = tenants[ti];
    const n = perTenant + (ti < extra ? 1 : 0);
    const invoices = Array.from({ length: n }, (_, j) => `PP-${ti + 1}-${j + 1}`);
    const known = await registerAtStub(stubUrl, tenant, invoices);
    await ctx.runForTenant(tenant.id, async () => {
      for (const [from, to] of chunks(n, CHUNK)) {
        const orders = await Order.insertMany(invoices.slice(from, to).map((inv) => orderDoc(inv, "Shipped")), { ordered: false });
        const docs = orders.map((order, k) => {
          const invoice = invoices[from + k];
          const r = random();
          const cancelled = r < CANCELLED_SHARE;
          const dueAt = new Date(baseTime + Math.floor(random() * DUE_WINDOW_MS));
          const parcel = known.get(invoice);
          return {
            order: order._id, provider: "steadfast", invoice, attempt: 1,
            status: cancelled ? "cancelled" : r < 0.6 ? "booked" : "in_transit",
            active: !cancelled,
            consignmentId: parcel.cid, trackingCode: parcel.code,
            recipient: { name: "Perf Customer", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
            codAmount: 1060, deliveryType: "home", bookedAt: new Date(baseTime), source: "dashboard",
            sync: { nextPollAt: dueAt },
          };
        });
        const made = await Shipment.insertMany(docs, { ordered: false });
        made.forEach((s, k) => parcelMap.set(String(s._id), { dueAt: docs[k].sync.nextPollAt.getTime(), tenantId: String(tenant.id), cid: docs[k].consignmentId }));
      }
    });
  }
  return parcelMap;
}

/** One store with `count` shipments for the H7 list timing. Not polled (no courierV2 settings). */
async function seedBigTenant({ count }) {
  const { Tenant, Shipment, ctx, mongoose } = lazy();
  const tenant = await Tenant.create({ name: "Perf Courier Big", slug: BIG_SLUG, status: "active" });
  const statuses = ["booked", "in_transit", "delivered", "delivered", "failed", "cancelled", "on_hold", "partially_delivered"];
  const start = Date.now() - 30 * 86400000;
  await ctx.runForTenant(tenant._id, async () => {
    for (const [from, to] of chunks(count, 2000)) {
      const docs = [];
      for (let i = from; i < to; i += 1) {
        const status = statuses[i % statuses.length];
        const at = new Date(start + Math.floor((i / count) * 30 * 86400000));
        docs.push({
          order: new mongoose.Types.ObjectId(), provider: "steadfast", invoice: `PL-${i + 1}`, attempt: 1, status,
          active: status !== "failed" && status !== "cancelled",
          consignmentId: String(9000000 + i), trackingCode: `PL${i + 1}`,
          recipient: { name: `Perf Customer ${i % 997}`, phone: `0171${String(1000000 + (i % 8999999)).slice(-7)}`, address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
          codAmount: 1060, deliveryType: "home", bookedAt: at, source: i % 5 === 0 ? "bulk" : "dashboard",
          createdAt: at, updatedAt: at,
        });
      }
      await Shipment.insertMany(docs, { ordered: false });
    }
  });
  return { id: tenant._id, slug: tenant.slug };
}

/** The Confirmed orders one bulk batch will book. Returns their ids as strings. */
async function seedBatchOrders({ tenant, batch, size }) {
  const { Order, ctx } = lazy();
  return ctx.runForTenant(tenant.id, async () => {
    const ids = [];
    for (const [from, to] of chunks(size, CHUNK)) {
      const made = await Order.insertMany(Array.from({ length: to - from }, (_, k) => orderDoc(`PB-${batch + 1}-${from + k + 1}`)), { ordered: false });
      ids.push(...made.map((o) => String(o._id)));
    }
    return ids;
  });
}

const signWebhook = (raw, token) => crypto.createHmac("sha256", token).update(raw).digest("hex");

module.exports = { SLUG_PREFIX, BIG_SLUG, cleanup, seedTenants, seedParcels, seedBigTenant, seedBatchOrders, signWebhook, orderDoc };
