// Bulk booking API (Sprint 4 Task 5): H4 starts a batch (202 at once), H5 reads its progress
// with the per-item failures, H6 re-queues only the failed items. NFR-3 is proven against the
// stub: 500 orders complete in under 2 minutes.
const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { eventually, waitForJob } = require("../helpers/wait");
const { invoiceOf, bulkOrder, makeOrders, makeBatch, bulkItem, bulkReply } = require("../helpers/bulk");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierReturn = require("../../src/models/courierReturn.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { courierQueue, bulkChunkJobId } = require("../../src/queues/courier.queue");
const { auditQueue } = require("../../src/queues/audit.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const BULK = "/api/v1/create_order/bulk-order/extended";
const CREATE = "/api/v1/create_order";
const PHONE_SENTENCE = "The recipient phone format is invalid.";
const BATCH_KEYS = ["id", "provider", "status", "total", "round", "counts", "failed", "skipped", "checking", "startedAt", "finishedAt", "createdAt"].sort();
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};

describe("bulk booking API (H4, H5, H6)", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  let progress;
  const workers = [];
  const unmatched = [];
  // Steadfast requests nock could not answer (our own API calls to the app are let through)
  const onNoMatch = (req) => {
    if (!String(req.path).startsWith("/api/v1/shipments")) unmatched.push(req.path);
  };
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const ids = (docs) => docs.map((d) => String(d._id ?? d));
  const startBulk = (orderIds, token) => asA(token).post("/shipments/bulk").send({ orderIds: ids(orderIds) });
  const getBatch = (batchId, token) => asA(token).get(`/shipments/batches/${batchId}`);
  const retryFailed = (batchId, token) => asA(token).post(`/shipments/batches/${batchId}/retry-failed`).send();
  const loadBatch = (id) => inA(() => CourierBatch.findById(id).lean());
  const batchesIn = (inT) => inT(() => CourierBatch.find({}).lean());
  const shipmentsIn = (inT) => inT(() => Shipment.find({}).lean());
  const shipmentsOf = (orderId) => inA(() => Shipment.find({ order: orderId }).lean());
  const itemOf = (batch, orderId) => batch.items.find((i) => String(i.order) === String(orderId));
  const runWorker = () => {
    const w = startCourierWorker();
    workers.push(w);
    return w;
  };
  const waitDone = (batchId, timeout = 25000) =>
    eventually(async () => {
      const b = await loadBatch(batchId);
      if (["queued", "running"].includes(b.status)) throw new Error(`batch is ${b.status}`);
      return b;
    }, { timeout, interval: 50 });
  const newOrder = (i, over) => inA(() => Order.create(bulkOrder(i, over)));
  const reconcileJobs = async () => (await courierQueue.getDelayed()).filter((j) => j.name === "reconcile");
  const chunkJobs = async () =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"])).filter((j) => j.name === "bulk-chunk");
  const auditJobs = async () => (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
    .filter((j) => j.data.entity?.type === "courier-batch");

  const connect = async (tenant, extra = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
      courierV2: true,
      ...extra,
    });
    settings.clearSettingsCache();
  };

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
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    unmatched.splice(0);
    progress = jest.spyOn(courierEvents, "publishBatchProgress");
  });
  afterEach(async () => {
    await Promise.all(workers.splice(0).map((w) => w.close()));
    nock.cleanAll();
    progress.mockRestore();
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("1. H4 with 3 eligible orders answers 202 at once, queues one chunk of ids and calls nobody", async () => {
    const orders = await inA(() => makeOrders(3));
    const res = await startBulk(orders);
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ batchId: expect.any(String), total: 3, accepted: 3, skipped: [], round: 0 });

    const { batchId } = res.body.data;
    const jobs = await chunkJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe(bulkChunkJobId(batchId, 0, 0));
    expect(jobs[0].data).toEqual({ batchId, chunk: 0, round: 0, tenantId: String(A._id) });

    const batch = await loadBatch(batchId);
    expect(batch.status).toBe("queued");
    expect(batch.items.map((i) => i.status)).toEqual(["pending", "pending", "pending"]);
    expect(batch.items.map((i) => String(i.order))).toEqual(ids(orders));
    expect(batch.counts).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 3, checking: 0 });
    expect(batch).toMatchObject({ total: 3, round: 0, chunks: 1, chunkSize: 100, provider: "steadfast" });
    expect(String(batch.createdBy)).toBe(String(ownerA._id));
    // Orders are locked when their chunk runs, never at H4
    expect(await shipmentsIn(inA)).toEqual([]);
    expect(unmatched).toEqual([]);

    await eventually(async () => {
      const audit = await auditJobs();
      expect(audit).toHaveLength(1);
      expect(audit[0].data).toMatchObject({ action: "CREATE", entity: { type: "courier-batch", id: batchId } });
      expect(audit[0].data.after).toEqual({ total: 3, accepted: 3, round: 0 });
    });
  });

  it("2. skips ineligible orders in request order, with the first reason code and its sentence", async () => {
    const pending = await newOrder(0, { orderStatus: "Pending" });
    const booked = await newOrder(1, { invoiceId: "SL-1A2B3C4D" });
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.success"));
    expect((await asA().post("/shipments").send({ orderId: String(booked._id) })).status).toBe(201);
    const badPhone = await newOrder(2, { shippingInfo: { ...bulkOrder(2).shippingInfo, phone: "12345" } });
    const unknown = new mongoose.Types.ObjectId();
    const ok = await newOrder(3);

    const res = await startBulk([pending, booked, badPhone, unknown, ok]);
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ total: 5, accepted: 1, round: 0 });
    expect(res.body.data.skipped).toEqual([
      { orderId: String(pending._id), reason: "ORDER_STATUS", message: expect.stringMatching(/^Orders in Pending can't be booked/) },
      { orderId: String(booked._id), reason: "ALREADY_SHIPPED", message: "This order already has an active shipment." },
      { orderId: String(badPhone._id), reason: "INVALID_FIELDS", message: "Fix the highlighted shipping details first." },
      { orderId: String(unknown), reason: "NOT_FOUND", message: "Order not found." },
    ]);
    const batch = await loadBatch(res.body.data.batchId);
    expect(batch.items.map((i) => String(i.order))).toEqual([String(ok._id)]);
    expect(batch.orderIds.map(String)).toEqual([String(ok._id)]);
    expect(batch.total).toBe(1);
  });

  it("final I4: an order with a received courier return is skipped with RETURN_RECEIVED", async () => {
    const returned = await newOrder(0);
    await inA(() => CourierReturn.create({ orderId: returned._id, product: new mongoose.Types.ObjectId(), receivedQuantity: 2, courierName: "steadfast" }));
    const ok = await newOrder(1);
    const res = await startBulk([returned, ok]);
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ total: 2, accepted: 1 });
    expect(res.body.data.skipped).toEqual([
      { orderId: String(returned._id), reason: "RETURN_RECEIVED", message: "A return of this order was already received into stock. Create a new order to send it again." },
    ]);
    const batch = await loadBatch(res.body.data.batchId);
    expect(batch.items.map((i) => String(i.order))).toEqual([String(ok._id)]);
  });

  it("2b. the same order twice in one request (id case differs) is one item", async () => {
    const [order] = await inA(() => makeOrders(1));
    const id = String(order._id);
    const res = await asA().post("/shipments/bulk").send({ orderIds: [id.toLowerCase(), id.toUpperCase()] });
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ total: 1, accepted: 1, skipped: [] });
    expect((await loadBatch(res.body.data.batchId)).items).toHaveLength(1);
  });

  it("2c. a skipped id comes back spelled as the client sent it", async () => {
    const unknown = String(new mongoose.Types.ObjectId()).toUpperCase();
    const [order] = await inA(() => makeOrders(1));
    const res = await asA().post("/shipments/bulk").send({ orderIds: [unknown, String(order._id)] });
    expect(res.status).toBe(202);
    expect(res.body.data.skipped).toEqual([{ orderId: unknown, reason: "NOT_FOUND", message: "Order not found." }]);
  });

  it("3. nothing acceptable: 422 SHIPMENT_NOT_ELIGIBLE with data.skipped and no batch", async () => {
    const pending = await newOrder(0, { orderStatus: "Pending" });
    const unknown = new mongoose.Types.ObjectId();
    const res = await startBulk([pending, unknown]);
    expect(res.status).toBe(422);
    expectErrorEnvelope(res.body, 422);
    expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
    expect(res.body.data).toEqual({
      reasons: [],
      skipped: [
        { orderId: String(pending._id), reason: "ORDER_STATUS", message: expect.stringMatching(/^Orders in Pending can't be booked/) },
        { orderId: String(unknown), reason: "NOT_FOUND", message: "Order not found." },
      ],
    });
    expect(await batchesIn(inA)).toEqual([]);
    expect(await chunkJobs()).toEqual([]);
  });

  it("4. an order whose last booking failed is a retry item and keeps its shipment and invoice", async () => {
    const [order] = await inA(() => makeOrders(1));
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.400_errors"));
    const failedRes = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(failedRes.status).toBe(422);
    const failedId = failedRes.body.data.shipmentId;

    const res = await startBulk([order]);
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ accepted: 1, skipped: [] });
    const batch = await loadBatch(res.body.data.batchId);
    expect(String(batch.items[0].retryOf)).toBe(failedId);

    const sent = [];
    nock(ORIGIN).post(BULK).reply(bulkReply(undefined, sent));
    runWorker();
    const done = await waitDone(batch._id);
    expect(done.status).toBe("completed");
    expect(sent).toEqual([invoiceOf(0)]);
    const shipments = await shipmentsOf(order._id);
    expect(shipments).toHaveLength(1);
    expect(String(shipments[0]._id)).toBe(failedId);
    expect(shipments[0]).toMatchObject({ status: "booked", invoice: invoiceOf(0) });
  });

  it("5. Joi: bad bodies answer 400 and create nothing", async () => {
    const many = Array.from({ length: 501 }, () => String(new mongoose.Types.ObjectId()));
    const dup = String(new mongoose.Types.ObjectId());
    for (const body of [{}, { orderIds: [] }, { orderIds: many }, { orderIds: [dup, dup] }, { orderIds: ["x"] }, { orderIds: "x" }]) {
      const res = await asA().post("/shipments/bulk").send(body);
      expect(res.status).toBe(400);
      expectErrorEnvelope(res.body, 400);
    }
    expect(await batchesIn(inA)).toEqual([]);
  });

  it("6. a paused store answers its own code, as H3 does, and no batch is made", async () => {
    const orders = await inA(() => makeOrders(2));
    await inA(() => CourierIntegrationState.create({ provider: "steadfast", authStatus: "failed" }));
    const single = await asA().post("/shipments").send({ orderId: String(orders[0]._id) });
    const res = await startBulk(orders);
    expect([502, 503]).toContain(res.status);
    expect(res.status).toBe(single.status);
    expect(res.body.code).toBe(single.body.code);
    expect(res.body.code).toBe("COURIER_AUTH_FAILED");
    expect(await batchesIn(inA)).toEqual([]);
    expect(await chunkJobs()).toEqual([]);
    expect(unmatched).toEqual([]);
  });

  describe("7. enqueue failure", () => {
    it("answers 502 COURIER_UNAVAILABLE; the batch is failed with every item failed and no Shipment", async () => {
      const orders = await inA(() => makeOrders(3));
      jest.spyOn(courierQueue, "add").mockRejectedValueOnce(new Error("redis down"));
      const res = await startBulk(orders);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe("COURIER_UNAVAILABLE");
      expect(res.body.message).toBe("Could not queue the booking. Try again.");
      const [batch] = await batchesIn(inA);
      expect(batch.status).toBe("failed");
      expect(batch.finishedAt).toBeInstanceOf(Date);
      expect(batch.items.map((i) => [i.status, i.code])).toEqual(Array(3).fill(["failed", "COURIER_UNAVAILABLE"]));
      expect(batch.counts).toEqual({ booked: 0, failed: 3, skipped: 0, pending: 0, checking: 0 });
      expect(await shipmentsIn(inA)).toEqual([]);
    });

    it("a chunk queued before the failure books nothing when it runs", async () => {
      process.env.COURIER_BULK_CHUNK_SIZE = "1";
      const orders = await inA(() => makeOrders(2));
      const add = courierQueue.add.bind(courierQueue);
      jest.spyOn(courierQueue, "add")
        .mockImplementationOnce((...args) => add(...args))
        .mockRejectedValueOnce(new Error("redis down"));
      const res = await startBulk(orders);
      expect(res.status).toBe(502);
      const [batch] = await batchesIn(inA);
      expect(batch.items.map((i) => i.status)).toEqual(["failed", "failed"]);

      runWorker();
      const { state, job } = await waitForJob(courierQueue, bulkChunkJobId(batch._id, 0, 0));
      expect(state).toBe("completed");
      expect(job.returnvalue).toMatchObject({ result: "done", booked: 0 });
      expect(await shipmentsIn(inA)).toEqual([]);
      expect(unmatched).toEqual([]);
      expect((await loadBatch(batch._id)).status).toBe("failed");
    });

    it("an item failed while its chunk is running is never sent: its shipment fails and the lease is released", async () => {
      const orders = await inA(() => makeOrders(2));
      const res = await startBulk(orders);
      const { batchId } = res.body.data;
      // The batch stops (as failUnqueued does) after the chunk read it, while it locks order 0
      const prepare = shipmentService.prepareBooking;
      jest.spyOn(shipmentService, "prepareBooking").mockImplementationOnce(async (...args) => {
        await inA(() => CourierBatch.updateOne({ _id: batchId }, {
          $set: { status: "failed", "items.0.status": "failed", "items.0.code": "COURIER_UNAVAILABLE" },
          $inc: { "counts.pending": -1, "counts.failed": 1 },
        }));
        return prepare(...args);
      });
      const sent = [];
      nock(ORIGIN).post(BULK).reply(bulkReply(undefined, sent));

      const out = await inA(() => bulk.processBulkChunk(batchId, { chunk: 0, round: 0 }));
      expect(out).toMatchObject({ result: "processed", booked: 1 });
      expect(sent).toEqual([invoiceOf(1)]);
      expect(unmatched).toEqual([]);
      const [abandoned, ...rest] = await shipmentsOf(orders[0]._id);
      expect(rest).toHaveLength(0);
      expect(abandoned).toMatchObject({ status: "failed", invoice: invoiceOf(0) });
      expect(abandoned.error).toMatchObject({ code: "COURIER_UNAVAILABLE", message: "The batch stopped before this order was sent." });
      expect(abandoned.reconcile.leaseUntil).toBeNull();
      const after = await loadBatch(batchId);
      expect(itemOf(after, orders[0]._id)).toMatchObject({ status: "failed", code: "COURIER_UNAVAILABLE" });
      expect(itemOf(after, orders[1]._id)).toMatchObject({ status: "booked" });
    });
  });

  describe("8. H5 batch progress", () => {
    it("shows counts and the failed, skipped and checking lists after a mixed chunk", async () => {
      const orders = await inA(() => makeOrders(4));
      const res = await startBulk(orders);
      const { batchId } = res.body.data;
      // Order 3 turns ineligible between H4 and its chunk: the worker skips it
      await inA(() => Order.updateOne({ _id: orders[3]._id }, { orderStatus: "Pending" }));
      nock(ORIGIN).post(BULK).reply(bulkReply((invoice, i) => [bulkItem.success, bulkItem.error, bulkItem.duplicate][i](invoice)));
      runWorker();
      await waitDone(batchId);

      const got = await getBatch(batchId);
      expect(got.status).toBe(200);
      const data = got.body.data;
      expect(Object.keys(data).sort()).toEqual(BATCH_KEYS);
      expect(data).toMatchObject({
        id: batchId,
        status: "completed_with_errors",
        total: 4,
        round: 0,
        counts: { booked: 1, failed: 1, skipped: 1, pending: 0, checking: 1 },
      });
      const failedShipment = (await shipmentsOf(orders[1]._id))[0];
      const checkingShipment = (await shipmentsOf(orders[2]._id))[0];
      expect(data.failed).toEqual([{
        orderId: String(orders[1]._id),
        invoice: invoiceOf(1),
        shipmentId: String(failedShipment._id),
        code: expect.any(String),
        message: PHONE_SENTENCE,
      }]);
      expect(data.skipped).toEqual([{ orderId: String(orders[3]._id), code: "ORDER_STATUS" }]);
      expect(data.checking).toEqual([{ orderId: String(orders[2]._id), invoice: invoiceOf(2), shipmentId: String(checkingShipment._id) }]);
      expect(new Date(data.startedAt).toISOString()).toBe(data.startedAt);
      expect(new Date(data.finishedAt).toISOString()).toBe(data.finishedAt);
      expect(new Date(data.createdAt).toISOString()).toBe(data.createdAt);
      expect(JSON.stringify(data)).not.toMatch(/COURIER_DUPLICATE_INVOICE|FINALIZE_FAILED/);
    });

    it("internal codes never leave the server", async () => {
      const orders = await inA(() => makeOrders(2));
      const batch = await inA(() => makeBatch(ids(orders)));
      await inA(() => CourierBatch.updateOne({ _id: batch._id }, {
        $set: {
          status: "completed_with_errors",
          "items.0.status": "failed",
          "items.0.code": "FINALIZE_FAILED",
          "items.1.status": "failed",
          "items.1.code": "COURIER_DUPLICATE_INVOICE",
          counts: { booked: 0, failed: 2, skipped: 0, pending: 0, checking: 0 },
        },
      }));
      const got = await getBatch(batch._id);
      expect(got.status).toBe(200);
      expect(got.body.data.failed.map((f) => f.code)).toEqual(["COURIER_UNAVAILABLE", "COURIER_UNAVAILABLE"]);
      expect(got.body.data.startedAt).toBeNull();
    });

    it("another store's batch and an unknown id are 404, a bad id is 400", async () => {
      const [order] = await inB(() => makeOrders(1));
      const other = await inB(() => makeBatch([order._id]));
      for (const id of [other._id, new mongoose.Types.ObjectId()]) {
        const res = await getBatch(id);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe("Batch not found");
      }
      expect((await getBatch("x")).status).toBe(400);
      expect((await asB().get(`/shipments/batches/${other._id}`)).status).toBe(200);
    });
  });

  describe("9. H6 retry failed", () => {
    it("re-queues only the failed items as round 1, books them on their own shipments and invoices", async () => {
      const orders = await inA(() => makeOrders(3));
      const res = await startBulk(orders);
      const { batchId } = res.body.data;
      nock(ORIGIN).post(BULK).reply(bulkReply((invoice, i) => (i < 2 ? bulkItem.error(invoice) : bulkItem.success(invoice))));
      runWorker();
      const first = await waitDone(batchId);
      expect(first.status).toBe("completed_with_errors");
      expect(first.counts.failed).toBe(2);
      const failedIds = await Promise.all(orders.slice(0, 2).map(async (o) => String((await shipmentsOf(o._id))[0]._id)));

      // Staff fix the phones, then retry the failed ones
      await inA(() => Order.updateMany({ _id: { $in: orders.slice(0, 2).map((o) => o._id) } }, { "shippingInfo.phone": "01712345678" }));
      const sent = [];
      nock(ORIGIN).post(BULK).reply(bulkReply(undefined, sent));
      const staff = await createUserIn(A, { grants: { "courier-delivery": ["view", "add"] }, name: "Retrier" });
      const retry = await retryFailed(batchId, tokenFor(staff));
      expect(retry.status).toBe(202);
      expect(retry.body.data).toEqual({ batchId, total: 2, accepted: 2, skipped: [], round: 1 });
      expect(String((await loadBatch(batchId)).retriedBy)).toBe(String(staff._id));

      const { state } = await waitForJob(courierQueue, bulkChunkJobId(batchId, 1, 0));
      expect(state).toBe("completed");
      const done = await waitDone(batchId);
      expect(done.status).toBe("completed");
      expect(done.counts).toEqual({ booked: 3, failed: 0, skipped: 0, pending: 0, checking: 0 });
      expect(done).toMatchObject({ round: 1, chunks: 1 });
      expect(sent).toEqual([invoiceOf(0), invoiceOf(1)]);
      for (const [n, order] of orders.slice(0, 2).entries()) {
        const shipments = await shipmentsOf(order._id);
        expect(shipments).toHaveLength(1);
        expect(String(shipments[0]._id)).toBe(failedIds[n]);
        expect(shipments[0]).toMatchObject({ status: "booked", invoice: invoiceOf(n) });
        expect(itemOf(done, order._id)).toMatchObject({ status: "booked", round: 1, chunk: 0 });
        expect(String(itemOf(done, order._id).retryOf)).toBe(failedIds[n]);
      }
      // Round 1 booked as the person who pressed Retry failed
      const bookedEvent = await inA(() => ShipmentEvent.findOne({ shipment: failedIds[0], status: "booked" }).sort({ occurredAt: -1 }).lean());
      expect(String(bookedEvent?.actor?.userId)).toBe(String(staff._id));
      // The booked item of round 0 was not touched
      expect(itemOf(done, orders[2]._id)).toMatchObject({ status: "booked", round: 0 });

      await eventually(async () => {
        const audit = (await auditJobs()).filter((j) => j.data.action === "UPDATE");
        expect(audit).toHaveLength(1);
        // An UPDATE entry stores the fields as changes
        expect(audit[0].data.changes).toEqual([
          { field: "total", after: 2 },
          { field: "accepted", after: 2 },
          { field: "round", after: 1 },
        ]);
      });

      const again = await retryFailed(batchId);
      expect(again.status).toBe(422);
      expect(again.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
      expect(again.body.data.reasons[0].code).toBe("NO_FAILED_ITEMS");
    });

    it("a queued or running batch answers 422 BATCH_RUNNING", async () => {
      const orders = await inA(() => makeOrders(1));
      const batch = await inA(() => makeBatch(ids(orders)));
      for (const status of ["queued", "running"]) {
        await inA(() => CourierBatch.updateOne({ _id: batch._id }, { status }));
        const res = await retryFailed(batch._id);
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
        expect(res.body.data.reasons[0]).toEqual({ code: "BATCH_RUNNING", message: "This batch is still running." });
      }
    });

    it("a cancelled batch has nothing to retry", async () => {
      const { batch } = await finishedWithFailures(1);
      await inA(() => CourierBatch.updateOne({ _id: batch._id }, { status: "cancelled" }));
      const res = await retryFailed(batch._id);
      expect(res.status).toBe(422);
      expect(res.body.data.reasons[0].code).toBe("NO_FAILED_ITEMS");
      expect((await loadBatch(batch._id)).round).toBe(0);
    });

    const finishedWithFailures = async (n) => {
      const orders = await inA(() => makeOrders(n));
      const batch = await inA(() => makeBatch(ids(orders)));
      const set = { status: "completed_with_errors", counts: { booked: 0, failed: n, skipped: 0, pending: 0, checking: 0 } };
      orders.forEach((_, i) => {
        set[`items.${i}.status`] = "failed";
        set[`items.${i}.code`] = "COURIER_UNAVAILABLE";
      });
      await inA(() => CourierBatch.updateOne({ _id: batch._id }, { $set: set }));
      return { orders, batch };
    };

    it("two parallel H6 give one 202 and one 422, and queue the round once", async () => {
      const { batch } = await finishedWithFailures(2);
      const [r1, r2] = await Promise.all([retryFailed(batch._id), retryFailed(batch._id)]);
      expect([r1.status, r2.status].sort()).toEqual([202, 422]);
      const loser = r1.status === 422 ? r1 : r2;
      expect(loser.body.data.reasons[0].code).toBe("BATCH_RUNNING");
      const after = await loadBatch(batch._id);
      expect(after).toMatchObject({ status: "queued", round: 1, chunks: 1, finishedAt: null });
      expect(after.counts).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 2, checking: 0 });
      expect(after.items.map((i) => [i.status, i.round, i.chunk, i.code])).toEqual([["pending", 1, 0, null], ["pending", 1, 0, null]]);
      expect((await chunkJobs()).map((j) => j.id)).toEqual([bulkChunkJobId(batch._id, 1, 0)]);
    });

    it("re-numbers the chunks of the failed items from 0 at the batch's chunk size", async () => {
      process.env.COURIER_BULK_CHUNK_SIZE = "1";
      const { batch } = await finishedWithFailures(3);
      await inA(() => CourierBatch.updateOne({ _id: batch._id }, { chunkSize: 2 }));
      const res = await retryFailed(batch._id);
      expect(res.status).toBe(202);
      const after = await loadBatch(batch._id);
      expect(after.items.map((i) => i.chunk)).toEqual([0, 0, 1]);
      expect(after.chunks).toBe(2);
      expect((await chunkJobs()).map((j) => j.id).sort()).toEqual([bulkChunkJobId(batch._id, 1, 0), bulkChunkJobId(batch._id, 1, 1)]);
    });

    it("an enqueue failure answers 502 and fails the re-queued items again", async () => {
      const { batch } = await finishedWithFailures(2);
      jest.spyOn(courierQueue, "add").mockRejectedValueOnce(new Error("redis down"));
      const res = await retryFailed(batch._id);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe("COURIER_UNAVAILABLE");
      const after = await loadBatch(batch._id);
      expect(after.status).toBe("failed");
      expect(after.counts).toEqual({ booked: 0, failed: 2, skipped: 0, pending: 0, checking: 0 });
      expect(after.items.map((i) => i.status)).toEqual(["failed", "failed"]);
    });

    it("unknown and foreign batches are 404, a bad id 400", async () => {
      const [order] = await inB(() => makeOrders(1));
      const other = await inB(() => makeBatch([order._id]));
      expect((await retryFailed(other._id)).status).toBe(404);
      expect((await retryFailed(new mongoose.Types.ObjectId())).status).toBe(404);
      expect((await retryFailed("x")).status).toBe(400);
    });
  });

  it("10. double submit: two parallel H4 for the same orders book each order once", async () => {
    const orders = await inA(() => makeOrders(3));
    const [r1, r2] = await Promise.all([startBulk(orders), startBulk(orders)]);
    expect([r1.status, r2.status]).toEqual([202, 202]);
    const sent = [];
    nock(ORIGIN).post(BULK).times(2).reply(bulkReply(undefined, sent));
    runWorker();
    const b1 = await waitDone(r1.body.data.batchId);
    const b2 = await waitDone(r2.body.data.batchId);

    expect(await shipmentsIn(inA)).toHaveLength(3);
    expect(sent.sort()).toEqual([invoiceOf(0), invoiceOf(1), invoiceOf(2)]);
    for (const order of orders) {
      const statuses = [itemOf(b1, order._id), itemOf(b2, order._id)].map((i) => i.status).sort();
      expect(statuses).toEqual(["booked", "skipped"]);
      const skipped = [itemOf(b1, order._id), itemOf(b2, order._id)].find((i) => i.status === "skipped");
      expect(["SHIPMENT_EXISTS", "ALREADY_SHIPPED"]).toContain(skipped.code);
    }
    expect(b1.counts.booked + b2.counts.booked).toBe(3);
    expect(b1.counts.skipped + b2.counts.skipped).toBe(3);
  });

  it("11. a 250-order mixed run: mixed chunk, timed-out chunk, clean chunk", async () => {
    process.env.COURIER_BULK_CHUNK_SIZE = "100";
    process.env.COURIER_HTTP_BULK_TIMEOUT_MS = "200";
    // One chunk at a time, so the interceptors meet the chunks in order
    process.env.COURIER_WORKER_CONCURRENCY = "1";
    const orders = await inA(() => makeOrders(250));
    const mixed = (invoice, i) => {
      if (i < 95) return bulkItem.success(invoice);
      if (i < 98) return bulkItem.error(invoice);
      if (i === 98) return bulkItem.duplicate(invoice);
      return null;
    };
    const bulkCalls = [];
    const count = (fn) => (uri, body) => {
      bulkCalls.push(uri);
      return fn(uri, body);
    };
    nock(ORIGIN).post(BULK).reply(count(bulkReply(mixed)));
    nock(ORIGIN).post(BULK).delay(1000).reply(count(bulkReply()));
    nock(ORIGIN).post(BULK).reply(count(bulkReply()));

    const res = await startBulk(orders);
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ total: 250, accepted: 250 });
    runWorker();
    const done = await waitDone(res.body.data.batchId, 60000);
    expect(done.counts).toEqual({ booked: 145, failed: 3, skipped: 0, pending: 0, checking: 102 });
    expect(done.status).toBe("completed_with_errors");
    expect(bulkCalls).toHaveLength(3);
    expect(await reconcileJobs()).toHaveLength(102);
    expect(unmatched.filter((p) => p === CREATE)).toEqual([]);
    expect(unmatched).toEqual([]);
  }, 90000);

  it("12. NFR-3: 500 orders complete in under 2 minutes against the stub", async () => {
    const orders = await inA(() => makeOrders(500));
    const bulkCalls = [];
    nock(ORIGIN).post(BULK).times(5).reply((uri, body) => {
      bulkCalls.push(uri);
      return bulkReply()(uri, body);
    });
    runWorker();

    const started = Date.now();
    const res = await startBulk(orders);
    expect(res.status).toBe(202);
    const done = await waitDone(res.body.data.batchId, 120000);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(120000);

    expect(done.status).toBe("completed");
    expect(done.counts).toEqual({ booked: 500, failed: 0, skipped: 0, pending: 0, checking: 0 });
    expect(bulkCalls).toHaveLength(5);
    const shipments = await shipmentsIn(inA);
    expect(shipments).toHaveLength(500);
    expect(shipments.every((s) => s.status === "booked")).toBe(true);
    expect(new Set(shipments.map((s) => String(s.order))).size).toBe(500);
    const tracked = await inA(() => Order.countDocuments({ "courier.trackingId": { $nin: [null, ""] } }));
    expect(tracked).toBe(500);
  }, 180000); // this case only (jest.setTimeout inside a test would change every later test)

  describe("13. socket progress", () => {
    const payloads = () => progress.mock.calls.map(([batch]) => courierEvents.batchProgressPayload(batch));

    it("a one-chunk run publishes at most chunks + 2 batch-progress events, the last one final", async () => {
      const orders = await inA(() => makeOrders(3));
      nock(ORIGIN).post(BULK).reply(bulkReply());
      const res = await startBulk(orders);
      runWorker();
      await waitDone(res.body.data.batchId);
      // The final publish follows the batch's last write, so the batch being done does not mean it was sent yet
      await eventually(() => expect(payloads().map((p) => p.status)).toContain("completed"));
      const sent = payloads();
      expect(sent.length).toBeGreaterThanOrEqual(1);
      expect(sent.length).toBeLessThanOrEqual(3);
      expect(sent[sent.length - 1]).toEqual({
        batchId: res.body.data.batchId,
        status: "completed",
        counts: { booked: 3, failed: 0, skipped: 0, pending: 0, checking: 0 },
      });
    });

    it("a three-chunk run publishes at least once per chunk", async () => {
      process.env.COURIER_BULK_CHUNK_SIZE = "1";
      const orders = await inA(() => makeOrders(3));
      nock(ORIGIN).post(BULK).times(3).reply(bulkReply());
      const res = await startBulk(orders);
      runWorker();
      await waitDone(res.body.data.batchId);
      await eventually(() => expect(payloads().length).toBeGreaterThanOrEqual(3));
      const sent = payloads();
      expect(sent.length).toBeLessThanOrEqual(5);
      expect(sent.map((p) => p.status)).toContain("completed");
      expect(sent.find((p) => p.status === "completed").counts).toEqual({ booked: 3, failed: 0, skipped: 0, pending: 0, checking: 0 });
    });
  });

  describe("14. permissions and flag", () => {
    it("courier-delivery:view reads progress but cannot start or retry", async () => {
      const orders = await inA(() => makeOrders(1));
      const batch = await inA(() => makeBatch(ids(orders)));
      const viewer = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view"] } }));
      expect((await startBulk(orders, viewer)).status).toBe(403);
      expect((await retryFailed(batch._id, viewer)).status).toBe(403);
      expect((await getBatch(batch._id, viewer)).status).toBe(200);
    });

    it("no courier-delivery permission: 403 on all three", async () => {
      const orders = await inA(() => makeOrders(1));
      const batch = await inA(() => makeBatch(ids(orders)));
      const none = tokenFor(await createUserIn(A, { grants: { order: ["view"] } }));
      expect((await startBulk(orders, none)).status).toBe(403);
      expect((await retryFailed(batch._id, none)).status).toBe(403);
      expect((await getBatch(batch._id, none)).status).toBe(403);
    });

    it("flag off: 404 on all three, even for the owner", async () => {
      await connect(A, { courierV2: false });
      const orders = await inA(() => makeOrders(1));
      const batch = await inA(() => makeBatch(ids(orders)));
      for (const res of [await startBulk(orders), await retryFailed(batch._id), await getBatch(batch._id)]) {
        expect(res.status).toBe(404);
        expect(res.body.message).toBe("Not found");
      }
      expect(await batchesIn(inA)).toHaveLength(1);
    });
  });

  it("15. tenant isolation: another store posting these order ids gets every id NOT_FOUND and no batch", async () => {
    const orders = await inA(() => makeOrders(3));
    const res = await asB().post("/shipments/bulk").send({ orderIds: ids(orders) });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
    expect(res.body.data.skipped).toEqual(ids(orders).map((orderId) => ({ orderId, reason: "NOT_FOUND", message: "Order not found." })));
    expect(await batchesIn(inA)).toEqual([]);
    expect(await batchesIn(inB)).toEqual([]);
  });
});
