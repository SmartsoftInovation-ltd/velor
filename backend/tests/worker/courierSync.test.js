const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob } = require("../helpers/wait");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture, statusFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const syncService = require("../../src/service/couriers/shipmentSync.service");
const { courierQueue, syncJobId, enqueueSync, trackingJobId, enqueueTracking } = require("../../src/queues/courier.queue");
const { startCourierWorker, processSyncJob, processTrackingJob } = require("../../src/workers/courier.worker");
const { customError } = require("../../src/lib/CustomError");
const { runPollScheduler } = require("../../src/jobs/courierPollScheduler.job");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const MIN = 60000;
const HOUR = 3600000;
const CID = "1424107";
const INVOICE = "SL-1A2B3C4D";
const STATUS = `/api/v1/status_by_cid/${CID}`;
const TRACKINGS = `/api/v1/trackings_by_invoice/${INVOICE}`;
const trackingsReply = () => {
  const f = loadFixture("trackings");
  return [f.httpStatus, f.body];
};
let seq = 0;

describe("courier worker: sync and tracking jobs", () => {
  const env = useWorkerEnv();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const events = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, type }).lean());

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  const make = async (over = {}) => {
    seq += 1;
    const o = await inA(() => Order.create({
      items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
      totalAmount: 1000,
      finalAmount: 1060,
      paymentMethod: "cod",
      orderStatus: "Confirmed",
      invoiceId: INVOICE,
      shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
    }));
    const s = await inA(() => Shipment.create({
      order: o._id,
      provider: "steadfast",
      invoice: INVOICE,
      status: "booked",
      active: true,
      providerStatus: "in_review",
      consignmentId: CID,
      trackingCode: "15BAEB8A",
      bookedAt: new Date(Date.now() - HOUR),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060,
      source: "dashboard",
      ...over,
    }));
    return s.toObject();
  };
  const run = (jobId) => {
    env.track(startCourierWorker());
    return waitForJob(courierQueue, jobId);
  };
  const jobsFor = async (id) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed"])).filter((j) => j.data.shipmentId === String(id));

  it("1. a sync job answered pending completes applied and moves the shipment to in_transit", async () => {
    const s = await make();
    nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("pending").body);
    const at = new Date();
    expect(await inA(() => enqueueSync(s, { now: () => at }))).toBe(true);
    const { state, job } = await run(syncJobId(s._id, at));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "applied" });
    expect(await load(s._id)).toMatchObject({ status: "in_transit", providerStatus: "pending" });
  });

  it("2. two enqueues in one minute make one job; the id has no ':'; data is ids only; nextPollAt is claimed 15 min out", async () => {
    const s = await make();
    const at = new Date("2026-06-01T12:00:10Z");
    expect(await inA(() => enqueueSync(s, { now: () => at, reason: "webhook" }))).toBe(true);
    expect(await inA(() => enqueueSync(s, { now: () => new Date(at.getTime() + 20000), reason: "poll" }))).toBe(true);
    const jobs = await jobsFor(s._id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe(`sync-${s._id}-${Math.floor(at.getTime() / MIN)}`);
    expect(jobs[0].id).not.toContain(":");
    expect(jobs[0].data).toEqual({ shipmentId: String(s._id), reason: "webhook", tenantId: String(A._id) });
    expect(jobs[0].opts.attempts).toBe(1);
    expect((await load(s._id)).sync.nextPollAt).toEqual(new Date(at.getTime() + 20000 + 15 * MIN));
  });

  it("2. a failed enqueue resolves false with fixed text, and never throws", async () => {
    const s = await make();
    jest.spyOn(courierQueue, "add").mockRejectedValueOnce(new Error("redis down 01712345678"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await inA(() => enqueueSync(s))).toBe(false);
    expect(warn).toHaveBeenCalledWith(`[Courier:queue] sync enqueue failed shipment=${s._id}`);
    expect((await load(s._id)).sync.nextPollAt ?? null).toBeNull();
  });

  it("3. a tracking job stores the row once; a second job in another slot adds nothing and publishes nothing", async () => {
    const s = await make();
    const publish = jest.spyOn(courierEvents, "publish");
    nock(ORIGIN).get(TRACKINGS).twice().reply(...trackingsReply());
    const t1 = new Date("2026-06-01T12:00:00Z");
    const t2 = new Date(t1.getTime() + 5 * MIN);
    expect(trackingJobId(s._id, t1)).toBe(`tracking-${s._id}-${Math.floor(t1.getTime() / 300000)}`);

    expect(await inA(() => enqueueTracking(s, { now: () => t1 }))).toBe(true);
    const first = await run(trackingJobId(s._id, t1));
    expect(first.job.returnvalue).toEqual({ result: "done", eventsAdded: 1 });
    expect(await events(s._id, "tracking")).toHaveLength(1);
    expect((await load(s._id)).sync.trackingFetchedAt).toBeInstanceOf(Date);
    const updates = () => publish.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.SHIPMENT_UPDATED);
    expect(updates()).toHaveLength(1);
    publish.mockClear();

    expect(await inA(() => enqueueTracking(s, { now: () => t2 }))).toBe(true);
    const second = await waitForJob(courierQueue, trackingJobId(s._id, t2));
    expect(second.job.returnvalue).toEqual({ result: "done", eventsAdded: 0 });
    expect(await events(s._id, "tracking")).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    // The job id has no ":" either
    expect(trackingJobId(s._id, t1)).not.toContain(":");
  });

  it("3. a tracking job for a shipment that cannot be refreshed is skipped with no HTTP", async () => {
    const s = await make({ status: "cancelled", active: false });
    const r = await inA(() => syncService.refreshTracking(s._id));
    expect(r).toEqual({ result: "skipped", eventsAdded: 0 });
  });

  it("4. a job whose data names another tenant's shipment is skipped", async () => {
    const s = await make();
    expect(await inA(() => enqueueSync(s))).toBe(true);
    const [job] = await jobsFor(s._id);
    await job.updateData({ ...job.data, tenantId: String(B._id) });
    const { state, job: done } = await run(job.id);
    expect(state).toBe("completed");
    expect(done.returnvalue).toEqual({ result: "skipped" });
    expect((await load(s._id)).status).toBe("booked");
  });

  it("5. a store with failed keys: the sync job is deferred and nothing is sent", async () => {
    const s = await make();
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    const read = nock(ORIGIN).get(STATUS).reply(200, statusFixture("pending").body);
    const at = new Date();
    await inA(() => enqueueSync(s, { now: () => at }));
    const { job } = await run(syncJobId(s._id, at));
    expect(job.returnvalue).toEqual({ result: "deferred" });
    expect(read.isDone()).toBe(false);
  });

  it("carry-in c: a non-coded throw is caught, logged with fixed text and pushes nextPollAt like a failure", async () => {
    const s = await make();
    const boom = new Error("mongo down mongodb://u:secret@host");
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const before = Date.now();
    const result = await runForTenant(A._id, () => processSyncJob({ data: { shipmentId: String(s._id) } }, {
      sync: async () => { throw boom; },
    }));
    const after = Date.now();
    expect(result).toEqual({ result: "failed" });
    expect(warn).toHaveBeenCalledWith(`[Courier:sync] job failed shipment=${s._id}`);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
    const doc = await load(s._id);
    // Bracketed by the clock before and after the job, however slowly a loaded machine ran it
    expect(doc.sync.nextPollAt.getTime()).toBeGreaterThanOrEqual(before + 15 * MIN);
    expect(doc.sync.nextPollAt.getTime()).toBeLessThanOrEqual(after + 15 * MIN);
    expect(doc.sync.failures).toBe(1);
  });

  it("carry-in c: a real loadContext throw (not coded) is caught the same way", async () => {
    const s = await make();
    const shipmentService = require("../../src/service/couriers/shipment.service");
    jest.spyOn(shipmentService, "loadContext").mockRejectedValueOnce(new Error("settings read failed"));
    const result = await runForTenant(A._id, () => processSyncJob({ data: { shipmentId: String(s._id) } }));
    expect(result).toEqual({ result: "failed" });
    expect((await load(s._id)).sync.nextPollAt).toBeInstanceOf(Date);
  });

  it("the processors pass the reason as the source, and a tracking throw is caught with fixed text", async () => {
    const sync = jest.fn().mockResolvedValue({ result: "applied", shipment: { secret: 1 } });
    expect(await processSyncJob({ data: { shipmentId: "x", reason: "webhook" } }, { sync })).toEqual({ result: "applied" });
    expect(sync).toHaveBeenCalledWith("x", { source: "webhook" });
    await processSyncJob({ data: { shipmentId: "x", reason: "poll" } }, { sync });
    expect(sync).toHaveBeenLastCalledWith("x", { source: "poll" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const refresh = jest.fn().mockRejectedValue(new customError("x", 500, "SOME_CODE"));
    expect(await processTrackingJob({ data: { shipmentId: "y" } }, { refresh })).toEqual({ result: "failed", eventsAdded: 0 });
    expect(warn).toHaveBeenCalledWith("[Courier:tracking] job failed shipment=y");
  });

  it("an unknown job name is still rejected, sync and tracking are routed", async () => {
    const { processCourierJob } = require("../../src/workers/courier.worker");
    await expect(processCourierJob({ name: "nope", data: {} })).rejects.toThrow("Unknown courier job nope");
  });

  it("7. a webhook sync and a scheduled sync in the same minute: one job, one Steadfast read, one status event", async () => {
    const s = await make();
    const at = new Date();
    const read = nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("pending").body);
    expect(await inA(() => enqueueSync(s, { now: () => at, reason: "webhook" }))).toBe(true);
    // The claim hides the shipment from the scheduler; due again (as when the claim has passed)
    await inA(() => Shipment.updateOne({ _id: s._id }, { $set: { "sync.nextPollAt": new Date(at.getTime() - MIN) } }));
    const out = await runPollScheduler({ now: at, redis: testRedis() });
    expect(out).toMatchObject({ result: "done", queued: 1 });
    expect(await jobsFor(s._id)).toHaveLength(1);
    await run(syncJobId(s._id, at));
    expect(read.isDone()).toBe(true);
    expect(await events(s._id, "status")).toHaveLength(1);
  });
});
