"use strict";

// Rollout tooling for the Steadfast courier (Sprint 6 Task 20): the read-only reconciliation check
// an operator runs per store, the one-line courierV2 switch, and the rollback rehearsal that
// proves "flag off + worker stopped + migrations reversed" on a local copy. Nothing here prints a
// key or a token; details are fixed words and counts.
const mongoose = require("mongoose");
const axios = require("axios");
// Registered here so the rehearsal (and a bare script) can reach them through mongoose.model()
require("../../models/platform/tenant.model");
require("../../models/product.model");
require("../../models/role.model");
require("../../models/permisson.model");
const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const settings = require("../../settings/settings.service");
const audit = require("../audit.service");
const migration022 = require("../../migrations/022-backfill-steadfast-shipments");
const migration023 = require("../../migrations/023-courier-permission-grants");
const { runForTenant } = require("../../tenancy/context");

const REHEARSAL_SLUG = "rehearsal-store";
const BATCH = 500;
const LEGACY_ORDER_FILTER = { "courier.name": /^steadfast$/i, "courier.trackingId": { $type: "string", $ne: "" } };
// "Booked or later": a consignment must exist. booking, unknown_booking and failed never got one.
const WITH_CONSIGNMENT = ["booked", "in_transit", "on_hold", "awaiting_approval", "delivered", "partially_delivered", "cancelled", "exception"];
const DEAD = ["cancelled", "failed"];

const countGroups = async (match, groupKey) => {
  const rows = await Shipment.aggregate([
    { $match: match },
    { $group: { _id: groupKey, n: { $sum: 1 } } },
    { $match: { n: { $gte: 2 } } },
    { $count: "groups" },
  ]);
  return rows[0]?.groups ?? 0;
};

// How many legacy Steadfast orders 022 should have a legacy Shipment for. An order with a v2
// Shipment (booked after the switch) is not a legacy import; an order 022 skips by its own rules
// (no invoice, no recipient, an invoice another order holds) is not expected either.
const expectedLegacyShipments = async () => {
  let expected = 0;
  let matched = 0;
  let batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const ships = await Shipment.find({ order: { $in: batch.map((o) => o._id) } }).select("order source").lean();
    const byOrder = new Map();
    for (const s of ships) byOrder.set(String(s.order), [...(byOrder.get(String(s.order)) ?? []), s.source]);
    for (const order of batch) {
      const sources = byOrder.get(String(order._id));
      if (sources) {
        if (sources.includes("legacy")) {
          expected += 1;
          matched += 1;
        }
      } else if (!migration022.importSkipReason(order)) {
        const invoiceTaken = await Shipment.exists({ provider: "steadfast", invoice: String(order.invoiceId).trim() });
        if (!invoiceTaken) expected += 1;
      }
    }
    batch = [];
  };
  const cursor = Order.find(LEGACY_ORDER_FILTER)
    .select("invoiceId shippingInfo.fullName shippingInfo.phone shippingInfo.address")
    .sort({ _id: 1 })
    .lean()
    .cursor();
  for await (const order of cursor) {
    batch.push(order);
    if (batch.length >= BATCH) await flush();
  }
  await flush();
  return { expected, matched };
};

/**
 * Read-only health check of one store. Call it inside runForTenant. `ok` needs every "must be 0"
 * count at 0 and the legacy import to match the legacy orders.
 */
const reconcileCheck = async () => {
  const legacyOrders = await Order.countDocuments(LEGACY_ORDER_FILTER);
  // legacyShipments counts only the legacy parcels whose order still exists and is still a legacy
  // Steadfast order. The rest (order deleted, or no longer Steadfast) are reported apart and never
  // fail the check: they cannot be fixed by a backfill.
  const { expected, matched: legacyShipments } = await expectedLegacyShipments();
  const backfillMatches = legacyShipments === expected;
  // Steadfast only: 028's Pathao imports are source "legacy" too
  const orphanLegacyShipments = (await Shipment.countDocuments({ provider: "steadfast", source: "legacy" })) - legacyShipments;
  // A legacy parcel imported without Steadfast's raw answer has no consignment by design
  const bookedWithoutConsignment = await Shipment.countDocuments({
    status: { $in: WITH_CONSIGNMENT },
    consignmentId: null,
    source: { $ne: "legacy" },
  });
  const ordersWithTwoActive = await countGroups({ active: true }, "$order");
  // A cancelled or failed first attempt followed by a booked second one is a legitimate rebook
  const ordersWithTwoLiveParcels = await countGroups({ consignmentId: { $type: "string" }, status: { $nin: DEAD } }, "$order");
  const duplicateConsignments = await countGroups({ consignmentId: { $type: "string" } }, { provider: "$provider", consignmentId: "$consignmentId" });
  const ok = backfillMatches && bookedWithoutConsignment === 0 && ordersWithTwoActive === 0 && ordersWithTwoLiveParcels === 0 && duplicateConsignments === 0;
  return { legacyOrders, legacyShipments, orphanLegacyShipments, backfillMatches, bookedWithoutConsignment, ordersWithTwoActive, ordersWithTwoLiveParcels, duplicateConsignments, ok };
};

