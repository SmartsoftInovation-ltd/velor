// Failure recovery, part 1 (Sprint 6 Task 18; testing-strategy section 5, NFR-4, NFR-15): a worker
// that dies in the middle of a Steadfast request loses no shipment state and books nothing twice.
// Two workers share the queue. Worker A is closed with force while a request is held open (a
// kill: BullMQ stops renewing its lock and cannot finish its job); worker B finds the stalled
// job and carries on. "Later" is a faked `Date` (tests/helpers/recovery.js), because the poll gap,
// the reconcile lease and the sweepers all read the clock on the job side.
const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob, eventually } = require("../helpers/wait");
const { testRedis } = require("../helpers/redis");
const { hang } = require("../helpers/gate");
const { startClock, setClock, stopClock, makeBookedShipments } = require("../helpers/recovery");
const { invoiceOf, makeOrders, makeBatch, bulkReply } = require("../helpers/bulk");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, statusFixture } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { courierQueue, bulkChunkJobId, enqueueBulkChunks, syncJobId } = require("../../src/queues/courier.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");
const { runPollScheduler, LOCK_KEY: POLL_LOCK } = require("../../src/jobs/courierPollScheduler.job");
const { sweepReconcile } = require("../../src/jobs/courierReconcileSweep.job");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const BULK = "/api/v1/create_order/bulk-order/extended";
const MIN = 60000;
const KILLABLE = { lockDuration: 1500, stalledInterval: 1000 };
// A held request must stay held: with the default timeouts the "dead" worker would wake up
// after 15 or 60 s, retry, and write over what the surviving worker settled
const ENV = {
  COURIER_HTTP_BULK_TIMEOUT_MS: "3600000",
  // The test must not wait on the local token bucket (800 requests a minute by default)
  COURIER_STEADFAST_RPM_PER_KEY: "600000",
};

