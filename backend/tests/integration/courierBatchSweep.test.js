// Batch sweeper (Sprint 6 Task 5): a bulk batch whose chunk job was lost with Redis is
// re-queued, a chunk whose job failed or completed with items still pending is failed with
// the fixed message, and nothing is booked twice.
const cron = require("node-cron");
const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob } = require("../helpers/wait");
const { testRedis } = require("../helpers/redis");
const { invoiceOf, makeOrders, makeBatch, bulkReply } = require("../helpers/bulk");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const pollScheduler = require("../../src/jobs/courierPollScheduler.job");
const { courierQueue, bulkChunkJobId, enqueueBulkChunks, BULK_CHUNK_ATTEMPTS } = require("../../src/queues/courier.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");
const {
  LOCK_KEY, LOCK_SECONDS, IDLE_MS, runBatchSweep, scheduleBatchSweep,
} = require("../../src/jobs/courierBatchSweep.job");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const BULK = "/api/v1/create_order/bulk-order/extended";
const MIN = 60000;
const CHUNK_STOPPED = "The booking stopped before this order was sent. Use Retry failed.";

describe("courier batch sweeper", () => {
  const env = useWorkerEnv();
  const redis = () => testRedis();
  let T;
  let F;
  const inT = (fn, tenant = T) => runForTenant(tenant._id, fn);
  const loadBatch = (id, tenant = T) => inT(() => CourierBatch.findById(id).lean(), tenant);
  const itemOf = (batch, orderId) => batch.items.find((i) => String(i.order) === String(orderId));
  const later = (ms) => new Date(Date.now() + ms);
  const sweep = (opts = {}) => runBatchSweep({ now: later(20 * MIN), redis: redis(), ...opts });
  const unmatched = [];
  const onNoMatch = (req) => unmatched.push(req.path);
  const ENV = ["COURIER_BATCH_SWEEP_CRON", "TENANCY_MODE"];

  // A batch of two orders, one per chunk
  const twoChunks = async (tenant = T) => {
    const orders = await inT(() => makeOrders(2), tenant);
    const batch = await inT(() => makeBatch(orders.map((o) => o._id), { chunkSize: 1 }), tenant);
    return { orders, batch };
  };
  // Steadfast answers each invoice once: a second send would find no interceptor
  const bookEachOnce = () => [0, 1].map((i) =>
    nock(ORIGIN)
      .post(BULK, (body) => body.data.length === 1 && body.data[0].invoice === invoiceOf(i))
      .once()
      .reply(bulkReply()));

  const enableSteadfast = (tenant, courierV2) => settings.updateSection(tenant._id, "steadfast", {
    enabled: true,
    baseUrl: TEST_BASE_URL,
    apiKey: TEST_KEYS.apiKey,
    secretKey: TEST_KEYS.secretKey,
    courierV2,
  }, { allowReadOnly: true });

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
    T = await tenantFactory.create({ slug: "sweepshop" });
    F = await tenantFactory.create({ slug: "flagoffshop" });
    await enableSteadfast(T, true);
    await enableSteadfast(F, false);
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierBatch.init(), CourierIntegrationState.init()]);
  });

  afterEach(() => {
    nock.cleanAll();
    ENV.forEach((k) => delete process.env[k]);
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("exports the fixed values", () => {
    expect(LOCK_KEY).toBe("p:courier:cron:batch-sweep");
    expect(LOCK_SECONDS).toBe(540);
    expect(IDLE_MS).toBe(15 * MIN);
  });

  it("1. a lost chunk job is re-added; the worker books it once and the batch completes", async () => {
    const { orders, batch } = await twoChunks();
    const scopes = bookEachOnce();
    await enqueueBulkChunks(batch, 0);
    // Chunk 1's job vanished with Redis
    await (await courierQueue.getJob(bulkChunkJobId(batch._id, 0, 1))).remove();
    env.track(startCourierWorker());
    expect((await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 0))).state).toBe("completed");
    let after = await loadBatch(batch._id);
    expect(after.status).toBe("running");
    expect(itemOf(after, orders[1]._id).status).toBe("pending");

    expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 1, failedChunks: 0 });
    const { state, job } = await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 1));
    expect(state).toBe("completed");
    expect(job.data).toEqual({ batchId: String(batch._id), chunk: 1, round: 0, tenantId: String(T._id) });
    expect(job.opts).toMatchObject({ attempts: BULK_CHUNK_ATTEMPTS, backoff: { type: "exponential", delay: 1000 } });

    after = await loadBatch(batch._id);
    expect(after.status).toBe("completed");
    expect(after.counts).toMatchObject({ booked: 2, pending: 0, failed: 0 });
    for (const order of orders) {
      const shipments = await inT(() => Shipment.find({ order: order._id }).lean());
      expect(shipments).toHaveLength(1);
      expect(shipments[0].status).toBe("booked");
    }
    scopes.forEach((s) => expect(s.isDone()).toBe(true));
    expect(unmatched).toEqual([]);
  });

  // Review H1: a courier that books one order at a time runs one chunk of a batch at a time
  it("a lost Pathao batch: only its first pending chunk is re-added, the next ones chain", async () => {
    const orders = await inT(() => makeOrders(3));
    const batch = await inT(() => makeBatch(orders.map((o) => o._id), { chunkSize: 1 }));
    await inT(() => CourierBatch.updateOne({ _id: batch._id }, { $set: { provider: "pathao" } }));
    const add = jest.spyOn(courierQueue, "add").mockResolvedValue({});
    expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 1, failedChunks: 0 });
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][1]).toMatchObject({ chunk: 0, round: 0 });
  });

  describe("2. a chunk job that ended with items still pending", () => {
    // Chunk 0 books; chunk 1's job ends without touching its item (failChunkPending lost too)
    const endChunkOne = async (how) => {
      const { orders, batch } = await twoChunks();
      bookEachOnce();
      const real = bulk.processBulkChunk;
      jest.spyOn(bulk, "processBulkChunk").mockImplementation(async (id, where, ...rest) => {
        if (where.chunk !== 1) return real(id, where, ...rest);
        if (how === "failed") throw new Error("lost connection");
        return { result: "done" };
      });
      jest.spyOn(bulk, "failChunkPending").mockResolvedValueOnce(undefined);
      await inT(() => courierQueue.add("bulk-chunk", { batchId: String(batch._id), chunk: 0, round: 0 }, { jobId: bulkChunkJobId(batch._id, 0, 0) }));
      await inT(() => courierQueue.add("bulk-chunk", { batchId: String(batch._id), chunk: 1, round: 0 }, { jobId: bulkChunkJobId(batch._id, 0, 1) }));
      env.track(startCourierWorker());
      expect((await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 0))).state).toBe("completed");
      expect((await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 1))).state).toBe(how);
      bulk.processBulkChunk.mockRestore();
      bulk.failChunkPending.mockRestore();
      expect(itemOf(await loadBatch(batch._id), orders[1]._id).status).toBe("pending");
      return { orders, batch };
    };

    it.each(["failed", "completed"])("job %s: its pending items fail with the fixed message and the batch finishes", async (how) => {
      const { orders, batch } = await endChunkOne(how);
      const add = jest.spyOn(courierQueue, "add");

      expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 1 });
      expect(add).not.toHaveBeenCalled();
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "failed", code: "COURIER_UNAVAILABLE", message: CHUNK_STOPPED });
      expect(itemOf(after, orders[0]._id).status).toBe("booked");
      expect(after.status).toBe("completed_with_errors");
      expect(after.counts).toMatchObject({ booked: 1, failed: 1, pending: 0 });
      expect(await inT(() => Shipment.countDocuments({ order: orders[1]._id }))).toBe(0);
    });
  });

  describe("3. what the sweeper leaves alone", () => {
    it("a batch idle only 5 minutes", async () => {
      const { batch } = await twoChunks();
      const add = jest.spyOn(courierQueue, "add");
      expect(await sweep({ now: later(5 * MIN) })).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
      expect(add).not.toHaveBeenCalled();
      expect(await loadBatch(batch._id)).toMatchObject({ status: "queued", counts: { pending: 2 } });
    });

    it("a batch whose chunk jobs are still waiting or delayed", async () => {
      const { batch } = await twoChunks();
      await inT(() => courierQueue.add("bulk-chunk", { batchId: String(batch._id), chunk: 0, round: 0 }, { jobId: bulkChunkJobId(batch._id, 0, 0) }));
      await inT(() => courierQueue.add("bulk-chunk", { batchId: String(batch._id), chunk: 1, round: 0 }, { jobId: bulkChunkJobId(batch._id, 0, 1), delay: 60000 }));
      const add = jest.spyOn(courierQueue, "add");
      const fail = jest.spyOn(bulk, "failChunkPending");

      expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
      expect(add).not.toHaveBeenCalled();
      expect(fail).not.toHaveBeenCalled();
      expect(await (await courierQueue.getJob(bulkChunkJobId(batch._id, 0, 0))).getState()).toBe("waiting");
      expect(await (await courierQueue.getJob(bulkChunkJobId(batch._id, 0, 1))).getState()).toBe("delayed");
      expect(await loadBatch(batch._id)).toMatchObject({ status: "queued", counts: { pending: 2 } });
    });

    it("a finished batch, and a second run within the lock answers locked", async () => {
      const { batch } = await twoChunks();
      await inT(() => CourierBatch.updateOne({ _id: batch._id }, { $set: { status: "completed" } }));
      expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
      expect(await sweep()).toEqual({ result: "locked", tenants: 0, readded: 0, failedChunks: 0 });
      expect(await redis().ttl(LOCK_KEY)).toBeGreaterThan(0);
    });

    it("a store with the courier v2 flag off", async () => {
      const { batch } = await twoChunks(F);
      const add = jest.spyOn(courierQueue, "add");
      expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
      expect(add).not.toHaveBeenCalled();
      expect(await loadBatch(batch._id, F)).toMatchObject({ status: "queued", counts: { pending: 2 } });
    });
  });

  it("a live batch with nothing pending or sending is finished and published", async () => {
    const { orders, batch } = await twoChunks();
    for (const o of orders) await inT(() => bulk.recordItem(batch._id, o._id, { from: "pending", to: "skipped" }));
    await inT(() => CourierBatch.updateOne({ _id: batch._id }, { $set: { status: "running" } }));
    const finish = jest.spyOn(bulk, "finishAndPublish");
    expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
    expect(finish).toHaveBeenCalledTimes(1);
    expect((await loadBatch(batch._id)).status).toBe("completed");
  });

  it("a sending item keeps the batch open: reconcile owns it", async () => {
    const { orders, batch } = await twoChunks();
    await inT(() => bulk.recordItem(batch._id, orders[0]._id, { from: "pending", to: "sending" }));
    await inT(() => bulk.recordItem(batch._id, orders[1]._id, { from: "pending", to: "booked" }));
    const finish = jest.spyOn(bulk, "finishAndPublish");
    expect(await sweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
    expect(finish).not.toHaveBeenCalled();
    expect((await loadBatch(batch._id)).status).toBe("queued");
  });

  it("an error in one batch or store is a fixed warning and the sweep goes on", async () => {
    const { batch } = await twoChunks();
    const getJob = jest.fn().mockRejectedValueOnce(new Error("redis://secret@host refused")).mockResolvedValue(null);
    const add = jest.spyOn(courierQueue, "add");

    const out = await sweep({ queue: { getJob } });
    expect(out).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
    expect(console.warn).toHaveBeenCalledWith(`[Courier:batch-sweep] batch failed batch=${batch._id}`);
    expect(add).not.toHaveBeenCalled();

    await redis().del(LOCK_KEY);
    jest.spyOn(CourierBatch, "find").mockImplementationOnce(() => { throw new Error("mongo secret"); });
    expect(await sweep()).toEqual({ result: "done", tenants: 0, readded: 0, failedChunks: 0 });
    expect(console.warn).toHaveBeenCalledWith("[Courier:batch-sweep] tenant failed");

    await redis().del(LOCK_KEY);
    jest.spyOn(pollScheduler, "pollEligibleTenants").mockRejectedValueOnce(new Error("mongo secret"));
    expect(await sweep()).toEqual({ result: "done", tenants: 0, readded: 0, failedChunks: 0 });
    expect(console.warn).toHaveBeenCalledWith("[Courier:batch-sweep] failed");
    for (const [msg] of console.warn.mock.calls) expect(String(msg)).not.toContain("secret");
  });

  it("the defaults work: the real redis, the clock and the queue", async () => {
    await twoChunks();
    await redis().del(LOCK_KEY);
    expect(await runBatchSweep()).toEqual({ result: "done", tenants: 1, readded: 0, failedChunks: 0 });
    await redis().del(LOCK_KEY);
  });

  describe("4. scheduleBatchSweep", () => {
    it("off registers nothing; the default is every 10 minutes in Asia/Dhaka", () => {
      const schedule = jest.spyOn(cron, "schedule").mockImplementation(() => ({ stop() {} }));
      process.env.COURIER_BATCH_SWEEP_CRON = "off";
      scheduleBatchSweep();
      expect(schedule).not.toHaveBeenCalled();

      delete process.env.COURIER_BATCH_SWEEP_CRON;
      scheduleBatchSweep();
      expect(schedule).toHaveBeenCalledWith("*/10 * * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
      process.env.COURIER_BATCH_SWEEP_CRON = "*/3 * * * *";
      scheduleBatchSweep();
      expect(schedule).toHaveBeenLastCalledWith("*/3 * * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
    });
  });
});
