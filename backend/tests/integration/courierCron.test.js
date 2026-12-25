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

  it("3b. a Redis failure makes the probe answer locked, never idle or a call", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const pauseStore = { getProviderSuspension: jest.fn().mockResolvedValue({ reason: "x" }) };
    const broken = { set: jest.fn().mockRejectedValue(new Error("down")) };
    await expect(probeProviderSuspension({ pauseStore, redis: broken })).resolves.toEqual({ result: "locked" });
    expect(warn).toHaveBeenCalledWith("[Cron:lock] redis unavailable");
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
    const rows = await Shipment.collection.find({ _id: { $in: [stalled, stalledNoNext] } }).toArray();
    expect(rows.find((r) => String(r._id) === String(stalled)).reconcile.nextAt).toEqual(ago(5 * MIN));
    expect(rows.find((r) => String(r._id) === String(stalledNoNext)).reconcile.nextAt).toBeNull();
    expect(await courierQueue.getJobCounts("delayed", "waiting")).toMatchObject({ delayed: 0, waiting: 0 });
  });

  it("5. a second sweep is locked; once the lock is gone and the rows are overdue again, the same job ids are reused", async () => {
    await seed();
    const total = (c) => Object.values(c).reduce((s, n) => s + n, 0);
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toEqual({ result: "done", queued: 3 });
    const before = await courierQueue.getJobCounts();
    expect(total(before)).toBe(3);
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toEqual({ result: "locked", queued: 0 });
    expect(total(await courierQueue.getJobCounts())).toBe(total(before));
    // the first sweep moved nextAt to NOW; put the three rows back to overdue, same minute
    await redis().del(LOCK_KEY);
    await Shipment.collection.updateMany(
      { "reconcile.nextAt": NOW },
      { $set: { "reconcile.nextAt": ago(5 * MIN) } },
    );
    // the three jobs are still waiting for the worker: the sweep adds nothing
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toEqual({ result: "done", queued: 0 });
    expect(total(await courierQueue.getJobCounts())).toBe(total(before));
    const jobs = await courierQueue.getJobs(["delayed", "waiting"]);
    expect(jobs).toHaveLength(3);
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

  it("6b. the cross-tenant query is served by an index, not a collection scan", async () => {
    await seed();
    const cutoff = new Date();
    const plan = await Shipment.collection
      .find({
        status: { $in: ["booking", "unknown_booking"] },
        "reconcile.lastResult": { $ne: "stalled" },
        $or: [{ "reconcile.nextAt": { $lt: cutoff } }, { "reconcile.nextAt": null, createdAt: { $lt: cutoff } }],
      })
      .explain("queryPlanner");
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toContain("IXSCAN");
    expect(text).not.toContain("COLLSCAN");
    expect(text).toContain("reconcile.nextAt_1_tenantId_1");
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

  it("9. the defaults work: the real redis, the clock and the queue", async () => {
    await redis().del(LOCK_KEY, "p:test:default");
    await expect(acquireCronLock("p:test:default", 5)).resolves.toBe(true);
    await expect(acquireCronLock("p:test:default", 5, {})).resolves.toBe(false);
    await redis().del("p:test:default");
    await expect(sweepReconcile()).resolves.toEqual({ result: "done", queued: 0 });
    await redis().del(LOCK_KEY);
  });

  it("11. worker down: a second sweep adds no job for a shipment whose job is still waiting (I2)", async () => {
    const id = await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toEqual({ result: "done", queued: 1 });
    await redis().del(LOCK_KEY);
    const later = new Date(NOW.getTime() + 5 * MIN);
    await expect(sweepReconcile({ now: later, redis: redis() })).resolves.toEqual({ result: "done", queued: 0 });
    const live = (await courierQueue.getJobs(["waiting", "delayed", "active", "prioritized"]))
      .filter((j) => j.data.shipmentId === String(id));
    expect(live).toHaveLength(1);
    expect(live[0].id).toBe(reconcileJobId(id, NOW));

    // once that job is gone (a lost Redis job), a later sweep queues again; the skipped row was
    // stamped (sweptAt), so it is picked again after 5 minutes after the sweep that skipped it
    await courierQueue.drain(true);
    await redis().del(LOCK_KEY);
    await expect(sweepReconcile({ now: later, redis: redis() })).resolves.toEqual({ result: "done", queued: 0 });
    await redis().del(LOCK_KEY);
    await expect(sweepReconcile({ now: new Date(later.getTime() + 6 * MIN), redis: redis() })).resolves.toEqual({ result: "done", queued: 1 });
  });

  it("12. worker down: seven sweeps 5 min apart leave one job per shipment", async () => {
    await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    await make(A, { status: "booking", nextAt: null, createdAt: ago(10 * MIN) });
    await make(B, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    const total = (c) => Object.values(c).reduce((sum, n) => sum + n, 0);
    for (let i = 0; i < 7; i += 1) {
      await redis().del(LOCK_KEY);
      await sweepReconcile({ now: new Date(NOW.getTime() + i * 5 * MIN), redis: redis() });
    }
    expect(total(await courierQueue.getJobCounts())).toBe(3);
    const jobs = await courierQueue.getJobs(["delayed", "waiting"]);
    expect(new Set(jobs.map((j) => j.data.shipmentId)).size).toBe(3);
  });

  it("12b. a live job for the current or the previous minute counts, even when nextAt points elsewhere", async () => {
    const cur = await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    const prev = await make(A, { status: "unknown_booking", nextAt: ago(6 * MIN) });
    const none = await make(A, { status: "unknown_booking", nextAt: ago(7 * MIN) });
    await courierQueue.add("reconcile", { shipmentId: String(cur) }, { jobId: reconcileJobId(cur, NOW), delay: 60 * MIN });
    await courierQueue.add("reconcile", { shipmentId: String(prev) }, { jobId: reconcileJobId(prev, ago(MIN)), delay: 60 * MIN });
    await expect(sweepReconcile({ now: NOW, redis: redis() })).resolves.toEqual({ result: "done", queued: 1 });
    const jobs = await courierQueue.getJobs(["delayed", "waiting"]);
    expect(jobs.filter((j) => j.data.shipmentId === String(none))).toHaveLength(1);
    expect(jobs.filter((j) => j.data.shipmentId === String(cur))).toHaveLength(1);
    expect(jobs.filter((j) => j.data.shipmentId === String(prev))).toHaveLength(1);
  });

  it("13. a row that throws every time is not selected again on the next sweep (poison rows rotate)", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const poison = await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    const fine = await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    const seen = [];
    const schedule = async (s) => {
      seen.push(String(s._id));
      if (String(s._id) === String(poison)) throw new Error("boom");
      // what the real scheduleReconcile records for a job it added
      await Shipment.collection.updateOne({ _id: s._id }, { $set: { "reconcile.nextAt": NOW } });
      return true;
    };
    await sweepReconcile({ now: NOW, redis: redis(), schedule });
    expect(seen).toContain(String(poison));
    const row = await Shipment.collection.findOne({ _id: poison });
    expect(row.reconcile.sweptAt.getTime()).toBe(NOW.getTime());
    expect(row.reconcile.nextAt.getTime()).toBe(NOW.getTime() - 5 * MIN);

    seen.length = 0;
    await redis().del(LOCK_KEY);
    await sweepReconcile({ now: new Date(NOW.getTime() + 5 * MIN), redis: redis(), schedule });
    // the poison row moved back in the line; the healthy row is due again
    expect(seen).not.toContain(String(poison));
    expect(seen).toContain(String(fine));
  });

  it("10. a row whose shipment is gone counts for nothing; a failing search is logged and ends the sweep", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await make(A, { status: "unknown_booking", nextAt: ago(5 * MIN) });
    const schedule = jest.fn();
    const find = jest.spyOn(Shipment, "findById").mockReturnValueOnce({ lean: async () => null });
    await expect(sweepReconcile({ now: NOW, redis: redis(), schedule })).resolves.toEqual({ result: "done", queued: 0 });
    expect(schedule).not.toHaveBeenCalled();
    find.mockRestore();

    await redis().del(LOCK_KEY);
    const search = jest.spyOn(Shipment.collection, "find").mockImplementation(() => {
      throw new Error("mongo 10.0.0.5 refused");
    });
    await expect(sweepReconcile({ now: NOW, redis: redis(), schedule })).resolves.toEqual({ result: "done", queued: 0 });
    expect(warn).toHaveBeenCalledWith("[Courier:sweep] failed");
    search.mockRestore();
  });
});
