const cron = require("node-cron");
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const state = require("../../src/service/couriers/courierIntegrationState.service");
const courierEvents = require("../../src/service/couriers/courierEvents");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const { courierQueue, dhakaDaySlot } = require("../../src/queues/courier.queue");
const nightly = require("../../src/jobs/courierNightly.job");
const health = require("../../src/jobs/courierHealth.job");
const { probeProviderSuspension } = require("../../src/jobs/courierProviderProbe.job");

const H = 3600000;
const DAY = 86400000;
const NOW = new Date("2026-06-01T12:00:00.000Z");
const ago = (ms) => new Date(NOW.getTime() - ms);
let seq = 0;

describe("courier nightly and health jobs", () => {
  useIntegrationApp();
  let A;
  let B;
  let C;

  afterAll(async () => {
    await courierQueue.close();
  });

  const connect = (tenant, courierV2) =>
    settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2,
    }, { allowReadOnly: true });
  const inT = (tenant, fn) => runForTenant(tenant._id, fn);

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    C = await tenantFactory.create({ slug: "shop-c" });
    await connect(A, true);
    await connect(B, true);
    await connect(C, false);
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), CourierIntegrationState.init()]);
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.COURIER_NIGHTLY_CRON;
    delete process.env.COURIER_HEALTH_CRON;
  });

  const make = async (tenant, { status = "in_transit", active = true, createdAt = NOW, bookedAt = null } = {}) => {
    seq += 1;
    const { insertedId } = await Shipment.collection.insertOne({
      tenantId: tenant._id,
      order: new mongoose.Types.ObjectId(),
      provider: "steadfast",
      invoice: `SL-NH${seq}`,
      attempt: 1,
      status,
      active,
      consignmentId: `C${seq}`,
      recipient: { name: "R", phone: "01712345678", address: "Dhaka" },
      codAmount: 100,
      deliveryType: "home",
      bookedAt,
      sync: { nextPollAt: ago(H) },
      createdAt,
      updatedAt: createdAt,
    });
    return insertedId;
  };
  const setState = (tenant, $set) =>
    inT(tenant, () => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set }, { upsert: true }));
  const alertsOf = async (tenant) =>
    (await inT(tenant, () => CourierIntegrationState.findOne({ provider: "steadfast" }).lean()))?.alerts?.map((a) => a.code) ?? [];

  describe("nightly", () => {
    let enqueue;
    beforeEach(() => {
      enqueue = {
        tenantSync: jest.fn().mockResolvedValue(true),
        payouts: jest.fn().mockResolvedValue(true),
        tracking: jest.fn().mockResolvedValue(true),
      };
    });
    const run = (opts = {}) => nightly.runCourierNightly({ now: NOW, redis: testRedis(), enqueue, ...opts });

    it("1. queues the three syncs per v2 store and one tracking per in-transit or on-hold parcel", async () => {
      const a1 = await make(A);
      const a2 = await make(A, { status: "on_hold" });
      await make(A, { status: "delivered" });
      await make(A, { status: "booked" });
      const b1 = await make(B);
      await make(C);
      const out = await run();
      expect(out).toMatchObject({ result: "done", tenants: 2, stale: 0 });
      const slot = dhakaDaySlot(NOW);
      const sync = (t) => enqueue.tenantSync.mock.calls.filter((c) => String(c[1].tenantId) === String(t._id)).map((c) => c[0]);
      expect(sync(A)).toEqual(["returns-sync", "parcel-states-sync"]);
      expect(sync(B)).toEqual(["returns-sync", "parcel-states-sync"]);
      expect(sync(C)).toEqual([]);
      expect(enqueue.tenantSync.mock.calls.every((c) => c[1].slot === slot)).toBe(true);
      expect(enqueue.payouts).toHaveBeenCalledTimes(2);
      expect(enqueue.payouts.mock.calls[0][0]).toMatchObject({ slot });
      expect(enqueue.tracking.mock.calls.map((c) => String(c[0]._id)).sort())
        .toEqual([a1, a2, b1].map(String).sort());
    });

    it("1b. with the real queue a second run the same day adds no job, and the lock answers locked", async () => {
      const add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
      const real = { tenantSync: undefined };
      const { enqueueTenantSync, enqueuePayoutsSync, enqueueTracking } = require("../../src/queues/courier.queue");
      Object.assign(real, { tenantSync: enqueueTenantSync, payouts: enqueuePayoutsSync, tracking: enqueueTracking });
      await make(A);
      await run({ enqueue: real });
      const ids = add.mock.calls.map((c) => c[2].jobId);
      expect(ids).toEqual(expect.arrayContaining([
        `returns-sync-${A._id}-${dhakaDaySlot(NOW)}`,
        `parcel-states-sync-${A._id}-${dhakaDaySlot(NOW)}`,
        `payouts-sync-${A._id}-${dhakaDaySlot(NOW)}`,
      ]));
      expect(ids.every((id) => !id.includes(":"))).toBe(true);
      expect(await run({ enqueue: real })).toMatchObject({ result: "locked", tenants: 0 });
      expect(add).toHaveBeenCalledTimes(ids.length);
      expect(await testRedis().ttl(nightly.LOCK_KEY)).toBeLessThanOrEqual(nightly.LOCK_SECONDS);
    });

    it("2. a 45-day-old open parcel is marked stale and stops polling; a delivered one is not", async () => {
      const old = await make(A, { createdAt: ago(46 * DAY) });
      const migrated = await make(A, { createdAt: NOW, bookedAt: ago(46 * DAY) });
      const fresh = await make(A, { createdAt: ago(46 * DAY), bookedAt: ago(DAY) });
      const delivered = await make(A, { status: "delivered", createdAt: ago(46 * DAY) });
      const out = await run();
      expect(out.stale).toBe(2);
      const get = (id) => inT(A, () => Shipment.findById(id).lean());
      for (const id of [old, migrated]) {
        const s = await get(id);
        expect(s.sync.stale).toBe(true);
        expect(s.sync.nextPollAt).toBeNull();
      }
      expect((await get(fresh)).sync.stale).toBeUndefined();
      const d = await get(delivered);
      expect(d.sync.stale).toBeUndefined();
      expect(d.sync.nextPollAt).not.toBeNull();
    });

    it("2b. marking stale in one store leaves a store without the v2 flag untouched", async () => {
      const mine = await make(A, { createdAt: ago(46 * DAY) });
      const theirs = await make(C, { createdAt: ago(46 * DAY) });
      expect((await run()).stale).toBe(1);
      expect((await inT(A, () => Shipment.findById(mine).lean())).sync.stale).toBe(true);
      const other = await inT(C, () => Shipment.findById(theirs).lean());
      expect(other.sync.stale).toBeUndefined();
      expect(other.sync.nextPollAt).not.toBeNull();
    });

    it("3. a store with failed keys gets no enqueue", async () => {
      await setState(A, { authStatus: "failed" });
      await make(A);
      await make(B);
      const out = await run();
      expect(out.tenants).toBe(1);
      expect(enqueue.tenantSync.mock.calls.every((c) => String(c[1].tenantId) === String(B._id))).toBe(true);
      expect(enqueue.tracking).toHaveBeenCalledTimes(1);
    });

    it("3b. one failing store does not stop the next; the log has fixed text only", async () => {
      await make(A);
      await make(B);
      enqueue.tenantSync.mockRejectedValueOnce(new Error("mongodb://secret@host"));
      const out = await run();
      expect(out.tenants).toBe(1);
      // S6-T3: an enqueue throw has its own fixed line
      const text = console.warn.mock.calls.flat().join(" ");
      expect(text).toContain("[Courier:nightly] enqueue failed");
      expect(text).not.toContain("secret");

      // Anything else in the store (here the stale marking) is still a tenant failure
      await testRedis().del(nightly.LOCK_KEY);
      console.warn.mockClear();
      jest.spyOn(Shipment, "updateMany").mockRejectedValueOnce(new Error("mongodb://secret@host"));
      expect((await run()).tenants).toBe(1);
      const second = console.warn.mock.calls.flat().join(" ");
      expect(second).toContain("[Courier:nightly] tenant failed");
      expect(second).not.toContain("secret");
    });

    it("S6-T3 7. the tracking cap takes the least recently fetched first, so every parcel gets its turn", async () => {
      const yesterday = ago(DAY);
      const docs = Array.from({ length: 600 }, (_, i) => {
        seq += 1;
        return {
          _id: new mongoose.Types.ObjectId(),
          tenantId: A._id,
          order: new mongoose.Types.ObjectId(),
          provider: "steadfast",
          invoice: `SL-NH${seq}`,
          attempt: 1,
          status: "in_transit",
          active: true,
          consignmentId: `C${seq}`,
          recipient: { name: "R", phone: "01712345678", address: "Dhaka" },
          codAmount: 100,
          deliveryType: "home",
          bookedAt: ago(DAY),
          // The first 500 by _id were fetched yesterday; the last 100 never
          sync: { nextPollAt: ago(H), ...(i < 500 ? { trackingFetchedAt: yesterday } : {}) },
          createdAt: NOW,
          updatedAt: NOW,
        };
      });
      await Shipment.collection.insertMany(docs);
      const tracked = () => enqueue.tracking.mock.calls.map((c) => String(c[0]._id));

      await run();
      const first = tracked();
      expect(first).toHaveLength(500);
      const never = docs.slice(500).map((d) => String(d._id));
      expect(first).toEqual(expect.arrayContaining(never));
      expect(first.slice(0, 100).sort()).toEqual([...never].sort());

      // The first run's fetches are written; the next night starts with the 100 it left out
      const fetched = new Date(NOW.getTime() + H);
      await Shipment.collection.updateMany(
        { _id: { $in: first.map((id) => new mongoose.Types.ObjectId(id)) } },
        { $set: { "sync.trackingFetchedAt": fetched } },
      );
      const leftOut = docs.map((d) => String(d._id)).filter((id) => !first.includes(id));
      expect(leftOut).toHaveLength(100);
      enqueue.tracking.mockClear();
      await testRedis().del(nightly.LOCK_KEY);
      await run({ now: new Date(NOW.getTime() + DAY) });
      const second = tracked();
      expect(second).toHaveLength(500);
      expect(second.slice(0, 100).sort()).toEqual([...leftOut].sort());
    });

    it("S6-T3 8. an enqueue that throws keeps that store's stale count; the other stores still run", async () => {
      await make(A, { createdAt: ago(46 * DAY) });
      await make(A, { createdAt: ago(47 * DAY) });
      const b1 = await make(B);
      enqueue.tenantSync.mockImplementation(async (name, { tenantId }) => {
        if (String(tenantId) === String(A._id)) throw new Error("redis://secret@host");
        return true;
      });
      const out = await run();
      expect(out.stale).toBe(2);
      expect(out.tenants).toBe(1);
      expect(enqueue.tracking.mock.calls.map((c) => String(c[0]._id))).toEqual([String(b1)]);
      const text = console.warn.mock.calls.flat().join(" ");
      expect(text).toContain("[Courier:nightly] enqueue failed");
      expect(text).not.toContain("secret");
    });
  });

  describe("health", () => {
    const run = (opts = {}) => health.runCourierHealth({ now: NOW, redis: testRedis(), ...opts });
    let publish;
    beforeEach(() => {
      publish = jest.spyOn(courierEvents, "publish").mockResolvedValue(true);
    });
    const statusEvents = (tenant) =>
      publish.mock.calls.filter((c) => String(c[0]) === String(tenant._id) && c[1] === courierEvents.EVENTS.INTEGRATION_STATUS);

    it("4. NO_SUCCESS_2H is raised once with an alerts payload, and recordSuccess clears it", async () => {
      await make(A);
      await setState(A, { authStatus: "ok", lastSuccessAt: ago(3 * H) });
      const first = await run();
      expect(first.raised).toBe(1);
      expect(await alertsOf(A)).toEqual(["NO_SUCCESS_2H"]);
      expect(statusEvents(A)).toHaveLength(1);
      expect(statusEvents(A)[0][2].alerts).toEqual([{ code: "NO_SUCCESS_2H", at: NOW.toISOString() }]);
      await testRedis().del(health.LOCK_KEY);
      publish.mockClear();
      expect((await run()).raised).toBe(0);
      expect(statusEvents(A)).toHaveLength(0);
      await inT(A, () => state.recordSuccess("steadfast", { now: new Date(NOW.getTime() + H) }));
      expect(await alertsOf(A)).toEqual([]);
      expect(statusEvents(A)).toHaveLength(1);
      expect(statusEvents(A)[0][2].alerts).toEqual([]);
    });

    it("4b. no open parcel, or a recent success, raises nothing", async () => {
      await setState(A, { authStatus: "ok", lastSuccessAt: ago(3 * H) });
      await make(B);
      await setState(B, { authStatus: "ok", lastSuccessAt: ago(H) });
      expect((await run()).raised).toBe(0);
    });

    const hook = (tenant, over) =>
      inT(tenant, () => CourierWebhookEvent.collection.insertOne({
        tenantId: tenant._id, provider: "steadfast", receivedAt: ago(H), authOk: true, signatureOk: false,
        dedupeKey: `d-${(seq += 1)}`, result: "unauthorized", processedAt: NOW, ...over,
      }));

    it("5. WEBHOOK_UNSIGNED and WEBHOOK_SILENT are raised, then cleared by a signed webhook", async () => {
      await hook(A, {});
      await hook(A, { authOk: false, result: "unauthorized" });
      await hook(A, {});
      await settings.updateSection(A._id, "steadfast", { webhookToken: "tok-aaaaaaaaaaaaaaaa" });
      settings.clearSettingsCache();
      await setState(A, { lastSignedWebhookAt: ago(25 * H) });
      const shipment = await make(A);
      await inT(A, () => ShipmentEvent.collection.insertOne({
        tenantId: A._id, shipment, order: new mongoose.Types.ObjectId(), type: "status", source: "poll",
        occurredAt: ago(H), dedupeKey: "poll-1",
      }));
      await run();
      expect((await alertsOf(A)).sort()).toEqual(["NO_SUCCESS_2H", "WEBHOOK_SILENT", "WEBHOOK_UNSIGNED"]);

      await inT(A, () => CourierWebhookEvent.deleteMany({}));
      await inT(A, () => state.recordWebhook("steadfast", { signed: true, now: NOW }));
      await testRedis().del(health.LOCK_KEY);
      await run();
      expect((await alertsOf(A)).sort()).toEqual(["NO_SUCCESS_2H"]);
    });

    it("S6-T10 7. two signature failures in 24 h raise nothing; the third raises WEBHOOK_UNSIGNED", async () => {
      await hook(A, {});
      await hook(A, { authOk: false, result: "unauthorized" });
      await run();
      expect(await alertsOf(A)).not.toContain("WEBHOOK_UNSIGNED");
      await hook(A, {});
      await testRedis().del(health.LOCK_KEY);
      await run();
      expect(await alertsOf(A)).toContain("WEBHOOK_UNSIGNED");
    });

    it("6. re-enqueues one unprocessed event that is 3 minutes old", async () => {
      const add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
      await hook(A, { receivedAt: ago(3 * 60000), signatureOk: true, result: null, processedAt: null });
      await hook(A, { receivedAt: ago(30000), signatureOk: true, result: null, processedAt: null });
      await hook(A, { receivedAt: ago(3 * 60000), signatureOk: true, result: "error", processedAt: null });
      const out = await run();
      expect(out.reenqueued).toBe(1);
      expect(add.mock.calls.filter((c) => c[0] === "webhook")).toHaveLength(1);
    });

    it("6b. the lock answers locked and a failing store does not stop the next", async () => {
      expect(await run()).toMatchObject({ result: "done", tenants: 2 });
      expect(await run()).toMatchObject({ result: "locked", tenants: 0 });
      expect(await testRedis().ttl(health.LOCK_KEY)).toBeLessThanOrEqual(health.LOCK_SECONDS);
      await testRedis().del(health.LOCK_KEY);
      jest.spyOn(Shipment, "exists").mockRejectedValueOnce(new Error("mongodb://secret@host"));
      expect((await run()).tenants).toBe(1);
      expect(console.warn.mock.calls.flat().join(" ")).not.toContain("secret");
    });

    it("7. a batch finishing with 3 of 10 failed raises BULK_FAILURE_RATE, a clean one clears it", async () => {
      const finish = (failed) => inT(A, async () => {
        const batch = await CourierBatch.create({
          provider: "steadfast", status: "running", total: 10,
          counts: { booked: 10 - failed, failed, skipped: 0, pending: 0, checking: 0 },
        });
        return bulk.finishIfDone(batch._id);
      });
      await finish(3);
      expect(await alertsOf(A)).toEqual(["BULK_FAILURE_RATE"]);
      await finish(2); // exactly a fifth is not over the limit
      expect(await alertsOf(A)).toEqual([]);
      await finish(3);
      expect(await alertsOf(A)).toEqual(["BULK_FAILURE_RATE"]);
      await finish(0);
      expect(await alertsOf(A)).toEqual([]);
    });

    it("8. clearing the suspension publishes health once per enabled store with providerSuspended null", async () => {
      // The real store on the real Redis: the service reads it through its own createPauseStore
      const real = require("../../src/service/couriers/courierPauseStore").createPauseStore();
      await real.setProviderSuspension("steadfast", { message: "down", at: NOW });
      const clientFactory = () => ({
        ping: async () => ({ ok: true }),
        getBalance: async () => ({ ok: true }),
      });
      await setState(A, { authStatus: "ok" });
      await inT(A, () => state.publishHealth("steadfast"));
      expect(statusEvents(A).pop()[2].providerSuspended).toBe("down");
      publish.mockClear();
      const out = await probeProviderSuspension({ pauseStore: real, clientFactory, redis: testRedis() });
      expect(out.result).toBe("cleared");
      expect(await real.getProviderSuspension("steadfast")).toBeFalsy();
      const sent = publish.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.INTEGRATION_STATUS);
      expect(sent.map((c) => String(c[0])).sort()).toEqual([A, B, C].map((t) => String(t._id)).sort());
      expect(sent.every((c) => c[2].providerSuspended === null)).toBe(true);
    });

    it("8b. the event payload keeps alerts (max 4, code and at only) and drops other fields", async () => {
      const redis = { publish: jest.fn().mockResolvedValue(1) };
      publish.mockRestore();
      await courierEvents.publish(A._id, courierEvents.EVENTS.INTEGRATION_STATUS, {
        provider: "steadfast", authStatus: "ok", apiKey: "k",
        alerts: [1, 2, 3, 4, 5].map((n) => ({ code: `C${n}`, at: "t", extra: "x" })),
      }, { redis });
      const sent = JSON.parse(redis.publish.mock.calls[0][1]).payload;
      expect(sent.apiKey).toBeUndefined();
      expect(sent.alerts).toEqual([1, 2, 3, 4].map((n) => ({ code: `C${n}`, at: "t" })));
    });

    it("9. toHealth with no alerts gives an empty list; the event allowlist rebuilds alerts", () => {
      expect(state.toHealth({ authStatus: "ok" }).alerts).toEqual([]);
      expect(state.toHealth({ alerts: [{ code: "WEBHOOK_SILENT", at: NOW }] }).alerts)
        .toEqual([{ code: "WEBHOOK_SILENT", at: NOW.toISOString() }]);
      const payload = courierEvents.integrationStatusPayload("steadfast", {
        alerts: [1, 2, 3, 4, 5].map((n) => ({ code: `C${n}`, at: "t", extra: "x" })),
      });
      expect(payload.alerts).toHaveLength(4);
      expect(Object.keys(payload.alerts[0]).sort()).toEqual(["at", "code"]);
    });

    it("9b. setAlert is once-only and refuses an unknown code", async () => {
      expect(await inT(A, () => state.setAlert("steadfast", "WEBHOOK_SILENT", { now: NOW }))).toBe(true);
      expect(await inT(A, () => state.setAlert("steadfast", "WEBHOOK_SILENT", { now: NOW }))).toBe(false);
      expect(await inT(A, () => state.setAlert("steadfast", "NOPE", { now: NOW }))).toBe(false);
      expect(await inT(A, () => state.clearAlert("steadfast", "WEBHOOK_SILENT"))).toBe(true);
      expect(await inT(A, () => state.clearAlert("steadfast", "WEBHOOK_SILENT"))).toBe(false);
    });
  });

  it("10. the schedulers register nothing when off, and one job otherwise", () => {
    const schedule = jest.spyOn(cron, "schedule").mockImplementation(() => ({}));
    process.env.COURIER_NIGHTLY_CRON = "off";
    process.env.COURIER_HEALTH_CRON = "off";
    nightly.scheduleCourierNightly();
    health.scheduleCourierHealth();
    expect(schedule).not.toHaveBeenCalled();
    delete process.env.COURIER_NIGHTLY_CRON;
    delete process.env.COURIER_HEALTH_CRON;
    nightly.scheduleCourierNightly();
    health.scheduleCourierHealth();
    expect(schedule.mock.calls.map((c) => c[0])).toEqual(["30 2 * * *", "*/15 * * * *"]);
  });
});
