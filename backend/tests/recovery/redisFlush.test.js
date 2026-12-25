// Failure recovery, part 2 (Sprint 6 Task 18; NFR-15): everything in Redis is gone (jobs, locks,
// delayed work) and the courier machinery rebuilds it from what Mongo still knows. Redis holds
// no shipment state, so the flush may delay a poll, never lose one or repeat one.
const fs = require("fs");
const path = require("path");
const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { eventually } = require("../helpers/wait");
const { testRedis } = require("../helpers/redis");
const { makeBookedShipments } = require("../helpers/recovery");
const { invoiceOf, makeOrders, makeBatch, bulkReply } = require("../helpers/bulk");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { queuePrefix } = require("../../src/queues/prefix");
const { TEST_BASE_URL, TEST_KEYS, statusFixture } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { courierQueue, enqueueBulkChunks, enqueueWebhook, webhookJobId } = require("../../src/queues/courier.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");
const { parseWebhook } = require("../../src/service/couriers/providers/steadfast/steadfastWebhook");
const poll = require("../../src/jobs/courierPollScheduler.job");
const health = require("../../src/jobs/courierHealth.job");
const batchSweep = require("../../src/jobs/courierBatchSweep.job");
const nightly = require("../../src/jobs/courierNightly.job");
const { sweepReconcile, LOCK_KEY: RECONCILE_LOCK } = require("../../src/jobs/courierReconcileSweep.job");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const BULK = "/api/v1/create_order/bulk-order/extended";
const MIN = 60000;

// FLUSHDB wipes a whole Redis database, so it runs only on the one the test run owns: the private
// redis-server the global setup started (REDIS_TEST_URL), the database index of this Jest worker
// (tests/setupEnv.js), and the BullMQ prefix that only tests use. Anything else fails the test
// before a single key is touched; a developer's or a live Redis is never flushed.
const assertIsolatedRedis = () => {
  const base = process.env.REDIS_TEST_URL;
  const dbIndex = Number(process.env.JEST_WORKER_ID || 1) % 32;
  if (process.env.NODE_ENV !== "test") throw new Error("flush refused: not the test environment");
  if (!base) throw new Error("flush refused: no private test Redis (REDIS_TEST_URL is unset)");
  if (process.env.REDIS_URL !== `${base}/${dbIndex}`) throw new Error("flush refused: REDIS_URL is not this worker's test database");
  const { hostname, port } = new URL(process.env.REDIS_URL);
  if (!["127.0.0.1", "localhost"].includes(hostname)) throw new Error("flush refused: the test Redis is not local");
  if (queuePrefix() !== "bull-test") throw new Error("flush refused: queue prefix is not bull-test");
  const { options } = testRedis();
  if (String(options.port) !== port || options.db !== dbIndex) throw new Error("flush refused: client is not on the test database");
};
const flushTestRedis = async () => {
  assertIsolatedRedis();
  await testRedis().flushdb();
};

const fixtureBody = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../fixtures/steadfast/webhooks", `${name}.json`), "utf8")).body;
const jobCounts = () => courierQueue.getJobCounts("waiting", "delayed", "active", "completed", "failed", "prioritized");
const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