/** The per-store rollout switch. Read-only for sellers, so it goes through the code path. */
const setCourierV2 = async (tenantId, on, { actor = "script:courier-rollout" } = {}) => {
  const flag = Boolean(on);
  const before = Boolean((await settings.getSettings(tenantId)).steadfast?.courierV2);
  await settings.updateSection(tenantId, "steadfast", { courierV2: flag }, { allowReadOnly: true, updatedBy: null });
  await runForTenant(tenantId, () =>
    audit.logAudit({
      user: { _id: null, name: actor },
      action: "UPDATE",
      entityType: "courier-settings",
      entityId: tenantId,
      entityLabel: "steadfast.courierV2",
      before: { courierV2: before },
      after: { courierV2: flag },
    }),
  );
  return { tenantId: String(tenantId), courierV2: flag };
};

// ---- rehearsal ----

const LEGACY_STATUSES = [
  ...Array(8).fill("in_review"), ...Array(4).fill("pending"), ...Array(4).fill("delivered"),
  "cancelled", "cancelled", "partial_delivered", "partial_delivered",
];
const MIGRATION_NAMES = ["021-courier-indexes", "022-backfill-steadfast-shipments", "023-courier-permission-grants", "025-repair-legacy-shipments"];

const coll = (name) => mongoose.model(name).collection;
const json = (value) => JSON.stringify(value);
const stubRoot = (stubUrl) => new URL(stubUrl).origin;

// Every document of one store, in every model that carries tenantId, then its migration records
// and the tenant. Only this tenant id: nothing else is touched.
const dropTenant = async (tenantId) => {
  for (const name of mongoose.modelNames()) {
    const Model = mongoose.model(name);
    if (name === "Tenant" || !Model.schema.path("tenantId")) continue;
    await Model.collection.deleteMany({ tenantId });
  }
  await mongoose.connection.collection("migrations").deleteMany({ tenantId });
  await coll("Tenant").deleteOne({ _id: tenantId });
};

