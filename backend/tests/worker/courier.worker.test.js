const fs = require("fs");
const path = require("path");
const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob } = require("../helpers/wait");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const { queuePrefix } = require("../../src/queues/prefix");
const {
  courierQueue, COURIER_QUEUE_NAME, RECONCILE_DELAYS_MIN, BLOCKED_DELAY_MIN,
  reconcileDelayMs, reconcileJobId, scheduleReconcile,
} = require("../../src/queues/courier.queue");
const { startCourierWorker, processCourierJob, processReconcileJob, bootCourierWorker } = require("../../src/workers/courier.worker");
const { customError } = require("../../src/lib/CustomError");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
const INVOICE = "SL-1A2B3C4D";
const STATUS = `/api/v1/status_by_invoice/${INVOICE}`;
const TRACKINGS = `/api/v1/trackings_by_invoice/${INVOICE}`;
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};

// The fixture order from sprint-02-tasks.md Global Constraints
const fixtureOrder = () => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: INVOICE,
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
});

describe("Courier worker (queue: courier)", () => {
  const env = useWorkerEnv();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const delayedFor = async (id) =>
    (await courierQueue.getDelayed()).filter((j) => j.data.shipmentId === String(id));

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
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
      courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  const cleanups = [];
  const afterThis = (fn) => cleanups.push(fn);
  afterEach(() => {
    cleanups.splice(0).forEach((fn) => fn());
    nock.cleanAll();
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
    delete process.env.COURIER_RECONCILE_MAX_TRIES;
    delete process.env.TENANCY_MODE;
    jest.restoreAllMocks();
    // useWorkerEnv's console silencing must survive restoreAllMocks
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  // A create_order timeout leaves a real unknown_booking (as shipmentReconcile.test.js builds it)
  const unknownBooking = async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    const order = await inA(() => Order.create(fixtureOrder()));
    nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
    const result = await inA(() => shipmentService.bookOne(order._id));
    expect(result.shipment.status).toBe("unknown_booking");
    nock.cleanAll();
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
    // The booking queued its first reconcile (shipmentNotify.test.js case 2). Each case here
    // drives its own jobs, so that one is removed and nextAt cleared again.
    expect(await delayedFor(result.shipment._id)).toHaveLength(1);
    await courierQueue.drain(true);
    await inA(() => Shipment.updateOne({ _id: result.shipment._id }, { $set: { "reconcile.nextAt": null } }));
    return result.shipment;
  };

  const bookedShipment = async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const { shipment } = await inA(() => shipmentService.bookOne(order._id));
    nock.cleanAll();
    return shipment;
  };

  // Enqueues a due-now job and returns its id; the worker is started afterwards so the
  // job cannot finish before scheduleReconcile has written nextAt.
  const enqueueNow = async (shipment, tenant = A) => {
    const at = new Date();
    const ok = await runForTenant(tenant._id, () => scheduleReconcile(shipment, { delayMs: 0, now: () => at }));
    expect(ok).toBe(true);
    return reconcileJobId(shipment._id, at);
  };
  const runJob = async (jobId) => {
    env.track(startCourierWorker());
    return waitForJob(courierQueue, jobId);
  };

  it("1. the queue retries by re-enqueue, not attempts, and uses the env prefix", () => {
    expect(COURIER_QUEUE_NAME).toBe("courier");
    expect(courierQueue.defaultJobOptions).toEqual({ attempts: 1, removeOnComplete: 1000, removeOnFail: 5000 });
    expect(courierQueue.opts.prefix).toBe(queuePrefix());
    expect(queuePrefix()).toBe("bull-test");
  });

  it("2. delays are 1/2/5/10 minutes and job ids hold no ':'", () => {
    expect(RECONCILE_DELAYS_MIN).toEqual([1, 2, 5, 10]);
    expect(BLOCKED_DELAY_MIN).toBe(10);
    expect([0, 1, 2, 3, 4, 5].map(reconcileDelayMs)).toEqual([60000, 120000, 300000, 600000, 600000, 600000]);
    const at = new Date("2026-12-24T10:00:30Z");
    const id = reconcileJobId("64b000000000000000000001", at);
    expect(id).toBe(`reconcile-64b000000000000000000001-${Math.floor(at.getTime() / 60000)}`);
    expect(id).not.toContain(":");
  });

  it("3. scheduleReconcile adds one delayed job with ids only and sets nextAt", async () => {
    const shipment = await unknownBooking();
    const at = new Date();
    const now = () => at;
    expect(await inA(() => scheduleReconcile(shipment, { now }))).toBe(true);

    const job = await courierQueue.getJob(reconcileJobId(shipment._id, new Date(at.getTime() + 60000)));
    expect(job.name).toBe("reconcile");
    expect(job.data).toEqual({ shipmentId: String(shipment._id), tenantId: String(A._id) });
    expect(job.opts.delay).toBe(60000);
    expect((await load(shipment._id)).reconcile.nextAt).toEqual(new Date(at.getTime() + 60000));

    expect(await inA(() => scheduleReconcile(shipment, { now }))).toBe(true);
    expect(await delayedFor(shipment._id)).toHaveLength(1);
  });

  it("4. a failed enqueue resolves false, warns with fixed text and leaves nextAt alone", async () => {
    const shipment = await unknownBooking();
    jest.spyOn(courierQueue, "add").mockRejectedValueOnce(new Error("redis down 01712345678"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await inA(() => scheduleReconcile(shipment))).toBe(false);
    expect(warn).toHaveBeenCalledWith(`[Courier:queue] reconcile enqueue failed shipment=${shipment._id}`);
    expect((await load(shipment._id)).reconcile.nextAt).toBeNull();
  });

  it("5. end to end: the worker adopts the parcel by invoice, with no create_order", async () => {
    const shipment = await unknownBooking();
    nock(ORIGIN).get(STATUS).reply(...reply("status_by_invoice"));
    nock(ORIGIN).get(TRACKINGS).reply(...reply("trackings"));
    const create = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));

    const { state, job } = await runJob(await enqueueNow(shipment));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "adopted" });
    expect(create.isDone()).toBe(false);
    const s = await load(shipment._id);
    // The fixture's provider status "pending" maps to in_transit (shipmentReconcile.test.js case 1)
    expect(s).toMatchObject({ status: "in_transit", consignmentId: "1424107", active: true });
    expect(s.reconcile.nextAt).toBeNull();
    expect(await delayedFor(shipment._id)).toHaveLength(0);
  });

  it("6. undetermined schedules the next check 2 minutes out (tries now 1)", async () => {
    const shipment = await unknownBooking();
    nock(ORIGIN).get(STATUS).times(3).reply(503, { status: 503, message: "Service Unavailable" });
    const before = Date.now();

    const { state, job } = await runJob(await enqueueNow(shipment));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "undetermined" });
    const next = await delayedFor(shipment._id);
    expect(next).toHaveLength(1);
    expect(next[0].opts.delay).toBe(120000);
    expect(next[0].id).not.toContain(":");
    const s = await load(shipment._id);
    expect(s.reconcile.tries).toBe(1);
    expect(s.reconcile.nextAt.getTime()).toBeGreaterThanOrEqual(before + 120000);
  });

  it("7. not found plus a re-send timeout is retried_unknown with a follow-up job", async () => {
    const shipment = await unknownBooking();
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
    nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));

    const { state, job } = await runJob(await enqueueNow(shipment));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "retried_unknown" });
    const next = await delayedFor(shipment._id);
    expect(next).toHaveLength(1);
    expect(next[0].opts.delay).toBe(120000);
  });

  it("7b. not found while booking writes are off waits the 10-minute blocked delay, no try spent", async () => {
    const shipment = await unknownBooking();
    await settings.updateSection(A._id, "steadfast", { bookingEnabled: false }, { allowReadOnly: true });
    settings.clearSettingsCache();
    nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
    const create = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));

    const { state, job } = await runJob(await enqueueNow(shipment));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "undetermined" });
    expect(create.isDone()).toBe(false);
    const next = await delayedFor(shipment._id);
    expect(next).toHaveLength(1);
    expect(next[0].opts.delay).toBe(600000);
    expect((await load(shipment._id)).reconcile.tries).toBe(0);
  });

  describe("8. terminal results enqueue nothing", () => {
    it("retried_booked (not found, re-send booked)", async () => {
      const shipment = await unknownBooking();
      nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const { job } = await runJob(await enqueueNow(shipment));
      expect(job.returnvalue).toEqual({ result: "retried_booked" });
      expect(await delayedFor(shipment._id)).toHaveLength(0);
      expect(await load(shipment._id)).toMatchObject({ status: "booked", consignmentId: "1424107", reconcile: { nextAt: null } });
    });

    it("failed after exhaustion", async () => {
      process.env.COURIER_RECONCILE_MAX_TRIES = "1";
      const shipment = await unknownBooking();
      nock(ORIGIN).get(STATUS).times(3).reply(503, { status: 503, message: "Service Unavailable" });
      const { job } = await runJob(await enqueueNow(shipment));
      expect(job.returnvalue).toEqual({ result: "failed" });
      expect(await delayedFor(shipment._id)).toHaveLength(0);
      expect(await load(shipment._id)).toMatchObject({ status: "failed", reconcile: { nextAt: null } });
    });

    it("skipped (a booked shipment)", async () => {
      const shipment = await bookedShipment();
      const { job } = await runJob(await enqueueNow(shipment));
      expect(job.returnvalue).toEqual({ result: "skipped" });
      expect(await delayedFor(shipment._id)).toHaveLength(0);
      expect((await load(shipment._id)).reconcile.nextAt).toBeNull();
    });

    it("a lease-skipped run leaves nextAt to the run holding the lease (I1)", async () => {
      const shipment = await unknownBooking();
      const due = new Date(Date.now() + 120000);
      await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { "reconcile.nextAt": due } }));
      const schedule = jest.fn();
      const out = await inA(() => processReconcileJob(
        { name: "reconcile", data: { shipmentId: String(shipment._id) } },
        { reconcile: async () => ({ result: "skipped", leased: true, shipment }), schedule },
      ));
      expect(out).toEqual({ result: "skipped", leased: true });
      expect(schedule).not.toHaveBeenCalled();
      expect((await load(shipment._id)).reconcile.nextAt).toEqual(due);
    });

    it("stalled clears nextAt and schedules nothing", async () => {
      const shipment = await unknownBooking();
      await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { "reconcile.nextAt": new Date() } }));
      const schedule = jest.fn();
      const out = await inA(() => processReconcileJob(
        { name: "reconcile", data: { shipmentId: String(shipment._id) } },
        { reconcile: async () => ({ result: "stalled", shipment }), schedule },
      ));
      expect(out).toEqual({ result: "stalled" });
      expect(schedule).not.toHaveBeenCalled();
      expect((await load(shipment._id)).reconcile.nextAt).toBeNull();
      expect(await delayedFor(shipment._id)).toHaveLength(0);
    });
  });

  it("9. a paused store defers 10 minutes with no HTTP and the shipment unchanged", async () => {
    const shipment = await unknownBooking();
    const unmatched = [];
    const onNoMatch = (req) => unmatched.push(req.path);
    nock.emitter.on("no match", onNoMatch);
    afterThis(() => nock.emitter.removeListener("no match", onNoMatch));
    await inA(() => CourierIntegrationState.create({ provider: "steadfast", authStatus: "failed" }));

    const { state, job } = await runJob(await enqueueNow(shipment));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "deferred", code: "COURIER_AUTH_FAILED" });
    // net connect is off, so any Steadfast call would have hit no interceptor
    expect(unmatched).toEqual([]);
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "unknown_booking", reconcile: { tries: 0 } });
    const next = await delayedFor(shipment._id);
    expect(next).toHaveLength(1);
    expect(next[0].opts.delay).toBe(600000);
  });

  it("10. a non-courier throw fails the job and enqueues nothing", async () => {
    const shipment = await unknownBooking();
    jest.spyOn(shipmentService, "reconcile").mockRejectedValue(new Error("bug"));
    const { state, job } = await runJob(await enqueueNow(shipment));
    expect(state).toBe("failed");
    expect(job.failedReason).toBe("bug");
    expect(await delayedFor(shipment._id)).toHaveLength(0);
  });

  describe("11. tenant scoping", () => {
    it("a job for tenant B with A's shipment id is skipped and leaves A's shipment alone", async () => {
      const shipment = await unknownBooking();
      const before = await load(shipment._id);
      const jobId = await enqueueNow({ _id: shipment._id }, B);
      const { job } = await runJob(jobId);
      expect(job.data.tenantId).toBe(String(B._id));
      expect(job.returnvalue).toEqual({ result: "skipped" });
      expect(await load(shipment._id)).toEqual(before);
    });

    it("in strict mode a job without tenantId fails", async () => {
      process.env.TENANCY_MODE = "strict";
      const job = await courierQueue.add("reconcile", { shipmentId: "64b000000000000000000001" }, { jobId: "reconcile-no-tenant" });
      expect(job.data).toEqual({ shipmentId: "64b000000000000000000001" });
      const { state, job: done } = await runJob(job.id);
      expect(state).toBe("failed");
      expect(done.failedReason).toMatch(/has no tenantId/);
    });
  });

  it("9b. a coded error for a shipment that is gone defers without enqueueing anything", async () => {
    const gone = { _id: new (require("mongoose").Types.ObjectId)() };
    const schedule = jest.fn();
    const reconcile = jest.fn().mockRejectedValue(new customError("paused", 422, "COURIER_PAUSED"));
    const out = await inA(() => processReconcileJob({ data: { shipmentId: String(gone._id) } }, { reconcile, schedule }));
    expect(out).toEqual({ result: "deferred", code: "COURIER_PAUSED" });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("3b. scheduleReconcile without options or a tenant uses the first delay and runs bare", async () => {
    const shipment = { _id: new (require("mongoose").Types.ObjectId)() };
    expect(await scheduleReconcile(shipment)).toBe(true);
    const [job] = await delayedFor(shipment._id);
    expect(job.opts.delay).toBe(60000);
    await courierQueue.drain(true);
  });

  describe("14. boot sequence", () => {
    const deps = (over = {}) => ({
      connectDb: jest.fn().mockResolvedValue(),
      startListener: jest.fn().mockResolvedValue(),
      startWorker: jest.fn(() => ({ close: jest.fn().mockResolvedValue() })),
      registerShutdown: jest.fn(),
      exit: jest.fn(),
      ...over,
    });

    it("connects, starts the listener and the worker, and closes the worker on shutdown", async () => {
      const d = deps();
      await bootCourierWorker(d);
      expect(d.startListener).toHaveBeenCalledTimes(1);
      expect(d.startWorker).toHaveBeenCalledTimes(1);
      const [name, close] = d.registerShutdown.mock.calls[0];
      expect(name).toBe("courier-worker");
      await close();
      expect(d.startWorker.mock.results[0].value.close).toHaveBeenCalledTimes(1);
      expect(d.exit).not.toHaveBeenCalled();
    });

    it("a failing settings listener is logged and does not stop the worker", async () => {
      const d = deps({ startListener: jest.fn().mockRejectedValue(new Error("listener down")) });
      await bootCourierWorker(d);
      await new Promise((resolve) => setImmediate(resolve));
      expect(console.error).toHaveBeenCalledWith("[Courier:worker] settings invalidation listener failed");
      expect(JSON.stringify(console.error.mock.calls)).not.toContain("listener down");
      expect(d.startWorker).toHaveBeenCalledTimes(1);
    });

    it("a database failure logs and exits with 1 without starting a worker", async () => {
      const d = deps({ connectDb: jest.fn().mockRejectedValue(new Error("no db")) });
      await bootCourierWorker(d);
      expect(console.error).toHaveBeenCalledWith("❌ Courier Worker DB connection failed");
      expect(JSON.stringify(console.error.mock.calls)).not.toContain("no db");
      expect(d.exit).toHaveBeenCalledWith(1);
      expect(d.startWorker).not.toHaveBeenCalled();
    });
  });

  it("12. an unknown job name is rejected", async () => {
    await expect(processCourierJob({ name: "bogus", data: {} })).rejects.toThrow("Unknown courier job bogus");
  });

  it("13. package.json runs the courier worker on its own and in worker:all", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../../package.json"), "utf8"));
    expect(pkg.scripts["worker:courier"]).toBe("node src/workers/courier.worker.js");
    expect(pkg.scripts["worker:all"]).toContain("src/workers/courier.worker.js");
    expect(pkg.scripts["worker:all"]).toMatch(/--names \S*courier/);
  });
});
