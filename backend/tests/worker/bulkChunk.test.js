// Bulk booking core (Sprint 4 Task 4): processBulkChunk books one chunk through the shared
// lock, settle and lease steps, records every order's result on the batch and publishes
// progress; reconcile results of bulk shipments flow back into the batch.
const nock = require("nock");
const mongoose = require("mongoose");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob, eventually } = require("../helpers/wait");
const { invoiceOf, makeOrders, makeBatch, bulkItem, bulkReply } = require("../helpers/bulk");
const { gate, hang } = require("../helpers/gate");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const shipmentService = require("../../src/service/couriers/shipment.service");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const { getProvider } = require("../../src/service/couriers/providers");
const { shipmentExists } = require("../../src/service/couriers/courierErrors");
const { courierQueue, bulkChunkJobId, enqueueBulkChunks } = require("../../src/queues/courier.queue");
const {
  startCourierWorker, processCourierJob, processReconcileJob, processBulkChunkJob,
} = require("../../src/workers/courier.worker");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const BULK = "/api/v1/create_order/bulk-order/extended";
const CREATE = "/api/v1/create_order";
const statusPath = (invoice) => `/api/v1/status_by_invoice/${invoice}`;
const trackingsPath = (invoice) => `/api/v1/trackings_by_invoice/${invoice}`;
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};
const ENV_KEYS = ["COURIER_HTTP_BULK_TIMEOUT_MS", "COURIER_RECONCILE_MAX_TRIES", "COURIER_BULK_CHUNK_SIZE", "TENANCY_MODE"];
const PHONE_SENTENCE = "The recipient phone format is invalid.";