async function seedStore(ctx) {
  const Tenant = mongoose.model("Tenant");
  const leftover = await coll("Tenant").findOne({ slug: REHEARSAL_SLUG });
  if (leftover) await dropTenant(leftover._id);
  const tenant = await Tenant.create({ name: "Rehearsal Store", slug: REHEARSAL_SLUG, status: "active" });
  ctx.tenant = tenant;
  ctx.tenantId = tenant._id;
  const tenantId = tenant._id;

  await settings.updateSection(tenantId, "steadfast", {
    enabled: true, courierV2: false, baseUrl: ctx.stubUrl, apiKey: "rehearsal-key", secretKey: "rehearsal-secret", webhookToken: "rehearsal-webhook-token",
  }, { allowReadOnly: true });

  const products = [];
  for (let i = 1; i <= 2; i += 1) {
    const doc = { _id: new mongoose.Types.ObjectId(), tenantId, name: `Rehearsal Tee ${i}`, stock: 100 };
    await coll("Product").insertOne(doc);
    products.push(doc);
  }

  const headers = { "Api-Key": "rehearsal-key", "Secret-Key": "rehearsal-secret" };
  const now = new Date();
  ctx.legacyIds = [];
  ctx.pathaoIds = [];
  ctx.toAdvance = [];
  for (let i = 0; i < LEGACY_STATUSES.length; i += 1) {
    const status = LEGACY_STATUSES[i];
    const invoice = `REH-${ctx.run}-${i + 1}`;
    const { data } = await axios.post(`${ctx.stubUrl}/create_order`, {
      invoice, recipient_name: "Rahim Uddin", recipient_phone: "01712345678", recipient_address: "House 12, Dhanmondi, Dhaka", cod_amount: 1060,
    }, { headers, timeout: 15000 });
    const parcel = data.consignment;
    if (status !== "in_review") await axios.post(`${ctx.stubRoot}/__advance/${parcel.consignment_id}/${status}`, {}, { timeout: 15000 });
    else if (ctx.toAdvance.length < 4) ctx.toAdvance.push(String(parcel.consignment_id));
    const _id = new mongoose.Types.ObjectId();
    await coll("Order").insertOne({
      _id, tenantId, invoiceId: invoice, orderStatus: status === "delivered" ? "Delivered" : "Shipped",
      paymentMethod: "cod", paymentStatus: "Pending", totalAmount: 1000, finalAmount: 1060,
      items: [{ productId: products[i % 2]._id, name: products[i % 2].name, quantity: 2, size: "L" }],
      shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhanmondi, Dhaka" },
      createdAt: new Date(now.getTime() - 5 * 86400000), updatedAt: new Date(now.getTime() - 4 * 86400000),
      courier: {
        name: "Steadfast", trackingId: parcel.tracking_code, status, shipmentId: null,
        rawResponse: { consignment: { consignment_id: parcel.consignment_id, status, cod_amount: 1060, tracking_link: parcel.tracking_link, created_at: new Date(now.getTime() - 5 * 86400000).toISOString() } },
      },
    });
    ctx.legacyIds.push(_id);
  }
  for (let i = 1; i <= 2; i += 1) {
    const _id = new mongoose.Types.ObjectId();
    await coll("Order").insertOne({
      _id, tenantId, invoiceId: `REH-P${i}`, orderStatus: "Courier", paymentMethod: "cod", paymentStatus: "Pending",
      totalAmount: 500, finalAmount: 560, items: [],
      shippingInfo: { fullName: "Karim", phone: "01812345678", address: "Road 5, Gulshan, Dhaka" },
      createdAt: new Date(now.getTime() - 3 * 86400000), updatedAt: new Date(now.getTime() - 3 * 86400000),
      courier: { name: "Pathao", trackingId: `PTH-${i}`, status: "pending", shipmentId: null },
    });
    ctx.pathaoIds.push(_id);
  }

  // Roles with the grants 023 acts on. Permissions are global rows; they are never deleted here.
  const Permission = mongoose.model("Permission");
  const perms = [];
  for (const slug of ["courier-delivery", "courier-return"]) {
    perms.push(await Permission.findOneAndUpdate({ slug }, { $setOnInsert: { permissionName: slug, slug, isActive: true } }, { upsert: true, new: true }));
  }
  const Role = mongoose.model("Role");
  await runForTenant(tenantId, async () => {
    await Role.create({ name: "rehearsal editor", permissions: perms.map((p) => ({ permission: p._id, actions: ["view", "edit"] })) });
    await Role.create({ name: "rehearsal viewer", permissions: perms.map((p) => ({ permission: p._id, actions: ["view"] })) });
  });
  return { ok: true, detail: `legacyOrders=${ctx.legacyIds.length} otherOrders=${ctx.pathaoIds.length} products=2 roles=2` };
}

const roleActions = async (tenantId) =>
  json((await coll("Role").find({ tenantId }).sort({ name: 1 }).toArray()).map((r) => [r.name, r.permissions.map((p) => [String(p.permission), p.actions])]));

async function snapshotStore(ctx) {
  const ids = [...ctx.legacyIds, ...ctx.pathaoIds];
  const orders = await coll("Order").find({ _id: { $in: ids } }).toArray();
  ctx.snap = {
    orderStatus: Object.fromEntries(orders.map((o) => [String(o._id), o.orderStatus])),
    pathao: json(orders.filter((o) => o.courier?.name === "Pathao").sort((a, b) => String(a._id).localeCompare(String(b._id)))),
    stock: json((await coll("Product").find({ tenantId: ctx.tenantId }).sort({ name: 1 }).toArray()).map((p) => [p.name, p.stock])),
    roles: await roleActions(ctx.tenantId),
  };
  return { ok: ids.length === 22, detail: `orders=${orders.length}` };
}