describe("recovery: a killed worker", () => {
  const env = useWorkerEnv();
  let T;
  const inT = (fn) => runForTenant(T._id, fn);
  const unmatched = [];
  const onNoMatch = (req) => unmatched.push(`${req.method} ${req.path}`);
  const saved = {};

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
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    T = await tenantFactory.create({ slug: "killshop" });
    await settings.updateSection(T._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierBatch.init(), CourierIntegrationState.init()]);
  });

  afterEach(() => {
    stopClock();
    nock.cleanAll();
    delete process.env.COURIER_HTTP_READ_TIMEOUT_MS;
    for (const k of Object.keys(ENV)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  // Steadfast's two lookups by invoice, answered "it exists" with a consignment id of its own
  const cidOf = (invoice) => 9000000 + Number(invoice.replace(/\D/g, ""));
  const statusByInvoice = (counts) =>
    nock(ORIGIN)
      .get(/\/api\/v1\/status_by_invoice\/SL-B\d+/)
      .times(1000)
      .reply((uri) => {
        const invoice = uri.split("/").pop();
        counts.status[invoice] = (counts.status[invoice] || 0) + 1;
        return [200, { status: 200, delivery_status: "in_review" }];
      });
  const trackingsByInvoice = (counts) =>
    nock(ORIGIN)
      .get(/\/api\/v1\/trackings_by_invoice\/SL-B\d+/)
      .times(1000)
      .reply((uri) => {
        const invoice = uri.split("/").pop();
        counts.trackings[invoice] = (counts.trackings[invoice] || 0) + 1;
        return [200, { status: 200, tracking: [{ consignment_id: cidOf(invoice), tracking_type: 1, text: "Created", created_at: "2026-09-20T07:05:31.000000Z" }] }];
      });

  it("1. a worker killed with chunk 1's request in flight: worker B finishes the batch, every order has one shipment, no second create_order", async () => {
    const T0 = startClock();
    const orders = await inT(() => makeOrders(300));
    const batch = await inT(() => makeBatch(orders.map((o) => o._id), { chunkSize: 100 }));
    const firstOf = (chunk) => (body) => body.data?.[0]?.invoice === invoiceOf(chunk * 100);
    const sent = [];
    nock(ORIGIN).post(BULK, firstOf(0)).once().reply(bulkReply(undefined, sent));
    nock(ORIGIN).post(BULK, firstOf(2)).once().reply(bulkReply(undefined, sent));
    const held = nock(ORIGIN).post(BULK, firstOf(1)).once().reply(hang);
    let heldRequests = 0;
    held.on("request", () => { heldRequests += 1; });
    const counts = { status: {}, trackings: {} };
    statusByInvoice(counts);
    trackingsByInvoice(counts);

    await inT(() => enqueueBulkChunks(batch, 0));
    const workerA = startCourierWorker(KILLABLE);
    expect((await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 0))).state).toBe("completed");
    expect((await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 2))).state).toBe("completed");
    // Chunk 1: all 100 items sending, and the request has left
    await eventually(async () => {
      const b = await inT(() => CourierBatch.findById(batch._id).lean());
      expect(b.items.filter((i) => i.chunk === 1 && i.status === "sending")).toHaveLength(100);
      expect(heldRequests).toBe(1);
    }, { timeout: 15000 });

    await workerA.close(true);
    const workerB = env.track(startCourierWorker(KILLABLE));

    // B finds the stalled job (A's lock ran out) and re-runs it: nothing is pending, nothing is sent
    await eventually(async () => {
      const job = await courierQueue.getJob(bulkChunkJobId(batch._id, 0, 1));
      expect(await job.getState()).toBe("completed");
    }, { timeout: 15000 });
    expect(workerB).toBeTruthy();
    let mid = await inT(() => CourierBatch.findById(batch._id).lean());
    expect(mid.status).toBe("running");
    expect(mid.counts).toMatchObject({ booked: 200, pending: 100 });

    // The sending items' leases (bulk timeout + margin) have passed, so the sweep hands them to reconcile
    setClock(new Date(T0.getTime() + 70 * MIN));
    const out = await sweepReconcile({ now: new Date(T0.getTime() + 70 * MIN), redis: testRedis() });
    expect(out).toEqual({ result: "done", queued: 100 });

    await eventually(async () => {
      const b = await inT(() => CourierBatch.findById(batch._id).lean());
      expect(b.status).toBe("completed");
      expect(b.counts).toEqual({ booked: 300, failed: 0, skipped: 0, pending: 0, checking: 0 });
      expect(b.items.filter((i) => ["pending", "sending", "checking"].includes(i.status))).toHaveLength(0);
    }, { timeout: 20000 });

    const all = await inT(() => Shipment.find({}).lean());
    expect(all).toHaveLength(300);
    for (const order of orders) {
      const mine = all.filter((s) => String(s.order) === String(order._id) && s.status !== "failed");
      expect(mine).toHaveLength(1);
      expect(mine[0].status).toBe("booked");
    }
    // Chunk 1's shipments were adopted by invoice lookups, one each
    for (let i = 100; i < 200; i += 1) {
      expect(counts.status[invoiceOf(i)]).toBe(1);
      expect(counts.trackings[invoiceOf(i)]).toBe(1);
    }
    // Exactly three bulk requests ever left: chunk 0, chunk 2 and the held chunk 1. No create_order
    // for the sending items was repeated (a repeat would have found no interceptor).
    expect(sent).toHaveLength(200);
    expect(new Set(sent).size).toBe(200);
    expect(heldRequests).toBe(1);
    expect(unmatched).toEqual([]);
  });

  it("2. a sync job interrupted by a kill: the next scheduler run polls again, one status event", async () => {
    process.env.COURIER_HTTP_READ_TIMEOUT_MS = "3600000";
    const T0 = startClock();
    const [s] = await inT(() => makeBookedShipments(1, { nextPollAt: new Date(T0.getTime() - MIN) }));
    const STATUS = `/api/v1/status_by_cid/${s.consignmentId}`;
    let held = 0;
    nock(ORIGIN).get(STATUS).once().reply(hang).on("request", () => { held += 1; });
    const answered = nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("pending").body);
    const redis = testRedis();

    expect(await runPollScheduler({ now: T0, redis })).toMatchObject({ result: "done", queued: 1 });
    const jobId = syncJobId(s._id, T0);
    const workerA = startCourierWorker(KILLABLE);
    await eventually(async () => {
      expect(held).toBe(1);
      expect(await (await courierQueue.getJob(jobId)).getState()).toBe("active");
    }, { timeout: 15000 });
    await workerA.close(true);

    // B takes over the stalled job. The 60 s poll gap is still closed (A claimed the slot a moment
    // ago), so the re-run reads nothing and the shipment is unchanged.
    env.track(startCourierWorker(KILLABLE));
    await eventually(async () => {
      expect(await (await courierQueue.getJob(jobId)).getState()).toBe("completed");
    }, { timeout: 15000 });
    expect(await inT(() => Shipment.findById(s._id).lean())).toMatchObject({ status: "booked", providerStatus: "in_review" });
    expect(await inT(() => ShipmentEvent.countDocuments({ shipment: s._id, type: "status" }))).toBe(0);
    expect(answered.isDone()).toBe(false);

    // The claim (nextPollAt + 15 min) has passed: the next run queues the poll again
    const later = new Date(T0.getTime() + 16 * MIN);
    setClock(later);
    await redis.del(POLL_LOCK);
    expect(await runPollScheduler({ now: later, redis })).toMatchObject({ result: "done", queued: 1 });
    const second = await waitForJob(courierQueue, syncJobId(s._id, later));
    expect(second.state).toBe("completed");
    expect(second.job.returnvalue).toEqual({ result: "applied" });

    expect(answered.isDone()).toBe(true);
    expect(await inT(() => Shipment.findById(s._id).lean())).toMatchObject({ status: "in_transit", providerStatus: "pending" });
    expect(await inT(() => ShipmentEvent.countDocuments({ shipment: s._id, type: "status" }))).toBe(1);
    expect(unmatched).toEqual([]);
  });
});
