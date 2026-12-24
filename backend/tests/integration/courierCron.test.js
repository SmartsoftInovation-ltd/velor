const cron = require("node-cron");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const Shipment = require("../../src/models/shipment.model");
const { courierQueue, reconcileJobId } = require("../../src/queues/courier.queue");
const { acquireCronLock } = require("../../src/jobs/cronLock");
const { LOCK_KEY: PROBE_LOCK_KEY, probeProviderSuspension } = require("../../src/jobs/courierProviderProbe.job");
const { LOCK_KEY, sweepReconcile, scheduleReconcileSweep } = require("../../src/jobs/courierReconcileSweep.job");

describe("courier cron: shared lock and reconcile sweeper", () => {
  const env = useWorkerEnv(); // eslint-disable-line no-unused-vars
  const redis = () => testRedis();
  const NOW = new Date("2026-01-10T10:00:00.000Z");
  const ago = (ms) => new Date(NOW.getTime() - ms);
  const MIN = 60000;
  let A;
  let B;
  let seq = 0;

  afterAll(async () => {
    await courierQueue.close();
  });
  beforeEach(async () => {
    process.env.TENANCY_MODE = "strict";
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await Shipment.init();
    delete process.env.COURIER_RECONCILE_SWEEP_CRON;
  });
  afterEach(() => {
    delete process.env.COURIER_RECONCILE_SWEEP_CRON;
    delete process.env.TENANCY_MODE;
  });

  // Written through the raw collection so createdAt can be set to any moment
  const make = async (tenant, { status = "booking", nextAt = null, createdAt = ago(10 * MIN), lastResult = null } = {}) => {
    seq += 1;
    const doc = {
      tenantId: tenant._id,
      order: new (require("mongoose").Types.ObjectId)(),
      provider: "steadfast",
      invoice: `SL-SWEEP${seq}`,
      attempt: 1,
      status,
      active: true,
      recipient: { name: "R", phone: "01712345678", address: "Dhaka" },
      codAmount: 100,
      deliveryType: "home",
      reconcile: { tries: 0, lastAt: null, lastResult, nextAt },
      createdAt,
      updatedAt: createdAt,
    };
    const { insertedId } = await Shipment.collection.insertOne(doc);
    return insertedId;
  };

  const seed = async () => {
    const a1 = await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    const a2 = await make(A, { status: "booking", nextAt: null, createdAt: ago(10 * MIN) });
    await make(A, { status: "unknown_booking", nextAt: new Date(NOW.getTime() + 30000) });
    await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN), lastResult: "stalled" });
    await make(A, { status: "booked", nextAt: ago(5 * MIN) });
    await make(A, { status: "unknown_booking", nextAt: null, createdAt: ago(30000) });
    const b1 = await make(B, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    return { a1, a2, b1 };
  };

  it("1. acquireCronLock is first-wins and the key expires", async () => {
    await expect(acquireCronLock("p:test:a", 60, { redis: redis() })).resolves.toBe(true);
    await expect(acquireCronLock("p:test:a", 60, { redis: redis() })).resolves.toBe(false);
    const ttl = await redis().ttl("p:test:a");
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it("2. a redis that rejects fails closed with one fixed warning", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { set: jest.fn().mockRejectedValue(new Error("secret-host:6379 refused")) };
    await expect(acquireCronLock("p:test:b", 60, { redis: broken })).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[Cron:lock] redis unavailable");
  });

  it("3. the probe still answers locked when its lock is held", async () => {
    const pauseStore = { getProviderSuspension: jest.fn().mockResolvedValue({ reason: "x" }) };
    await redis().set(PROBE_LOCK_KEY, "1", "EX", 60);
    await expect(probeProviderSuspension({ pauseStore, redis: redis() })).resolves.toEqual({ result: "locked" });
  });

  it("4. the sweeper picks overdue and backlog rows, each in its own tenant", async () => {
    const { a1, a2, b1 } = await seed();
    const calls = [];
    const schedule = jest.fn(async (s, opts) => {
      calls.push({ id: String(s._id), tenantId: String(s.tenantId), delayMs: opts.delayMs });
      return true;
    });
    await expect(sweepReconcile({ now: NOW, redis: redis(), schedule })).resolves.toEqual({ result: "done", queued: 3 });
    expect(calls.map((c) => c.id).sort()).toEqual([a1, a2, b1].map(String).sort());
    const byId = Object.fromEntries(calls.map((c) => [c.id, c]));
    expect(byId[String(a1)].tenantId).toBe(String(A._id));
    expect(byId[String(a2)].tenantId).toBe(String(A._id));
    expect(byId[String(b1)].tenantId).toBe(String(B._id));
    expect(calls.every((c) => c.delayMs === 0)).toBe(true);
  });

  it("4b. real jobs are queued with delay 0 under the owning tenant", async () => {
    const { b1 } = await seed();
    await sweepReconcile({ now: NOW, redis: redis() });
    const jobs = await courierQueue.getJobs(["delayed", "waiting"]);
    expect(jobs).toHaveLength(3);
    const jobB = jobs.find((j) => j.data.shipmentId === String(b1));
    expect(String(jobB.data.tenantId)).toBe(String(B._id));
    expect(jobB.opts.delay).toBe(0);
  });

  it("4c. a stalled shipment is never swept", async () => {
    const stalled = await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN), lastResult: "stalled" });
    const stalledNoNext = await make(A, { status: "booking", nextAt: null, lastResult: "stalled" });
    const schedule = jest.fn(async () => true);
    await expect(sweepReconcile({ now: NOW, redis: redis(), schedule })).resolves.toEqual({ result: "done", queued: 0 });
    expect(schedule).not.toHaveBeenCalled();
    expect([stalled, stalledNoNext]).toHaveLength(2);
  });

  it("5. a second sweep is locked; after the lock is gone the same job ids are reused", async () => {
    await seed();
    await sweepReconcile({ now: NOW, redis: redis() });
    const before = await courierQueue.getJobCounts();
    const total = (c) => Object.values(c).reduce((s, n) => s + n, 0);
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toEqual({ result: "locked", queued: 0 });
    expect(total(await courierQueue.getJobCounts())).toBe(total(before));
    await redis().del(LOCK_KEY);
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toMatchObject({ result: "done" });
    expect(total(await courierQueue.getJobCounts())).toBe(total(before));
    const jobs = await courierQueue.getJobs(["delayed", "waiting"]);
    for (const j of jobs) expect(j.id).toBe(reconcileJobId(j.data.shipmentId, NOW));
  });

  it("6. one bad row does not stop the rest", async () => {
    const { a1, a2, b1 } = await seed();
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const done = [];
    const schedule = async (s) => {
      if (String(s._id) === String(a1)) throw new Error("boom with secret");
      done.push(String(s._id));
      return true;
    };
    await expect(sweepReconcile({ now: NOW, redis: redis(), schedule })).resolves.toEqual({ result: "done", queued: 2 });
    expect(done.sort()).toEqual([a2, b1].map(String).sort());
    expect(warn).toHaveBeenCalledWith(`[Courier:sweep] shipment ${a1} failed`);
  });

  it("7. the schedule can be turned off, and defaults to every 5 minutes in Dhaka", () => {
    const sched = jest.spyOn(cron, "schedule").mockImplementation(() => ({}));
    process.env.COURIER_RECONCILE_SWEEP_CRON = "off";
    scheduleReconcileSweep();
    expect(sched).not.toHaveBeenCalled();
    delete process.env.COURIER_RECONCILE_SWEEP_CRON;
    scheduleReconcileSweep();
    expect(sched).toHaveBeenCalledWith("*/5 * * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
    sched.mockRestore();
  });

  it("8. strict tenancy: the sweep needs no ambient tenant", async () => {
    await seed();
    expect(process.env.TENANCY_MODE).toBe("strict");
    await expect(sweepReconcile({ now: NOW, redis: redis(), schedule: async () => true })).resolves.toMatchObject({ result: "done", queued: 3 });
    // and the model is still strict outside a context
    await expect(Shipment.find({})).rejects.toThrow();
    await runForTenant(A._id, async () => expect(await Shipment.countDocuments()).toBeGreaterThan(0));
  });
});