async function migrateStore(ctx) {
  const { runMigrations } = require("../../migrations/runner");
  const applied = {};
  for (const name of MIGRATION_NAMES) {
    const [row] = await runMigrations({ tenantSlug: REHEARSAL_SLUG, only: name });
    applied[name] = row;
  }
  ctx.result023 = applied["023-courier-permission-grants"].result;
  const created = applied["022-backfill-steadfast-shipments"].result?.created;
  const allApplied = MIGRATION_NAMES.every((n) => applied[n].status === "applied");
  return { ok: allApplied && created === ctx.legacyIds.length, detail: `applied=${MIGRATION_NAMES.length} created=${created} grantedRoles=${ctx.result023.roles.length}` };
}

async function checkStore(ctx) {
  const check = await runForTenant(ctx.tenantId, () => reconcileCheck());
  return { ok: check.ok === true && check.legacyShipments === ctx.legacyIds.length, detail: `legacyOrders=${check.legacyOrders} legacyShipments=${check.legacyShipments}` };
}

async function flagOnAndPoll(ctx) {
  const poller = require("../../jobs/courierPollScheduler.job");
  const { processSyncJob } = require("../../workers/courier.worker");
  await setCourierV2(ctx.tenantId, true, { actor: "script:courier-rehearsal" });
  // Parcels still in review at Steadfast move on; the poll must carry that over
  for (const cid of ctx.toAdvance) await axios.post(`${ctx.stubRoot}/__advance/${cid}/pending`, {}, { timeout: 15000 });

  await ctx.redis.del(poller.LOCK_KEY);
  const queued = [];
  const run = await poller.runPollScheduler({
    now: new Date(Math.max(ctx.now.getTime(), Date.now())),
    redis: ctx.redis,
    enqueue: async (shipment) => {
      queued.push(String(shipment._id));
      return true;
    },
  });
  // The worker's own processor drains what the scheduler queued
  let failed = 0;
  for (const shipmentId of queued) {
    const out = await runForTenant(ctx.tenantId, () => processSyncJob({ data: { shipmentId, reason: "poll" } }));
    if (out.result === "failed") failed += 1;
  }
  const moved = await coll("Shipment").countDocuments({ tenantId: ctx.tenantId, consignmentId: { $in: ctx.toAdvance }, status: "in_transit" });
  const ok = run.result === "done" && run.tenants === 1 && queued.length === ctx.legacyIds.length && failed === 0 && moved === ctx.toAdvance.length;
  return { ok, detail: `queued=${queued.length} failed=${failed} advanced=${moved}/${ctx.toAdvance.length}` };
}

async function legacyDataKept(ctx) {
  const kept = await coll("Order").countDocuments({
    _id: { $in: ctx.legacyIds }, "courier.name": "Steadfast", "courier.trackingId": { $type: "string", $ne: "" },
  });
  return { ok: kept === ctx.legacyIds.length, detail: `kept=${kept}/${ctx.legacyIds.length}` };
}

async function flagOff(ctx) {
  const { pollEligibleTenants } = require("../../jobs/courierPollScheduler.job");
  await setCourierV2(ctx.tenantId, false, { actor: "script:courier-rehearsal" });
  settings.invalidateSettingsCache(ctx.tenantId);
  const off = (await settings.getSettings(ctx.tenantId)).steadfast?.courierV2 === false;
  const polled = (await pollEligibleTenants()).map(String).includes(String(ctx.tenantId));
  return { ok: off && !polled, detail: `flagOff=${off} polled=${polled}` };
}

async function pollOff() {
  const cron = require("node-cron");
  const { schedulePollScheduler } = require("../../jobs/courierPollScheduler.job");
  const originalSchedule = cron.schedule;
  const previous = process.env.COURIER_POLL_CRON;
  let registered = 0;
  cron.schedule = () => {
    registered += 1;
    return { stop() {} };
  };
  process.env.COURIER_POLL_CRON = "off";
  try {
    schedulePollScheduler();
  } finally {
    cron.schedule = originalSchedule;
    if (previous === undefined) delete process.env.COURIER_POLL_CRON;
    else process.env.COURIER_POLL_CRON = previous;
  }
  return { ok: registered === 0, detail: `registered=${registered}` };
}