describe("recovery: a flushed Redis", () => {
  const env = useWorkerEnv();
  let T;
  const inT = (fn) => runForTenant(T._id, fn);
  const unmatched = [];
  const onNoMatch = (req) => unmatched.push(`${req.method} ${req.path}`);
  let savedRpm;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    nock.emitter.on("no match", onNoMatch);
  });
  afterAll(async () => {
    nock.emitter.removeListener("no match", onNoMatch);
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    unmatched.length = 0;
    // The test must not wait on the local token bucket (800 requests a minute by default)
    savedRpm = process.env.COURIER_STEADFAST_RPM_PER_KEY;
    process.env.COURIER_STEADFAST_RPM_PER_KEY = "600000";
    T = await tenantFactory.create({ slug: "flushshop" });
    await settings.updateSection(T._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierBatch.init(), CourierWebhookEvent.init(), CourierIntegrationState.init()]);
  });

  afterEach(() => {
    nock.cleanAll();
    if (savedRpm === undefined) delete process.env.COURIER_STEADFAST_RPM_PER_KEY;
    else process.env.COURIER_STEADFAST_RPM_PER_KEY = savedRpm;
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("0. the flush guard refuses anything but this worker's private test Redis", async () => {
    expect(() => assertIsolatedRedis()).not.toThrow();
    const saved = { url: process.env.REDIS_URL, base: process.env.REDIS_TEST_URL };
    try {
      process.env.REDIS_URL = "redis://127.0.0.1:6379/0";
      expect(() => assertIsolatedRedis()).toThrow(/flush refused/);
      process.env.REDIS_URL = saved.url;
      delete process.env.REDIS_TEST_URL;
      expect(() => assertIsolatedRedis()).toThrow(/flush refused/);
    } finally {
      process.env.REDIS_URL = saved.url;
      process.env.REDIS_TEST_URL = saved.base;
    }
    const keys = await testRedis().dbsize();
    await testRedis().set("p:test:guard", "1");
    const real = process.env.REDIS_URL;
    process.env.REDIS_URL = "redis://127.0.0.1:6379/0";
    try {
      await expect(flushTestRedis()).rejects.toThrow(/flush refused/);
    } finally {
      process.env.REDIS_URL = real;
    }
    expect(await testRedis().get("p:test:guard")).toBe("1");
    expect(await testRedis().dbsize()).toBe(keys + 1);
  });

  it("3. 50 due shipments: the flush drops their 50 sync jobs; the next run, once the 15 min claim has passed, rebuilds them; each is polled once", async () => {
    const shipments = await inT(() => makeBookedShipments(50));
    const redis = testRedis();
    const T0 = new Date();
    const polls = {};
    nock(ORIGIN)
      .get(/\/api\/v1\/status_by_cid\/\d+/)
      .times(500)
      .reply((uri) => {
        const cid = uri.split("/").pop();
        polls[cid] = (polls[cid] || 0) + 1;
        return [200, statusFixture("pending").body];
      });

    expect(await poll.runPollScheduler({ now: T0, redis })).toMatchObject({ result: "done", queued: 50, tenants: 1 });
    expect(await courierQueue.getJobCounts("waiting")).toMatchObject({ waiting: 50 });

    await flushTestRedis();
    expect(total(await jobCounts())).toBe(0);

    // Right after the flush nothing is due: the shipments still carry the first run's claim
    expect(await poll.runPollScheduler({ now: new Date(T0.getTime() + MIN), redis })).toMatchObject({ result: "done", queued: 0 });
    await redis.del(poll.LOCK_KEY);
    expect(await poll.runPollScheduler({ now: new Date(T0.getTime() + 16 * MIN), redis })).toMatchObject({ result: "done", queued: 50 });
    expect(await courierQueue.getJobCounts("waiting")).toMatchObject({ waiting: 50 });

    env.track(startCourierWorker());
    await eventually(async () => {
      const done = await inT(() => Shipment.countDocuments({ status: "in_transit", "sync.failures": 0 }));
      expect(done).toBe(50);
      expect((await courierQueue.getJobCounts("waiting", "active", "delayed")).waiting).toBe(0);
    }, { timeout: 20000 });

    for (const s of shipments) expect(polls[s.consignmentId]).toBe(1);
    expect(Object.keys(polls)).toHaveLength(50);
    for (const s of shipments) {
      expect(await inT(() => ShipmentEvent.countDocuments({ shipment: s._id, type: "status" }))).toBe(1);
    }
    // A third run finds nothing due: the polls pushed nextPollAt out
    await redis.del(poll.LOCK_KEY);
    expect(await poll.runPollScheduler({ now: new Date(T0.getTime() + 17 * MIN), redis })).toMatchObject({ queued: 0 });
    expect(unmatched).toEqual([]);
  });

  it("4. a bulk chunk job lost with Redis: the batch sweeper re-adds it, the batch completes, one shipment per order", async () => {
    const orders = await inT(() => makeOrders(3));
    const batch = await inT(() => makeBatch(orders.map((o) => o._id), { chunkSize: 2 }));
    const sent = [];
    nock(ORIGIN).post(BULK).times(2).reply(bulkReply(undefined, sent));
    await inT(() => enqueueBulkChunks(batch, 0));
    expect(await courierQueue.getJobCounts("waiting")).toMatchObject({ waiting: 2 });

    await flushTestRedis();
    expect(total(await jobCounts())).toBe(0);
    const stuck = await inT(() => CourierBatch.findById(batch._id).lean());
    expect(stuck).toMatchObject({ status: "queued", counts: { pending: 3 } });

    const out = await batchSweep.runBatchSweep({ now: new Date(Date.now() + 20 * MIN), redis: testRedis() });
    expect(out).toEqual({ result: "done", tenants: 1, readded: 2, failedChunks: 0 });

    env.track(startCourierWorker());
    await eventually(async () => {
      const b = await inT(() => CourierBatch.findById(batch._id).lean());
      expect(b.status).toBe("completed");
      expect(b.counts).toEqual({ booked: 3, failed: 0, skipped: 0, pending: 0, checking: 0 });
    }, { timeout: 20000 });

    const all = await inT(() => Shipment.find({}).lean());
    expect(all).toHaveLength(3);
    for (const order of orders) {
      expect(all.filter((s) => String(s.order) === String(order._id) && s.status === "booked")).toHaveLength(1);
    }
    expect([...sent].sort()).toEqual([invoiceOf(0), invoiceOf(1), invoiceOf(2)]);
    expect(unmatched).toEqual([]);
  });

  it("5. a stored webhook event whose job was flushed: the health job queues it again after 2 min and it is processed once", async () => {
    const [s] = await inT(() => makeBookedShipments(1, { nextPollAt: new Date(Date.now() + 30 * MIN) }));
    const receivedAt = new Date();
    const body = { ...fixtureBody("delivery_status"), consignment_id: Number(s.consignmentId), invoice: s.invoice, status: "pending", updated_at: "2026-06-01 10:00:00" };
    const p = parseWebhook(body);
    const event = (await inT(() => CourierWebhookEvent.create({
      provider: "steadfast",
      receivedAt,
      authOk: true,
      signatureOk: true,
      dedupeKey: "steadfast:recovery-1",
      headers: {},
      body,
      parsed: {
        notificationType: p.notificationType, consignmentId: p.consignmentId, invoice: p.invoice, status: p.status,
        deliveryCharge: p.deliveryCharge, codAmount: p.codAmount, updatedAt: p.updatedAt,
      },
    }))).toObject();
    expect(await inT(() => enqueueWebhook(event))).toBe(true);
    const redis = testRedis();

    await flushTestRedis();
    expect(await courierQueue.getJob(webhookJobId(event._id))).toBeFalsy();

    // Not yet 2 minutes old: left alone
    expect(await health.runCourierHealth({ now: new Date(receivedAt.getTime() + MIN), redis })).toMatchObject({ result: "done", reenqueued: 0 });
    await redis.del(health.LOCK_KEY);
    expect(await health.runCourierHealth({ now: new Date(receivedAt.getTime() + 2 * MIN + 1000), redis })).toMatchObject({ result: "done", reenqueued: 1 });
    expect(await courierQueue.getJob(webhookJobId(event._id))).toBeTruthy();

    nock(ORIGIN).get(`/api/v1/status_by_cid/${s.consignmentId}`).times(5).reply(200, statusFixture("pending").body);
    env.track(startCourierWorker());
    await eventually(async () => {
      const e = await inT(() => CourierWebhookEvent.findById(event._id).lean());
      expect(e.processedAt).toBeInstanceOf(Date);
      expect(e.result).toBe("applied");
    }, { timeout: 15000 });

    // Processed once: one note row for the event, and a later health run queues nothing
    expect(await inT(() => ShipmentEvent.countDocuments({ shipment: s._id, type: "note", source: "webhook" }))).toBe(1);
    await redis.del(health.LOCK_KEY);
    expect(await health.runCourierHealth({ now: new Date(receivedAt.getTime() + 10 * MIN), redis })).toMatchObject({ reenqueued: 0 });
    expect(await inT(() => ShipmentEvent.countDocuments({ shipment: s._id, type: "note", source: "webhook" }))).toBe(1);
  });

  it("6. cron locks are gone after the flush: the next run of every scheduler takes its lock and runs", async () => {
    const redis = testRedis();
    const now = new Date();
    const stubs = { tenantSync: jest.fn().mockResolvedValue(true), payouts: jest.fn().mockResolvedValue(true), tracking: jest.fn().mockResolvedValue(true) };
    const runs = {
      poll: { key: poll.LOCK_KEY, run: () => poll.runPollScheduler({ now, redis }) },
      health: { key: health.LOCK_KEY, run: () => health.runCourierHealth({ now, redis }) },
      "batch sweep": { key: batchSweep.LOCK_KEY, run: () => batchSweep.runBatchSweep({ now, redis }) },
      "reconcile sweep": { key: RECONCILE_LOCK, run: () => sweepReconcile({ now, redis }) },
      nightly: { key: nightly.LOCK_KEY, run: () => nightly.runCourierNightly({ now, redis, enqueue: stubs }) },
    };

    for (const [name, { key, run }] of Object.entries(runs)) {
      expect({ name, result: (await run()).result }).toEqual({ name, result: "done" });
      expect(await redis.exists(key)).toBe(1);
      expect({ name, result: (await run()).result }).toEqual({ name, result: "locked" });
    }

    await flushTestRedis();
    for (const { key } of Object.values(runs)) expect(await redis.exists(key)).toBe(0);

    for (const [name, { key, run }] of Object.entries(runs)) {
      expect({ name, result: (await run()).result }).toEqual({ name, result: "done" });
      expect(await redis.exists(key)).toBe(1);
      // The lock is a real one again, not a stuck key: it expires on its own
      expect(await redis.ttl(key)).toBeGreaterThan(0);
    }
  });
});