describe("bulk-chunk job (processBulkChunk)", () => {
  const env = useWorkerEnv();
  let T;
  let B;
  let progress;
  const staff = new mongoose.Types.ObjectId();
  const inT = (fn) => runForTenant(T._id, fn);
  const run = (batch, chunk = 0, round = 0) => inT(() => bulk.processBulkChunk(batch._id, { chunk, round }));
  const loadBatch = (id) => inT(() => CourierBatch.findById(id).lean());
  const shipmentsOf = (orderId) => inT(() => Shipment.find({ order: orderId }).lean());
  const load = (id) => inT(() => Shipment.findById(id).lean());
  const allShipments = () => inT(() => Shipment.find({}).lean());
  const itemOf = (batch, orderId) => batch.items.find((i) => String(i.order) === String(orderId));
  const reconcileJobs = async () => (await courierQueue.getDelayed()).filter((j) => j.name === "reconcile");
  const counts = (batch) => ({ ...batch.counts });
  const ordersAndBatch = async (n, opts = {}) => {
    const orders = await inT(() => makeOrders(n));
    const batch = await inT(() => makeBatch(orders.map((o) => o._id), { createdBy: staff, ...opts }));
    return { orders, batch };
  };
  const noMatch = () => {
    const unmatched = [];
    const onNoMatch = (req) => unmatched.push(req.path);
    nock.emitter.on("no match", onNoMatch);
    cleanups.push(() => nock.emitter.removeListener("no match", onNoMatch));
    return unmatched;
  };
  const expectLeasesReleased = async () => {
    for (const s of await allShipments()) expect(s.reconcile.leaseUntil).toBeNull();
  };
  const cleanups = [];

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    T = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await settings.updateSection(T._id, "steadfast", {
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
      courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierBatch.init(), CourierIntegrationState.init()]);
    progress = jest.spyOn(courierEvents, "publishBatchProgress");
  });

  afterEach(() => {
    cleanups.splice(0).forEach((fn) => fn());
    nock.cleanAll();
    ENV_KEYS.forEach((k) => delete process.env[k]);
    jest.restoreAllMocks();
    // useWorkerEnv's console silencing must survive restoreAllMocks
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("1. a happy chunk of 3: one bulk call, booked bulk shipments, items and counts, one progress event", async () => {
    const { orders, batch } = await ordersAndBatch(3);
    // H4 locks nothing: orders are locked only when their chunk runs
    expect(await allShipments()).toHaveLength(0);
    const sent = [];
    const sf = nock(ORIGIN).post(BULK).reply(bulkReply(undefined, sent));

    const out = await run(batch);
    expect(out).toEqual({ result: "processed", booked: 3, failed: 0, skipped: 0, checking: 0 });
    expect(sf.isDone()).toBe(true);
    expect(sent).toEqual([invoiceOf(0), invoiceOf(1), invoiceOf(2)]);

    const after = await loadBatch(batch._id);
    for (const order of orders) {
      const [s, ...rest] = await shipmentsOf(order._id);
      expect(rest).toHaveLength(0);
      expect(s).toMatchObject({ status: "booked", source: "bulk", invoice: order.invoiceId, createdBy: staff });
      expect(String(s.batch)).toBe(String(batch._id));
      const o = await inT(() => Order.findById(order._id).lean());
      expect(o.courier.trackingId).toBe(s.trackingCode);
      expect(s.trackingCode).toMatch(/^TC\d+$/);
      expect(itemOf(after, order._id)).toMatchObject({ status: "booked", invoice: order.invoiceId, shipment: s._id, code: null });
      const events = await inT(() => ShipmentEvent.find({ shipment: s._id }).lean());
      expect(events.every((e) => e.source === "bulk")).toBe(true);
    }
    expect(counts(after)).toEqual({ booked: 3, failed: 0, skipped: 0, pending: 0, checking: 0 });
    expect(after.status).toBe("completed");
    expect(after.startedAt).toBeInstanceOf(Date);
    expect(after.finishedAt).toBeInstanceOf(Date);
    expect(progress).toHaveBeenCalledTimes(1);
    expect(courierEvents.batchProgressPayload(progress.mock.calls[0][0])).toEqual({
      batchId: String(batch._id),
      status: "completed",
      counts: { booked: 3, failed: 0, skipped: 0, pending: 0, checking: 0 },
    });
    await expectLeasesReleased();
  });

  it("2. mixed answer: success, error sentence, duplicate and left out", async () => {
    const { orders, batch } = await ordersAndBatch(4);
    const shapes = {
      [invoiceOf(0)]: bulkItem.success,
      [invoiceOf(1)]: bulkItem.error,
      [invoiceOf(2)]: bulkItem.duplicate,
    };
    nock(ORIGIN).post(BULK).reply(bulkReply((invoice) => (shapes[invoice] ? shapes[invoice](invoice) : null)));

    const out = await run(batch);
    expect(out).toEqual({ result: "processed", booked: 1, failed: 1, skipped: 0, checking: 2 });

    const after = await loadBatch(batch._id);
    expect(counts(after)).toEqual({ booked: 1, failed: 1, skipped: 0, pending: 0, checking: 2 });
    expect(after.status).toBe("completed_with_errors");
    expect(itemOf(after, orders[0]._id).status).toBe("booked");
    expect(itemOf(after, orders[1]._id)).toMatchObject({
      status: "failed", code: "COURIER_VALIDATION_FAILED", message: PHONE_SENTENCE,
    });
    // The duplicate's internal code never reaches the batch (it is shown to staff)
    expect(itemOf(after, orders[2]._id)).toMatchObject({ status: "checking", code: "COURIER_UNAVAILABLE" });
    expect(itemOf(after, orders[3]._id)).toMatchObject({ status: "checking", code: "COURIER_UNAVAILABLE" });

    const checking = [orders[2], orders[3]];
    const jobs = await reconcileJobs();
    expect(jobs).toHaveLength(2);
    for (const order of checking) {
      const [s] = await shipmentsOf(order._id);
      expect(s.status).toBe("unknown_booking");
      expect(jobs.map((j) => j.data.shipmentId)).toContain(String(s._id));
    }
    const [failed] = await shipmentsOf(orders[1]._id);
    expect(failed.status).toBe("failed");
    await expectLeasesReleased();
  });

  it("3. a chunk timeout: every shipment unknown_booking with its own reconcile job, no second send", async () => {
    process.env.COURIER_HTTP_BULK_TIMEOUT_MS = "100";
    const { orders, batch } = await ordersAndBatch(2);
    let calls = 0;
    const sf = nock(ORIGIN).post(BULK).times(2).reply(hang);
    sf.on("request", () => { calls += 1; });

    const out = await run(batch);
    expect(out).toEqual({ result: "processed", booked: 0, failed: 0, skipped: 0, checking: 2 });
    expect(calls).toBe(1);

    const jobs = await reconcileJobs();
    expect(jobs).toHaveLength(2);
    const after = await loadBatch(batch._id);
    for (const order of orders) {
      const [s] = await shipmentsOf(order._id);
      expect(s.status).toBe("unknown_booking");
      expect(s.reconcile.nextAt).toBeInstanceOf(Date);
      expect(jobs.map((j) => j.data.shipmentId)).toContain(String(s._id));
      expect(itemOf(after, order._id).status).toBe("checking");
    }
    expect(counts(after)).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 0, checking: 2 });
    expect(after.status).toBe("completed");
    await expectLeasesReleased();
  });

  it("4. an account stop before the send: no HTTP, no Shipment, every item failed, blocked", async () => {
    const { orders, batch } = await ordersAndBatch(2);
    await inT(() => CourierIntegrationState.create({ provider: "steadfast", authStatus: "failed" }));
    const unmatched = noMatch();

    const out = await run(batch);
    expect(out).toMatchObject({ result: "blocked", code: "COURIER_AUTH_FAILED", failed: 2 });
    expect(unmatched).toEqual([]);
    expect(await allShipments()).toHaveLength(0);
    const after = await loadBatch(batch._id);
    for (const order of orders) {
      expect(itemOf(after, order._id)).toMatchObject({ status: "failed", code: "COURIER_AUTH_FAILED", shipment: null });
    }
    expect(counts(after)).toEqual({ booked: 0, failed: 2, skipped: 0, pending: 0, checking: 0 });
    expect(after.status).toBe("completed_with_errors");
    expect(progress).toHaveBeenCalledTimes(1);
  });

  it("5. an account stop during the send (401): every locked shipment failed, no reconcile jobs", async () => {
    const { orders, batch } = await ordersAndBatch(2);
    nock(ORIGIN).post(BULK).reply(...reply("create_order.401"));

    const out = await run(batch);
    expect(out).toEqual({ result: "processed", booked: 0, failed: 2, skipped: 0, checking: 0 });
    const after = await loadBatch(batch._id);
    for (const order of orders) {
      const [s] = await shipmentsOf(order._id);
      expect(s).toMatchObject({ status: "failed", error: { code: "COURIER_AUTH_FAILED" } });
      expect(itemOf(after, order._id)).toMatchObject({ status: "failed", code: "COURIER_AUTH_FAILED", shipment: s._id });
    }
    expect(await reconcileJobs()).toHaveLength(0);
    expect(after.status).toBe("completed_with_errors");
    await expectLeasesReleased();
  });

  it("6. skips at chunk time never reach the bulk body", async () => {
    const { orders, batch } = await ordersAndBatch(4);
    // Booked singly after the batch was made
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    await inT(() => shipmentService.bookOne(orders[1]._id));
    nock.cleanAll();
    await inT(() => Order.updateOne({ _id: orders[2]._id }, { $set: { orderStatus: "Pending" } }));
    await inT(() => Order.updateOne({ _id: orders[3]._id }, { $set: { "shippingInfo.phone": "12345" } }));
    const sf = nock(ORIGIN)
      .post(BULK, (body) => body.data.length === 1 && body.data[0].invoice === invoiceOf(0))
      .reply(bulkReply());

    const out = await run(batch);
    expect(out).toEqual({ result: "processed", booked: 1, failed: 1, skipped: 2, checking: 0 });
    expect(sf.isDone()).toBe(true);
    const after = await loadBatch(batch._id);
    expect(itemOf(after, orders[0]._id).status).toBe("booked");
    expect(["SHIPMENT_EXISTS", "ALREADY_SHIPPED"]).toContain(itemOf(after, orders[1]._id).code);
    expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "skipped", shipment: null });
    expect(itemOf(after, orders[2]._id)).toMatchObject({ status: "skipped", code: "ORDER_STATUS" });
    expect(itemOf(after, orders[3]._id)).toMatchObject({ status: "failed", code: "COURIER_VALIDATION_FAILED" });
    expect(itemOf(after, orders[3]._id).message).toMatch(/phone/i);
    expect(await shipmentsOf(orders[1]._id)).toHaveLength(1);
    expect(await shipmentsOf(orders[2]._id)).toHaveLength(0);
    expect(await shipmentsOf(orders[3]._id)).toHaveLength(0);
    expect(counts(after)).toEqual({ booked: 1, failed: 1, skipped: 2, pending: 0, checking: 0 });
  });

  it("7. a retry item is sent with the same invoice and the same Shipment becomes booked", async () => {
    const [order] = await inT(() => makeOrders(1));
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    await expect(inT(() => shipmentService.bookOne(order._id))).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    nock.cleanAll();
    const [failed] = await shipmentsOf(order._id);
    expect(failed.status).toBe("failed");
    // The order's invoice was edited since: the stored one still wins
    await inT(() => Order.updateOne({ _id: order._id }, { $set: { invoiceId: "SL-EDITED" } }));
    const batch = await inT(() => makeBatch([order._id], { createdBy: staff, retryOf: { [order._id]: failed._id } }));
    const sent = [];
    nock(ORIGIN).post(BULK).reply(bulkReply(undefined, sent));

    const out = await run(batch);
    expect(out).toMatchObject({ result: "processed", booked: 1 });
    expect(sent).toEqual([failed.invoice]);
    const shipments = await shipmentsOf(order._id);
    expect(shipments).toHaveLength(1);
    expect(shipments[0]).toMatchObject({ _id: failed._id, status: "booked", invoice: failed.invoice });
    expect(String(shipments[0].batch)).toBe(String(batch._id));
    const after = await loadBatch(batch._id);
    expect(itemOf(after, order._id)).toMatchObject({ status: "booked", shipment: failed._id, invoice: failed.invoice });
    await expectLeasesReleased();
  });

  it("7b. a retry item whose shipment is no longer failed is skipped with SHIPMENT_EXISTS", async () => {
    const [order] = await inT(() => makeOrders(1));
    const batch = await inT(() => makeBatch([order._id], { retryOf: { [order._id]: new mongoose.Types.ObjectId() } }));
    const unmatched = noMatch();
    const out = await run(batch);
    expect(out).toMatchObject({ result: "processed", skipped: 1 });
    expect(unmatched).toEqual([]);
    expect(itemOf(await loadBatch(batch._id), order._id)).toMatchObject({ status: "skipped", code: "SHIPMENT_EXISTS" });
  });

  it("8. concurrency with single booking: one Shipment and one Steadfast parcel", async () => {
    const [order] = await inT(() => makeOrders(1));
    const batch = await inT(() => makeBatch([order._id], { createdBy: staff }));
    const created = [];
    nock(ORIGIN).post(CREATE).delay(200).reply((uri, body) => {
      created.push(body.invoice);
      return reply("create_order.success");
    });
    const sent = [];
    nock(ORIGIN).post(BULK).delay(200).reply(bulkReply(undefined, sent));

    const [single, chunk] = await Promise.allSettled([inT(() => shipmentService.bookOne(order._id)), run(batch)]);
    expect(chunk.status).toBe("fulfilled");
    expect(await shipmentsOf(order._id)).toHaveLength(1);
    expect(created.length + sent.length).toBe(1);
    const item = itemOf(await loadBatch(batch._id), order._id);
    if (single.status === "rejected") {
      expect(single.reason).toMatchObject({ statusCode: 409, code: "SHIPMENT_EXISTS" });
      expect(item.status).toBe("booked");
    } else {
      expect(item.status).toBe("skipped");
      expect(["SHIPMENT_EXISTS", "ALREADY_SHIPPED"]).toContain(item.code);
    }
  });

  it("9. the lease: a reconcile during an in-flight chunk is skipped with no status call", async () => {
    const [order] = await inT(() => makeOrders(1));
    const batch = await inT(() => makeBatch([order._id]));
    const inFlight = gate();
    nock(ORIGIN).post(BULK).reply(inFlight.reply(bulkReply()));
    const status = nock(ORIGIN).get(statusPath(invoiceOf(0))).reply(...reply("status_by_invoice"));

    const pending = run(batch);
    const s = await eventually(async () => {
      const [found] = await shipmentsOf(order._id);
      if (!found) throw new Error("not locked yet");
      return found;
    });
    const r = await inT(() => shipmentService.reconcile(s._id));
    expect(r).toMatchObject({ result: "skipped", leased: true });
    expect(status.isDone()).toBe(false);
    inFlight.open();
    expect((await pending).booked).toBe(1);
    await expectLeasesReleased();
  });

  it("10. a re-run of the same chunk sends nothing", async () => {
    const { batch } = await ordersAndBatch(2);
    let calls = 0;
    const sf = nock(ORIGIN).post(BULK).times(2).reply(bulkReply());
    sf.on("request", () => { calls += 1; });

    expect((await run(batch)).booked).toBe(2);
    const again = await run(batch);
    expect(again).toEqual({ result: "done", booked: 0, failed: 0, skipped: 0, checking: 0 });
    expect(calls).toBe(1);
    expect(await allShipments()).toHaveLength(2);
  });

  describe("11. reconcile feeds the batch", () => {
    it("an adopted checking item becomes booked, counts move and progress is published", async () => {
      const { orders, batch } = await ordersAndBatch(2);
      nock(ORIGIN).post(BULK).reply(bulkReply((invoice) => (invoice === invoiceOf(0) ? bulkItem.success(invoice) : null)));
      await run(batch);
      expect(counts(await loadBatch(batch._id))).toMatchObject({ booked: 1, checking: 1 });
      const [s] = await shipmentsOf(orders[1]._id);
      nock(ORIGIN).get(statusPath(invoiceOf(1))).reply(...reply("status_by_invoice"));
      nock(ORIGIN).get(trackingsPath(invoiceOf(1))).reply(...reply("trackings"));
      progress.mockClear();

      const out = await inT(() => processReconcileJob({ name: "reconcile", data: { shipmentId: String(s._id) } }));
      expect(out).toEqual({ result: "adopted" });
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "booked", code: null, message: null });
      expect(counts(after)).toEqual({ booked: 2, failed: 0, skipped: 0, pending: 0, checking: 0 });
      expect(after.status).toBe("completed");
      expect(progress).toHaveBeenCalledTimes(1);
      expect(courierEvents.batchProgressPayload(progress.mock.calls[0][0]).counts).toMatchObject({ booked: 2, checking: 0 });
    });

    it("a reconcile that exhausts and fails turns a completed batch into completed_with_errors", async () => {
      process.env.COURIER_HTTP_BULK_TIMEOUT_MS = "100";
      process.env.COURIER_RECONCILE_MAX_TRIES = "1";
      const { orders, batch } = await ordersAndBatch(1);
      nock(ORIGIN).post(BULK).reply(hang);
      await run(batch);
      expect((await loadBatch(batch._id)).status).toBe("completed");
      nock.cleanAll();
      const [s] = await shipmentsOf(orders[0]._id);
      nock(ORIGIN).get(statusPath(invoiceOf(0))).times(3).reply(503, { status: 503, message: "Service Unavailable" });
      progress.mockClear();

      const out = await inT(() => processReconcileJob({ name: "reconcile", data: { shipmentId: String(s._id) } }));
      expect(out).toEqual({ result: "failed" });
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "failed", code: "COURIER_UNCONFIRMED" });
      expect(counts(after)).toEqual({ booked: 0, failed: 1, skipped: 0, pending: 0, checking: 0 });
      expect(after.status).toBe("completed_with_errors");
      expect(progress).toHaveBeenCalledTimes(1);
    });

    it("a shipment the chunk could not settle stays sending; reconcile records it and finishes the batch", async () => {
      const { orders, batch } = await ordersAndBatch(2);
      nock(ORIGIN).post(BULK).reply(bulkReply());
      const real = shipmentService.settleResult;
      jest.spyOn(shipmentService, "settleResult")
        .mockImplementationOnce(async () => { throw new Error("write failed 01712345678"); })
        .mockImplementation(real);

      const out = await run(batch);
      expect(out).toMatchObject({ result: "processed", booked: 1 });
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/^\[Courier:bulk\] settle failed batch=\w+ shipment=\w+$/));
      let after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id).status).toBe("sending");
      expect(after).toMatchObject({ status: "running", counts: { pending: 1, booked: 1 } });
      await expectLeasesReleased();

      // The sweeper's reconcile adopts it by invoice
      const [s] = await shipmentsOf(orders[0]._id);
      expect(s.status).toBe("booking");
      nock(ORIGIN).get(statusPath(invoiceOf(0))).reply(...reply("status_by_invoice"));
      nock(ORIGIN).get(trackingsPath(invoiceOf(0))).reply(...reply("trackings"));
      expect(await inT(() => processReconcileJob({ data: { shipmentId: String(s._id) } }))).toEqual({ result: "adopted" });
      after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id).status).toBe("booked");
      expect(after).toMatchObject({ status: "completed", counts: { pending: 0, booked: 2 } });
    });

    it("a crash between the lock and pending -> sending: the re-run leaves it, reconcile corrects it to booked", async () => {
      const { orders, batch } = await ordersAndBatch(1);
      // What the chunk did before dying: the bulk lock, with no item record and no send
      const { shipment, lease } = await inT(async () => shipmentService.lockNew(
        await shipmentService.prepareBooking(orders[0]._id),
        { source: "bulk", batch: batch._id, leaseKind: "bulk" },
      ));
      await inT(() => shipmentService.releaseLease(shipment._id, lease));
      const unmatched = noMatch();

      // The order's shipment carries this batch: the run that locked it settles it (M8)
      expect(await run(batch)).toMatchObject({ result: "processed", skipped: 0 });
      expect(unmatched).toEqual([]);
      let after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "pending", shipment: null });
      expect(after).toMatchObject({ status: "running", counts: { pending: 1, skipped: 0, booked: 0 } });

      nock(ORIGIN).get(statusPath(invoiceOf(0))).reply(...reply("status_by_invoice"));
      nock(ORIGIN).get(trackingsPath(invoiceOf(0))).reply(...reply("trackings"));
      expect(await inT(() => processReconcileJob({ data: { shipmentId: String(shipment._id) } }))).toEqual({ result: "adopted" });
      after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "booked", shipment: shipment._id, invoice: invoiceOf(0), code: null });
      expect(counts(after)).toEqual({ booked: 1, failed: 0, skipped: 0, pending: 0, checking: 0 });
      expect(after.status).toBe("completed");
    });

    it("recordReconciled ignores a stalled or non-bulk shipment and never throws", async () => {
      const update = jest.spyOn(CourierBatch, "updateOne");
      await inT(() => bulk.recordReconciled({ _id: new mongoose.Types.ObjectId(), status: "booked", batch: null }));
      await inT(() => bulk.recordReconciled({ batch: new mongoose.Types.ObjectId(), status: "unknown_booking" }));
      expect(update).not.toHaveBeenCalled();
      update.mockRejectedValueOnce(new Error("db down"));
      const batchId = new mongoose.Types.ObjectId();
      await expect(inT(() => bulk.recordReconciled({ batch: batchId, order: batchId, status: "booked" }))).resolves.toBeUndefined();
      expect(console.warn).toHaveBeenCalledWith(`[Courier:bulk] batch update failed batch=${batchId}`);
    });
  });

  it("12. tenant isolation: a job with tenant B's id and A's batch is skipped and leaves it alone", async () => {
    const { batch } = await ordersAndBatch(1);
    const before = await loadBatch(batch._id);
    const jobId = bulkChunkJobId(batch._id, 0, 0);
    await runForTenant(B._id, () => courierQueue.add("bulk-chunk", { batchId: String(batch._id), chunk: 0, round: 0 }, { jobId }));
    const unmatched = noMatch();

    env.track(startCourierWorker());
    const { state, job } = await waitForJob(courierQueue, jobId);
    expect(state).toBe("completed");
    expect(job.data.tenantId).toBe(String(B._id));
    expect(job.returnvalue).toMatchObject({ result: "skipped" });
    expect(await loadBatch(batch._id)).toEqual(before);
    expect(unmatched).toEqual([]);
  });

  describe("13. enqueueing chunks", () => {
    it("job ids hold no ':' and a batch of 250 at chunk size 100 adds 3 jobs with ids only", async () => {
      expect(bulkChunkJobId("b1", 0, 2)).toBe("bulk-b1-0-2");
      expect(bulkChunkJobId("b1", 0, 2)).not.toContain(":");
      const ids = Array.from({ length: 250 }, () => new mongoose.Types.ObjectId());
      const batch = await inT(() => makeBatch(ids, { chunkSize: 100 }));
      expect(batch.chunks).toBe(3);

      await enqueueBulkChunks(batch, 0);
      for (const chunk of [0, 1, 2]) {
        const job = await courierQueue.getJob(`bulk-${batch._id}-0-${chunk}`);
        expect(job.name).toBe("bulk-chunk");
        expect(job.data).toEqual({ batchId: String(batch._id), chunk, round: 0, tenantId: String(T._id) });
      }
      expect(await courierQueue.getJobCountByTypes("waiting")).toBe(3);
    });

    it("an enqueue failure throws", async () => {
      const batch = await inT(() => makeBatch([new mongoose.Types.ObjectId()]));
      jest.spyOn(courierQueue, "add").mockRejectedValueOnce(new Error("redis down"));
      await expect(enqueueBulkChunks(batch, 0)).rejects.toThrow("redis down");
    });

    it("refuses a batch with no tenant", async () => {
      const batch = { _id: new mongoose.Types.ObjectId(), items: [{ chunk: 0, round: 0 }] };
      const add = jest.spyOn(courierQueue, "add");
      await expect(enqueueBulkChunks(batch, 0)).rejects.toThrow("Bulk chunks need a tenant");
      expect(add).not.toHaveBeenCalled();
    });

    it("the worker runs an enqueued chunk end to end", async () => {
      const { batch } = await ordersAndBatch(2);
      nock(ORIGIN).post(BULK).reply(bulkReply());
      await enqueueBulkChunks(batch, 0);
      env.track(startCourierWorker());
      const { state, job } = await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 0));
      expect(state).toBe("completed");
      expect(job.returnvalue).toEqual({ result: "processed", booked: 2, failed: 0, skipped: 0, checking: 0 });
      expect((await loadBatch(batch._id)).status).toBe("completed");
    });

    it("processBulkChunkJob passes the job's ids to the processor", async () => {
      const process = jest.fn().mockResolvedValue({ result: "done" });
      await processBulkChunkJob({ data: { batchId: "b1", chunk: 2, round: 1 } }, { process });
      expect(process).toHaveBeenCalledWith("b1", { chunk: 2, round: 1 });
    });

    it("a bulk-chunk job gets 3 attempts with exponential backoff, and other jobs stay at 1", async () => {
      const batch = await inT(() => makeBatch([new mongoose.Types.ObjectId()]));
      await enqueueBulkChunks(batch, 0);
      const job = await courierQueue.getJob(bulkChunkJobId(batch._id, 0, 0));
      expect(job.opts).toMatchObject({ attempts: 3, backoff: { type: "exponential" } });
      expect(courierQueue.defaultJobOptions).toMatchObject({ attempts: 1 });
    });

    it("a transient throw on attempt 1 is retried and attempt 2 completes the batch with no second send", async () => {
      const { batch } = await ordersAndBatch(2);
      const unmatched = noMatch();
      const sf = nock(ORIGIN).post(BULK).reply(bulkReply());
      const real = bulk.processBulkChunk;
      // Attempt 1 books the chunk, then the job dies (a lost connection after the send)
      jest.spyOn(bulk, "processBulkChunk").mockImplementationOnce(async (...args) => {
        await real(...args);
        throw new Error("transient");
      });
      await enqueueBulkChunks(batch, 0);
      env.track(startCourierWorker());
      const { state, job } = await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 0));
      expect(state).toBe("completed");
      expect(job.attemptsMade).toBe(2);
      expect(sf.isDone()).toBe(true);
      expect(unmatched).toEqual([]);
      const after = await loadBatch(batch._id);
      expect(after.status).toBe("completed");
      expect(counts(after)).toEqual({ booked: 2, failed: 0, skipped: 0, pending: 0, checking: 0 });
    });

    describe("the last attempt fails", () => {
      const finalJob = (batch, over = {}) => ({
        data: { batchId: String(batch._id), chunk: 0, round: 0 },
        attemptsMade: 2,
        opts: { attempts: 3 },
        ...over,
      });
      const boom = () => jest.fn().mockRejectedValue(new Error("secret-ish detail"));

      it("fails the pending items with a fixed message, finishes the batch and rethrows", async () => {
        const { orders, batch } = await ordersAndBatch(3);
        // An item a crashed attempt left in "sending" belongs to reconcile and must stay as it is
        await inT(() => bulk.recordItem(batch._id, orders[0]._id, { from: "pending", to: "sending" }));
        await expect(inT(() => processBulkChunkJob(finalJob(batch), { process: boom() }))).rejects.toThrow("secret-ish detail");

        const after = await loadBatch(batch._id);
        expect(itemOf(after, orders[0]._id).status).toBe("sending");
        for (const o of [orders[1], orders[2]]) {
          const item = itemOf(after, o._id);
          expect(item).toMatchObject({ status: "failed", code: "COURIER_UNAVAILABLE", message: "The booking stopped before this order was sent. Use Retry failed." });
          expect(JSON.stringify(item)).not.toContain("secret-ish");
        }
        expect(counts(after)).toEqual({ booked: 0, failed: 2, skipped: 0, pending: 1, checking: 0 });
        // The sending item still holds the batch open: reconcile settles it, then it finishes
        expect(["queued", "running"]).toContain(after.status);
        expect(await allShipments()).toHaveLength(0);
      });

      it("finishes the batch as completed_with_errors when nothing else is open, so Retry failed works", async () => {
        const { batch } = await ordersAndBatch(2);
        await expect(inT(() => processBulkChunkJob(finalJob(batch), { process: boom() }))).rejects.toThrow();
        const after = await loadBatch(batch._id);
        expect(after.status).toBe("completed_with_errors");
        expect(counts(after)).toEqual({ booked: 0, failed: 2, skipped: 0, pending: 0, checking: 0 });
        expect(progress).toHaveBeenCalled();
      });

      it("an earlier attempt does not fail anything", async () => {
        const { batch } = await ordersAndBatch(2);
        await expect(inT(() => processBulkChunkJob(finalJob(batch, { attemptsMade: 1 }), { process: boom() }))).rejects.toThrow();
        const after = await loadBatch(batch._id);
        expect(counts(after)).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 2, checking: 0 });
      });
    });

    it("chunkSize defaults to 100 and is clamped to 1-500", () => {
      expect(bulk.chunkSize()).toBe(100);
      process.env.COURIER_BULK_CHUNK_SIZE = "1000";
      expect(bulk.chunkSize()).toBe(500);
      process.env.COURIER_BULK_CHUNK_SIZE = "-5";
      expect(bulk.chunkSize()).toBe(1);
      process.env.COURIER_BULK_CHUNK_SIZE = "abc";
      expect(bulk.chunkSize()).toBe(100);
      process.env.COURIER_BULK_CHUNK_SIZE = "250";
      expect(bulk.chunkSize()).toBe(250);
    });
  });

  it("14. an unknown job name is still rejected", async () => {
    await expect(processCourierJob({ name: "bogus", data: {} })).rejects.toThrow("Unknown courier job bogus");
  });

  describe("recordItem (F3, F26)", () => {
    it("a list of from values moves the right counters: checking -> booked and sending -> failed", async () => {
      const [a, b] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
      const batch = await inT(() => makeBatch([a, b]));
      expect(await inT(() => bulk.recordItem(batch._id, a, { from: "pending", to: "checking" }))).toBe(true);
      expect(await inT(() => bulk.recordItem(batch._id, b, { from: "pending", to: "sending" }))).toBe(true);
      expect(counts(await loadBatch(batch._id))).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 1, checking: 1 });

      expect(await inT(() => bulk.recordItem(batch._id, a, { from: ["checking", "sending"], to: "booked" }))).toBe(true);
      expect(await inT(() => bulk.recordItem(batch._id, b, { from: ["checking", "sending"], to: "failed", code: "X", message: "m".repeat(600) }))).toBe(true);
      const after = await loadBatch(batch._id);
      expect(counts(after)).toEqual({ booked: 1, failed: 1, skipped: 0, pending: 0, checking: 0 });
      expect(itemOf(after, b).message).toHaveLength(500);
      expect(itemOf(after, b).code).toBe("X");
    });

    it("answers false when the guard matches nothing and changes no counter", async () => {
      const a = new mongoose.Types.ObjectId();
      const batch = await inT(() => makeBatch([a]));
      expect(await inT(() => bulk.recordItem(batch._id, a, { from: ["checking", "sending"], to: "booked" }))).toBe(false);
      expect(counts(await loadBatch(batch._id))).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 1, checking: 0 });
    });
  });

  describe("6b. per-item outcomes at lock time", () => {
    it("a deleted order is skipped NOT_FOUND and a lost lock race SHIPMENT_EXISTS", async () => {
      const { orders, batch } = await ordersAndBatch(3);
      await inT(() => Order.deleteOne({ _id: orders[0]._id }));
      const realLock = shipmentService.lockNew;
      jest.spyOn(shipmentService, "lockNew")
        .mockImplementationOnce(async () => { throw shipmentExists(new mongoose.Types.ObjectId(), "booking"); })
        .mockImplementation(realLock);
      const sf = nock(ORIGIN).post(BULK, (body) => body.data.length === 1 && body.data[0].invoice === invoiceOf(2)).reply(bulkReply());

      expect(await run(batch)).toEqual({ result: "processed", booked: 1, failed: 0, skipped: 2, checking: 0 });
      expect(sf.isDone()).toBe(true);
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "skipped", code: "NOT_FOUND" });
      expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "skipped", code: "SHIPMENT_EXISTS" });
      expect(itemOf(after, orders[2]._id).status).toBe("booked");
    });

    it("a bug for one order fails that item with fixed text and the rest of the chunk still books", async () => {
      const { orders, batch } = await ordersAndBatch(2);
      const realPrepare = shipmentService.prepareBooking;
      jest.spyOn(shipmentService, "prepareBooking")
        .mockImplementationOnce(async () => { throw new Error("boom 01712345678"); })
        .mockImplementation(realPrepare);
      nock(ORIGIN).post(BULK).reply(bulkReply());

      expect(await run(batch)).toMatchObject({ result: "processed", booked: 1, failed: 1 });
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "failed", code: "COURIER_UNAVAILABLE" });
      expect(JSON.stringify(after.items)).not.toContain("01712345678");
      expect(console.warn).toHaveBeenCalledWith(`[Courier:bulk] item lock failed batch=${batch._id} order=${orders[0]._id}`);
      expect(after.status).toBe("completed_with_errors");
    });

    it("a retry item whose order is no longer bookable is skipped; one with a bad phone fails", async () => {
      const orders = await inT(() => makeOrders(2));
      const failedFor = async (order) => {
        nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
        await expect(inT(() => shipmentService.bookOne(order._id))).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
        nock.cleanAll();
        return (await shipmentsOf(order._id))[0];
      };
      const f0 = await failedFor(orders[0]);
      const f1 = await failedFor(orders[1]);
      await inT(() => Order.updateOne({ _id: orders[0]._id }, { $set: { orderStatus: "Pending" } }));
      await inT(() => Order.updateOne({ _id: orders[1]._id }, { $set: { "shippingInfo.phone": "12345" } }));
      const batch = await inT(() => makeBatch(orders.map((o) => o._id), {
        retryOf: { [orders[0]._id]: f0._id, [orders[1]._id]: f1._id },
      }));
      const unmatched = noMatch();

      expect(await run(batch)).toEqual({ result: "processed", booked: 0, failed: 1, skipped: 1, checking: 0 });
      expect(unmatched).toEqual([]);
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "skipped", code: "ORDER_STATUS" });
      expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "failed", code: "COURIER_VALIDATION_FAILED" });
      expect((await load(f0._id)).status).toBe("failed");
      expect((await load(f1._id)).status).toBe("failed");
    });

    it("a coded send error: one throwing markFailed does not stop the others", async () => {
      const { orders, batch } = await ordersAndBatch(2);
      nock(ORIGIN).post(BULK).reply(...reply("create_order.401"));
      const realMark = shipmentService.markFailed;
      jest.spyOn(shipmentService, "markFailed")
        .mockImplementationOnce(async () => { throw new Error("write failed 01712345678"); })
        .mockImplementation(realMark);

      expect(await run(batch)).toMatchObject({ result: "processed", failed: 1 });
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id).status).toBe("sending");
      expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "failed", code: "COURIER_AUTH_FAILED" });
      const [first] = await shipmentsOf(orders[0]._id);
      expect(console.warn).toHaveBeenCalledWith(`[Courier:bulk] settle failed batch=${batch._id} shipment=${first._id}`);
      await expectLeasesReleased();
    });

    it("a mark that returns no shipment records the item failed with COURIER_UNAVAILABLE", async () => {
      const { orders, batch } = await ordersAndBatch(1);
      nock(ORIGIN).post(BULK).reply(...reply("create_order.401"));
      jest.spyOn(shipmentService, "markFailed").mockResolvedValueOnce(null);

      expect(await run(batch)).toMatchObject({ result: "processed", failed: 1 });
      expect(itemOf(await loadBatch(batch._id), orders[0]._id)).toMatchObject({
        status: "failed", code: "COURIER_UNAVAILABLE", message: "The booking result could not be saved.",
      });
      await expectLeasesReleased();
    });

    it("any other throw from the send makes every locked shipment unknown with a reconcile job", async () => {
      const { orders, batch } = await ordersAndBatch(2);
      jest.spyOn(getProvider("steadfast"), "bookMany").mockRejectedValueOnce(new Error("socket hang up"));

      expect(await run(batch)).toEqual({ result: "processed", booked: 0, failed: 0, skipped: 0, checking: 2 });
      const after = await loadBatch(batch._id);
      const jobs = await reconcileJobs();
      for (const order of orders) {
        const [s] = await shipmentsOf(order._id);
        expect(s).toMatchObject({ status: "unknown_booking", error: { code: "COURIER_UNAVAILABLE", message: "Booking result unknown" } });
        expect(jobs.map((j) => j.data.shipmentId)).toContain(String(s._id));
        expect(itemOf(after, order._id)).toMatchObject({ status: "checking", code: "COURIER_UNAVAILABLE" });
      }
      expect(after.status).toBe("completed");
      await expectLeasesReleased();
    });
  });

  describe("Sprint 6 Task 5: late bookings, the lease and stalled re-runs", () => {
    // The chunk's bulk lock on one order, then its lease handed back, as a run that died leaves it
    const lockedByBatch = async (order, batch) => {
      const { shipment, lease } = await inT(async () => shipmentService.lockNew(
        await shipmentService.prepareBooking(order._id),
        { source: "bulk", batch: batch._id, leaseKind: "bulk" },
      ));
      await inT(() => shipmentService.releaseLease(shipment._id, lease));
      return shipment;
    };
    const adopt = async (shipment, invoice) => {
      nock(ORIGIN).get(statusPath(invoice)).reply(...reply("status_by_invoice"));
      nock(ORIGIN).get(trackingsPath(invoice)).reply(...reply("trackings"));
      return inT(() => processReconcileJob({ data: { shipmentId: String(shipment._id) } }));
    };

    it("5. an item failed by failChunkPending follows its shipment when reconcile books it later", async () => {
      const { orders, batch } = await ordersAndBatch(1);
      const shipment = await lockedByBatch(orders[0], batch);
      await inT(() => bulk.failChunkPending(batch._id, { chunk: 0, round: 0 }));
      let after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "failed", shipment: null });
      expect(after).toMatchObject({ status: "completed_with_errors", counts: { failed: 1, booked: 0 } });
      progress.mockClear();

      expect(await adopt(shipment, invoiceOf(0))).toEqual({ result: "adopted" });
      after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({
        status: "booked", shipment: shipment._id, invoice: invoiceOf(0), code: null, message: null,
      });
      expect(counts(after)).toEqual({ booked: 1, failed: 0, skipped: 0, pending: 0, checking: 0 });
      expect(after.status).toBe("completed");
      expect(progress).toHaveBeenCalledTimes(1);
      expect(courierEvents.batchProgressPayload(progress.mock.calls[0][0]).counts).toMatchObject({ booked: 1, failed: 0 });
    });

    it("6. a failed item that names a different shipment is not moved", async () => {
      const { orders, batch } = await ordersAndBatch(1);
      const shipment = await lockedByBatch(orders[0], batch);
      const other = new mongoose.Types.ObjectId();
      await inT(() => bulk.recordItem(batch._id, orders[0]._id, { from: "pending", to: "failed", shipment: other }));
      progress.mockClear();

      expect(await adopt(shipment, invoiceOf(0))).toEqual({ result: "adopted" });
      const after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "failed", shipment: other });
      expect(counts(after)).toEqual({ booked: 0, failed: 1, skipped: 0, pending: 0, checking: 0 });
      expect(progress).not.toHaveBeenCalled();
    });

    it("7. M1: an unknown result is scheduled only after the chunk's leases are released", async () => {
      const { orders, batch } = await ordersAndBatch(2);
      nock(ORIGIN).post(BULK).reply(bulkReply((invoice) => (invoice === invoiceOf(0) ? bulkItem.success(invoice) : null)));
      const release = jest.spyOn(shipmentService, "releaseLease");
      const schedule = jest.spyOn(shipmentService, "scheduleSafely");

      expect(await run(batch)).toMatchObject({ result: "processed", booked: 1, checking: 1 });
      expect(schedule).toHaveBeenCalledTimes(1);
      const [unknown] = await shipmentsOf(orders[1]._id);
      expect(String(schedule.mock.calls[0][0]._id)).toBe(String(unknown._id));
      const releasedAt = release.mock.calls
        .map((c, i) => [String(c[0]), release.mock.invocationCallOrder[i]])
        .filter(([id]) => id === String(unknown._id))
        .map(([, order]) => order);
      expect(releasedAt.length).toBeGreaterThan(0);
      expect(Math.min(...releasedAt)).toBeLessThan(schedule.mock.invocationCallOrder[0]);
      expect((await reconcileJobs()).map((j) => j.data.shipmentId)).toEqual([String(unknown._id)]);

      // The first reconcile run finds the shipment free
      const out = await adopt(unknown, invoiceOf(1));
      expect(out).toEqual({ result: "adopted" });
      expect(itemOf(await loadBatch(batch._id), orders[1]._id).status).toBe("booked");
    });

    it("7b. M1: a send that throws schedules every unknown shipment after the release too", async () => {
      const { batch } = await ordersAndBatch(2);
      jest.spyOn(getProvider("steadfast"), "bookMany").mockRejectedValueOnce(new Error("socket hang up"));
      const release = jest.spyOn(shipmentService, "releaseLease");
      const schedule = jest.spyOn(shipmentService, "scheduleSafely");

      expect(await run(batch)).toMatchObject({ checking: 2 });
      expect(schedule).toHaveBeenCalledTimes(2);
      const lastRelease = Math.max(...release.mock.invocationCallOrder);
      for (const order of schedule.mock.invocationCallOrder) expect(order).toBeGreaterThan(lastRelease);
    });

    it("8. M7: the event write after lockNew throws: the item fails with its shipment, which reconcile later books", async () => {
      const { orders, batch } = await ordersAndBatch(1);
      jest.spyOn(ShipmentEvent, "create").mockRejectedValueOnce(new Error("write failed 01712345678"));
      const schedule = jest.spyOn(shipmentService, "scheduleSafely");
      const unmatched = noMatch();

      expect(await run(batch)).toMatchObject({ result: "processed", failed: 1 });
      expect(unmatched).toEqual([]);
      const [s] = await shipmentsOf(orders[0]._id);
      expect(s).toMatchObject({ status: "booking", reconcile: { leaseUntil: null } });
      let after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "failed", code: "COURIER_UNAVAILABLE", shipment: s._id });
      expect(JSON.stringify(after.items)).not.toContain("01712345678");
      // Reconcile is asked at once rather than waiting for the sweeper
      expect(schedule.mock.calls.map((c) => String(c[0]._id))).toEqual([String(s._id)]);

      expect(await adopt(s, invoiceOf(0))).toEqual({ result: "adopted" });
      after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "booked", shipment: s._id, code: null });
      expect(after).toMatchObject({ status: "completed", counts: { booked: 1, failed: 0 } });
    });

    it("8b. M7 on a retry item: the flipped shipment is named on the failed item", async () => {
      const [order] = await inT(() => makeOrders(1));
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
      await expect(inT(() => shipmentService.bookOne(order._id))).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
      nock.cleanAll();
      const [failed] = await shipmentsOf(order._id);
      const batch = await inT(() => makeBatch([order._id], { retryOf: { [order._id]: failed._id } }));
      jest.spyOn(ShipmentEvent, "create").mockRejectedValueOnce(new Error("write failed"));

      expect(await run(batch)).toMatchObject({ failed: 1 });
      expect(itemOf(await loadBatch(batch._id), order._id)).toMatchObject({ status: "failed", shipment: failed._id });
    });

    it("9. M8: run B meets the order locked by this batch's run A and touches nothing", async () => {
      const { orders, batch } = await ordersAndBatch(1);
      // Run A has locked the order and not yet claimed the item
      const { shipment, lease } = await inT(async () => shipmentService.lockNew(
        await shipmentService.prepareBooking(orders[0]._id),
        { source: "bulk", batch: batch._id, leaseKind: "bulk" },
      ));
      const unmatched = noMatch();

      expect(await run(batch)).toEqual({ result: "processed", booked: 0, failed: 0, skipped: 0, checking: 0 });
      expect(unmatched).toEqual([]);
      let after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "pending", code: null });
      expect(counts(after)).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 1, checking: 0 });

      // A's claim still wins, so A sends and settles it
      expect(await inT(() => bulk.recordItem(batch._id, orders[0]._id, { from: "pending", to: "sending", shipment: shipment._id }))).toBe(true);
      after = await loadBatch(batch._id);
      expect(itemOf(after, orders[0]._id).status).toBe("sending");
      expect((await load(shipment._id)).status).toBe("booking");
      await inT(() => shipmentService.releaseLease(shipment._id, lease));
    });

    it("9b. M8: the same holds for a lost lock race and for a retry item this batch already flipped", async () => {
      const orders = await inT(() => makeOrders(2));
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
      await expect(inT(() => shipmentService.bookOne(orders[1]._id))).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
      nock.cleanAll();
      const [failed] = await shipmentsOf(orders[1]._id);
      const batch = await inT(() => makeBatch(orders.map((o) => o._id), { retryOf: { [orders[1]._id]: failed._id } }));
      // Order 0: A's lock lands between B's check and B's own lock
      const realLock = shipmentService.lockNew;
      jest.spyOn(shipmentService, "lockNew").mockImplementationOnce(async (p, opts) => {
        await realLock(p, opts);
        return realLock(p, opts);
      });
      // Order 1: A already flipped the failed shipment for this batch
      await inT(() => Shipment.updateOne({ _id: failed._id }, { $set: { status: "booking", active: true, batch: batch._id } }));
      const unmatched = noMatch();

      expect(await run(batch)).toEqual({ result: "processed", booked: 0, failed: 0, skipped: 0, checking: 0 });
      expect(unmatched).toEqual([]);
      const after = await loadBatch(batch._id);
      for (const o of orders) expect(itemOf(after, o._id).status).toBe("pending");
    });

    it("a lost lock race with another batch's shipment is still SHIPMENT_EXISTS", async () => {
      const [order] = await inT(() => makeOrders(1));
      const other = await inT(() => makeBatch([order._id]));
      const batch = await inT(() => makeBatch([order._id]));
      const realLock = shipmentService.lockNew;
      jest.spyOn(shipmentService, "lockNew").mockImplementationOnce(async (p, opts) => {
        await realLock(p, { ...opts, batch: other._id });
        return realLock(p, opts);
      });
      expect(await run(batch)).toMatchObject({ skipped: 1 });
      expect(itemOf(await loadBatch(batch._id), order._id)).toMatchObject({ status: "skipped", code: "SHIPMENT_EXISTS" });
    });
  });

  it("a cancelled or missing batch is skipped", async () => {
    const { batch } = await ordersAndBatch(1);
    await inT(() => CourierBatch.updateOne({ _id: batch._id }, { $set: { status: "cancelled" } }));
    expect(await run(batch)).toMatchObject({ result: "skipped" });
    expect(await inT(() => bulk.processBulkChunk(new mongoose.Types.ObjectId(), { chunk: 0 }))).toMatchObject({ result: "skipped" });
    expect(await allShipments()).toHaveLength(0);
  });
});
