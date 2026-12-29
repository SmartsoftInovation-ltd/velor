const fs = require("fs/promises");
const cron = require("node-cron");
const Order = require("../../src/models/order.model");
const { auditLogModel } = require("../../src/models/auditLog.model");
const { testRedis, closeRedis, closeAppRedis } = require("../helpers/redis");
const payments = require("../../src/jobs/reconcilePayments.job");
const audit = require("../../src/jobs/purgeAuditLogs.job");
const temp = require("../../src/jobs/cleanTempFiles.job");

// Every cron that runs on the API process takes acquireCronLock (ADR-013): the first replica
// in a slot works, the others answer { result: "locked" } without touching anything.
const JOBS = [
  { name: "payment reconcile", call: (redis) => payments.reconcilePayments(new Date(), { redis }), key: "p:cron:reconcile-payments", ttl: 240, interval: 600 },
  { name: "audit purge", call: (redis) => audit.purgeAuditLogs({ redis }), key: "p:cron:purge-audit-logs", ttl: 3000, interval: 86400 },
  { name: "temp cleanup", call: (redis) => temp.cleanTempFiles({ redis }), key: "p:cron:clean-temp-files", ttl: 3000, interval: 86400 },
];

describe("cron locks for the non-courier crons", () => {
  let redis;
  let work;
  beforeAll(() => {
    redis = testRedis();
  });
  afterAll(async () => {
    await closeRedis();
    await closeAppRedis();
  });
  beforeEach(async () => {
    await redis.del(...JOBS.map((j) => j.key));
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    work = {
      payments: jest.spyOn(Order.collection, "find").mockReturnValue({
        project: () => ({ limit: () => ({ toArray: async () => [] }) }),
      }),
      audit: jest.spyOn(auditLogModel.collection, "deleteMany").mockResolvedValue({ deletedCount: 0 }),
      temp: jest.spyOn(fs, "readdir").mockResolvedValue([".gitkeep"]),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  const calls = () => ({ payments: work.payments.mock.calls.length, audit: work.audit.mock.calls.length, temp: work.temp.mock.calls.length });

  it("the first run does its work and the second, with the same redis, is locked and does none", async () => {
    for (const [i, job] of JOBS.entries()) {
      const first = await job.call(redis);
      expect(first).toMatchObject({ result: "done" });
      const before = Object.values(calls()).reduce((a, b) => a + b, 0);
      expect(before).toBe(i + 1);
      await expect(job.call(redis)).resolves.toEqual({ result: "locked" });
      expect(Object.values(calls()).reduce((a, b) => a + b, 0)).toBe(before);
    }
  });

  it("holds each lock under its key with the brief's TTL, below the schedule interval", async () => {
    for (const job of JOBS) {
      await job.call(redis);
      const ttl = await redis.ttl(job.key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(job.ttl);
      expect(job.ttl).toBeLessThan(job.interval);
    }
  });

  it("with Redis down every job answers locked (fail closed) and does no work", async () => {
    const broken = { set: jest.fn().mockRejectedValue(new Error("secret-host:6379 refused")) };
    for (const job of JOBS) {
      await expect(job.call(broken)).resolves.toEqual({ result: "locked" });
    }
    expect(calls()).toEqual({ payments: 0, audit: 0, temp: 0 });
    expect(console.warn).toHaveBeenCalledWith("[Cron:lock] redis unavailable");
  });

  it("the audit purge and temp cleanup keep their own behaviour when the lock is won", async () => {
    await audit.purgeAuditLogs({ redis });
    expect(work.audit.mock.calls[0][0]).toEqual({ createdAt: { $lt: expect.any(Date) } });
    await temp.cleanTempFiles({ redis });
    expect(work.temp).toHaveBeenCalledTimes(1);
  });

  it("the schedulers still register their cron expressions", () => {
    const sched = jest.spyOn(cron, "schedule").mockImplementation(() => ({}));
    payments.schedulePaymentReconcile();
    temp.scheduleTempCleanup();
    expect(sched).toHaveBeenCalledWith("*/10 * * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
    expect(sched).toHaveBeenCalledWith("0 18 * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
  });
});