async function reverse(ctx) {
  const tenant = ctx.tenant;
  const roles = await migration023.down({ tenant, result: ctx.result023 });
  const shipments = await migration022.down({ tenant });
  const left = await coll("Shipment").countDocuments({ tenantId: ctx.tenantId, source: "legacy" });
  const linked = await coll("Order").countDocuments({ _id: { $in: ctx.legacyIds }, "courier.shipmentId": { $exists: true, $ne: null } });
  const orders = await coll("Order").find({ _id: { $in: [...ctx.legacyIds, ...ctx.pathaoIds] } }).toArray();
  const statusSame = orders.every((o) => ctx.snap.orderStatus[String(o._id)] === o.orderStatus);
  const pathaoSame = json(orders.filter((o) => o.courier?.name === "Pathao").sort((a, b) => String(a._id).localeCompare(String(b._id)))) === ctx.snap.pathao;
  const stockSame = json((await coll("Product").find({ tenantId: ctx.tenantId }).sort({ name: 1 }).toArray()).map((p) => [p.name, p.stock])) === ctx.snap.stock;
  const rolesSame = (await roleActions(ctx.tenantId)) === ctx.snap.roles;
  const ok = left === 0 && linked === 0 && statusSame && pathaoSame && stockSame && rolesSame;
  return {
    ok,
    detail: `deletedShipments=${shipments.deletedShipments} unlinkedOrders=${shipments.unlinkedOrders} roles=${roles.roles} legacyLeft=${left} linked=${linked} status=${statusSame} pathao=${pathaoSame} stock=${stockSame} grants=${rolesSame}`,
  };
}

async function cleanup(ctx) {
  await dropTenant(ctx.tenantId);
  await ctx.redis.del(require("../../jobs/courierPollScheduler.job").LOCK_KEY);
  const left = await coll("Tenant").countDocuments({ slug: REHEARSAL_SLUG });
  return { ok: left === 0, detail: `tenantsLeft=${left}` };
}

const STEPS = [
  ["seed", seedStore], ["snapshot", snapshotStore], ["migrate", migrateStore], ["check", checkStore],
  ["flag-on", flagOnAndPoll], ["legacy-data", legacyDataKept], ["flag-off", flagOff], ["poll-off", pollOff], ["reverse", reverse],
];

/**
 * The rollback rehearsal. Runs on the connected database only when its name holds "rehearsal" or
 * "test". Every step is a check that never throws; the first failing step stops the run, and the
 * rehearsal store is dropped either way. Returns { steps: [{ name, ok, detail }], ok, failedAt? }.
 */
const rehearse = async ({ now = new Date(), stubUrl, redis, onStep = () => {} } = {}) => {
  const ctx = { now, stubUrl, run: Date.now().toString(36), stubRoot: stubUrl ? stubRoot(stubUrl) : null, redis: redis || require("../../config/redis.config").cache, started: false };
  const steps = [];
  const record = (name, outcome) => {
    const step = { name, ok: outcome.ok === true, detail: String(outcome.detail ?? "") };
    steps.push(step);
    onStep(step);
    return step;
  };
  const attempt = async (name, fn) => {
    try {
      return record(name, await fn(ctx));
    } catch {
      // Fixed text only: an error could echo a connection string
      return record(name, { ok: false, detail: "step failed" });
    }
  };

  let failedAt;
  if (!/rehearsal|test/i.test(String(mongoose.connection.name ?? "")) || !stubUrl) {
    record("seed", { ok: false, detail: "refused: the database name needs \"rehearsal\" or \"test\", and a stub URL is required" });
    return { steps, ok: false, failedAt: "seed" };
  }
  for (const [name, fn] of STEPS) {
    if (!(await attempt(name, fn)).ok) {
      failedAt = name;
      break;
    }
  }
  // Drop the store whatever happened (once it was created)
  if (ctx.tenantId) await attempt("cleanup", cleanup);
  if (failedAt) return { steps, ok: false, failedAt };
  const bad = steps.find((s) => !s.ok);
  return bad ? { steps, ok: false, failedAt: bad.name } : { steps, ok: true };
};

module.exports = { REHEARSAL_SLUG, reconcileCheck, setCourierV2, rehearse };
