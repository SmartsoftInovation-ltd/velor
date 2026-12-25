const cron = require("node-cron");
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { courierQueue } = require("../../src/queues/courier.queue");
const {
  LOCK_KEY, runPollScheduler, pollEligibleTenants, schedulePollScheduler, callsAllowed,
} = require("../../src/jobs/courierPollScheduler.job");

const MIN = 60000;
const NOW = new Date("2026-06-01T12:00:00.000Z");
const ago = (ms) => new Date(NOW.getTime() - ms);
let seq = 0;

describe("courier poll scheduler", () => {
  useIntegrationApp();
  let A;
  let B;
  let C;
  let enqueue;

  afterAll(async () => {
    await courierQueue.close();
  });

  const connect = (tenant, courierV2) =>
    settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2,
    }, { allowReadOnly: true });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    C = await tenantFactory.create({ slug: "shop-c" });
    await connect(A, true);
    await connect(B, true);
    await connect(C, false);
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), CourierIntegrationState.init()]);
    enqueue = jest.fn().mockResolvedValue(true);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    delete process.env.COURIER_POLL_CRON;
    delete process.env.COURIER_POLL_BATCH;
  });

  // Raw insert, so the dates are exact
  const make = async (tenant, { status = "in_transit", active = true, nextPollAt = ago(MIN) } = {}) => {
    seq += 1;
    const { insertedId } = await Shipment.collection.insertOne({
      tenantId: tenant._id,
      order: new mongoose.Types.ObjectId(),
      provider: "steadfast",
      invoice: `SL-POLL${seq}`,
      attempt: 1,
      status,
      active,
      consignmentId: `C${seq}`,
      recipient: { name: "R", phone: "01712345678", address: "Dhaka" },
      codAmount: 100,
      deliveryType: "home",
      sync: { nextPollAt },
      createdAt: NOW,
      updatedAt: NOW,
    });
    return String(insertedId);
  };
  const queuedIds = () => enqueue.mock.calls.map((c) => String(c[0]._id)).sort();
  const run = (opts = {}) => runPollScheduler({ now: NOW, redis: testRedis(), enqueue, ...opts });
  const setState = (tenant, $set) =>
    runForTenant(tenant._id, () => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set }, { upsert: true }));

  it("6. only the due shipments of the stores with courierV2 on are queued, a cancelled one included", async () => {
    const a1 = await make(A);
    const a2 = await make(A, { status: "cancelled", active: false });
    const b1 = await make(B, { status: "booked" });
    await make(A, { nextPollAt: new Date(NOW.getTime() + 5 * MIN) });
    await make(C);
    await make(A, { nextPollAt: null });
    const out = await run();
    expect(out).toMatchObject({ result: "done", queued: 3, tenants: 2 });
    expect(queuedIds()).toEqual([a1, a2, b1].sort());
    expect(enqueue.mock.calls[0][1]).toMatchObject({ delayMs: 0 });
    expect(enqueue.mock.calls[0][1].now()).toEqual(NOW);
    expect((await pollEligibleTenants()).map(String).sort()).toEqual([String(A._id), String(B._id)].sort());
  });

  it("8. a second run inside the lock window is locked with no enqueue; Redis down is locked too", async () => {
    await make(A);
    expect((await run()).result).toBe("done");
    enqueue.mockClear();
    expect(await run()).toMatchObject({ result: "locked", queued: 0 });
    expect(enqueue).not.toHaveBeenCalled();
    expect(await testRedis().ttl(LOCK_KEY)).toBeLessThanOrEqual(240);

    await testRedis().del(LOCK_KEY);
    const down = { set: jest.fn().mockRejectedValue(new Error("down")) };
    expect(await run({ redis: down })).toMatchObject({ result: "locked", queued: 0 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("9. limit 2 with 5 due queues the 2 earliest", async () => {
    const ids = [];
    for (const m of [50, 10, 40, 30, 20]) ids.push([m, await make(A, { nextPollAt: ago(m * MIN) })]);
    const out = await run({ limit: 2 });
    expect(out.queued).toBe(2);
    const sorted = ids.sort((x, y) => y[0] - x[0]);
    expect(enqueue.mock.calls.map((c) => String(c[0]._id))).toEqual([sorted[0][1], sorted[1][1]]);
  });

  it("9. the batch size comes from COURIER_POLL_BATCH, and the cancelled ones fill what is left", async () => {
    process.env.COURIER_POLL_BATCH = "2";
    await make(A, { nextPollAt: ago(5 * MIN) });
    const c1 = await make(A, { status: "cancelled", active: false, nextPollAt: ago(9 * MIN) });
    await make(A, { status: "cancelled", active: false, nextPollAt: ago(8 * MIN) });
    expect((await run()).queued).toBe(2);
    expect(queuedIds()).toContain(c1);
  });

  it("S6-T3 6. limit 200 with 300 active and 80 cancelled due: 50 cancelled and 150 active, oldest first in each", async () => {
    const rows = (n, { status, active, base }) => Array.from({ length: n }, (_, i) => {
      seq += 1;
      return {
        _id: new mongoose.Types.ObjectId(),
        tenantId: A._id,
        order: new mongoose.Types.ObjectId(),
        provider: "steadfast",
        invoice: `SL-POLL${seq}`,
        attempt: 1,
        status,
        active,
        consignmentId: `C${seq}`,
        recipient: { name: "R", phone: "01712345678", address: "Dhaka" },
        codAmount: 100,
        deliveryType: "home",
        // i = 0 is the oldest due
        sync: { nextPollAt: ago(base + (n - i) * MIN) },
        createdAt: NOW,
        updatedAt: NOW,
      };
    });
    const active = rows(300, { status: "in_transit", active: true, base: 0 });
    const cancelled = rows(80, { status: "cancelled", active: false, base: 0 });
    await Shipment.collection.insertMany([...active, ...cancelled]);
    const out = await run({ limit: 200 });
    expect(out.queued).toBe(200);
    const order = enqueue.mock.calls.map((c) => String(c[0]._id));
    expect(order.slice(0, 50)).toEqual(cancelled.slice(0, 50).map((r) => String(r._id)));
    expect(order.slice(50)).toEqual(active.slice(0, 150).map((r) => String(r._id)));
  });

  it("S6-T3 fix: a batch the cancelled share fills (limit 1) queues no active parcel, never an unbounded lookup", async () => {
    const c1 = await make(A, { status: "cancelled", active: false, nextPollAt: ago(9 * MIN) });
    await make(A, { nextPollAt: ago(5 * MIN) });
    await make(A, { nextPollAt: ago(4 * MIN) });
    const out = await run({ limit: 1 });
    expect(out.queued).toBe(1);
    expect(queuedIds()).toEqual([c1]);
  });

  it("10. a paused store and a restricted store are skipped, and so is one with failed keys", async () => {
    await make(A);
    await make(B);
    await setState(A, { pausedUntil: new Date(NOW.getTime() + 30 * MIN), pauseReason: "rate_limited" });
    await setState(B, { authStatus: "restricted" });
    const out = await run();
    expect(out).toMatchObject({ result: "done", queued: 0 });
    expect(enqueue).not.toHaveBeenCalled();
    await setState(B, { authStatus: "failed" });
    await testRedis().del(LOCK_KEY);
    expect((await run()).queued).toBe(0);
    // A pause that has passed no longer blocks
    await setState(A, { pausedUntil: ago(MIN) });
    await testRedis().del(LOCK_KEY);
    expect((await run()).queued).toBe(1);
  });

  it("F11: with the real enqueueSync, a second run right after queues nothing for the same shipments", async () => {
    const real = jest.requireActual("../../src/queues/courier.queue").enqueueSync;
    const ids = [await make(A), await make(B)];
    const first = await run({ enqueue: real });
    expect(first.queued).toBe(2);
    await testRedis().del(LOCK_KEY);
    const second = await run({ enqueue: real });
    expect(second).toMatchObject({ result: "done", queued: 0 });
    const docs = await Shipment.collection.find({ _id: { $in: ids.map((i) => new mongoose.Types.ObjectId(i)) } }).toArray();
    docs.forEach((d) => expect(d.sync.nextPollAt.getTime()).toBe(NOW.getTime() + 15 * MIN));
    await courierQueue.obliterate({ force: true });
  });

  it("callsAllowed: the shared rule", () => {
    expect(callsAllowed({ authStatus: "ok" }, NOW)).toBe(true);
    expect(callsAllowed({ authStatus: "unknown" }, NOW)).toBe(true);
    expect(callsAllowed({ authStatus: "failed" }, NOW)).toBe(false);
    expect(callsAllowed({ authStatus: "restricted" }, NOW)).toBe(false);
    expect(callsAllowed({ pausedUntil: new Date(NOW.getTime() + 1) }, NOW)).toBe(false);
    expect(callsAllowed({ pausedUntil: ago(1) }, NOW)).toBe(true);
  });

  it("11. a store whose read throws does not stop the others, and logs one fixed line", async () => {
    const a1 = await make(A);
    const b1 = await make(B);
    const real = Shipment.find.bind(Shipment);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const spy = jest.spyOn(Shipment, "find").mockImplementation((...args) => {
      const { getTenantId } = require("../../src/tenancy/context");
      if (String(getTenantId()) === String(A._id)) throw new Error("mongo down mongodb://u:secret@h");
      return real(...args);
    });
    const out = await run();
    spy.mockRestore();
    expect(out.queued).toBe(1);
    expect(queuedIds()).toEqual([b1]);
    expect(queuedIds()).not.toContain(a1);
    expect(warn.mock.calls.filter((c) => c[0] === "[Courier:poll] tenant failed")).toHaveLength(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
  });

  it("an enqueue that reports false is not counted", async () => {
    await make(A);
    enqueue.mockResolvedValue(false);
    expect((await run()).queued).toBe(0);
  });

  it("12. COURIER_POLL_CRON=off registers nothing; otherwise one Asia/Dhaka schedule", () => {
    const schedule = jest.spyOn(cron, "schedule").mockImplementation(() => ({}));
    process.env.COURIER_POLL_CRON = "off";
    schedulePollScheduler();
    expect(schedule).not.toHaveBeenCalled();
    delete process.env.COURIER_POLL_CRON;
    schedulePollScheduler();
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls[0][0]).toBe("*/5 * * * *");
    expect(schedule.mock.calls[0][2]).toEqual({ timezone: "Asia/Dhaka" });
  });

  it("the cancelled lookup has an index that serves it (tenant-scoped, partial on cancelled)", async () => {
    const indexes = await Shipment.collection.indexes();
    const idx = indexes.find((i) => i.partialFilterExpression?.status === "cancelled" && i.key["sync.nextPollAt"]);
    expect(idx).toBeTruthy();
    expect(Object.keys(idx.key)[0]).toBe("tenantId");
  });
});
