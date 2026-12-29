// Sprint 3 Task 13: a Pathao bulk books one order at a time, two in flight, under the rate
// limiter (PFR-SH7, D7). An uncertain item waits for its webhook and is never sent again.
// Every Pathao host is mocked with nock; the chunk is run in-process (no worker).
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { makeOrders, invoiceOf } = require("../helpers/bulk");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const { pathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
const { courierQueue } = require("../../src/queues/courier.queue");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.bulk.example";
const ORDERS = "/aladdin/api/v1/orders";
const TOKEN = "/aladdin/api/v1/issue-token";
const FIXTURE = loadFixture("create-order");
const REFUSED = {
  message: "Please fix the given errors", type: "error", code: 422,
  errors: { recipient_address: ["The recipient address is too short."] },
};

const booked = (body) => [200, {
  ...FIXTURE.body,
  data: { ...FIXTURE.body.data, consignment_id: `DL-${body.merchant_order_id}`, merchant_order_id: body.merchant_order_id },
}];

describe("Pathao bulk books one by one (Task 13)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;
  const inT = (fn) => runForTenant(tenant._id, fn);

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    await testRedis().flushdb();
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    tenant = await tenantFactory.create({ slug: "pathaobulk" });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
  });

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "pathaobulk" });
  const ids = (docs) => docs.map((d) => String(d._id));
  const start = (orders, extra = {}) =>
    as().post("/shipments/bulk").send({ orderIds: ids(orders), provider: "pathao", options: { weightKg: 1 }, ...extra });
  const run = (batchId, round = 0) => inT(() => bulk.processBulkChunk(batchId, { chunk: 0, round }));
  const loadBatch = (id) => inT(() => CourierBatch.findById(id).lean());
  const shipments = () => inT(() => Shipment.find({}).lean());
  const mockToken = () => nock(HOST).post(TOKEN).optionally().times(5).reply(200, loadFixture("token").body);
  const jobs = async (name) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed", "prioritized"])).filter((j) => j.name === name);

  // Records every create_order body; replies chosen by merchant_order_id
  const mockOrders = ({ refuse = [], slow = [] } = {}) => {
    const sent = [];
    const record = (body) => { sent.push(body); return true; };
    nock(HOST).persist().post(ORDERS, (b) => slow.includes(b.merchant_order_id) && record(b)).delay(1000).reply(200, FIXTURE.body);
    nock(HOST).persist().post(ORDERS, (b) => refuse.includes(b.merchant_order_id) && record(b)).reply(422, REFUSED);
    nock(HOST).persist()
      .post(ORDERS, (b) => !slow.includes(b.merchant_order_id) && !refuse.includes(b.merchant_order_id) && record(b))
      .reply((uri, body) => booked(body));
    return sent;
  };

  it("10 orders: 6 booked, 2 refused, 2 timed out → counts, unknown items wait for the webhook, 10 requests", async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "150";
    const orders = await inT(() => makeOrders(10));
    mockToken();
    const sent = mockOrders({ refuse: [invoiceOf(2), invoiceOf(5)], slow: [invoiceOf(3), invoiceOf(8)] });

    const res = await start(orders).expect(202);
    const { batchId } = res.body.data;
    const out = await run(batchId);
    expect(out).toMatchObject({ result: "processed", booked: 6, failed: 2, checking: 2 });

    const batch = await loadBatch(batchId);
    expect(batch.status).toBe("completed_with_errors");
    expect(batch.counts).toEqual({ booked: 6, failed: 2, skipped: 0, pending: 0, checking: 2 });
    expect(sent).toHaveLength(10);
    expect(new Set(sent.map((b) => b.merchant_order_id)).size).toBe(10);

    const checking = batch.items.filter((i) => i.status === "checking");
    const all = await shipments();
    for (const item of checking) {
      const s = all.find((x) => String(x._id) === String(item.shipment));
      expect(s).toMatchObject({ provider: "pathao", status: "unknown_booking" });
      expect(s.awaitingWebhookUntil).toBeTruthy();
    }
    expect(await jobs("await-webhook")).toHaveLength(2);
    expect(await jobs("reconcile")).toHaveLength(0);

    // The chunk job delivered again after it finished sends nothing
    const again = await run(batchId);
    expect(again.result).toBe("done");
    expect(sent).toHaveLength(10);

    // The batch DTO names its courier
    const view = await as().get(`/shipments/batches/${batchId}`).expect(200);
    expect(view.body.data.provider).toBe("pathao");
    expect(view.body.data.counts).toMatchObject({ booked: 6, failed: 2, checking: 2 });
  }, 20000);

  it("a crash after the send leaves the item sending: a re-run never sends it again", async () => {
    const shipmentService = require("../../src/service/couriers/shipment.service");
    const orders = await inT(() => makeOrders(2));
    mockToken();
    const sent = mockOrders();
    jest.spyOn(shipmentService, "settleResult").mockRejectedValue(new Error("db down"));
    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    expect(sent).toHaveLength(2);
    expect((await loadBatch(batchId)).items.map((i) => i.status)).toEqual(["sending", "sending"]);

    jest.restoreAllMocks();
    await run(batchId);
    await run(batchId);
    expect(sent).toHaveLength(2);
    // The shipments stay "booking" for the sweeper to park (Task 10), never re-sent
    expect((await shipments()).map((x) => x.status)).toEqual(["booking", "booking"]);
  });

  // Review L3: once the sweeper parks such a shipment (unknown_booking), its item moves to checking
  // and the batch closes, so Retry failed is never stuck behind BATCH_RUNNING
  it("a sending item whose shipment is parked unknown_booking moves to checking; the batch closes", async () => {
    const shipmentService = require("../../src/service/couriers/shipment.service");
    const { processReconcileJob } = require("../../src/workers/courier.worker");
    const orders = await inT(() => makeOrders(2));
    mockToken();
    const sent = mockOrders();
    jest.spyOn(shipmentService, "settleResult").mockRejectedValue(new Error("db down"));
    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    jest.restoreAllMocks();
    expect((await loadBatch(batchId)).status).toBe("running");

    const later = new Date(Date.now() + 10 * 60000);
    for (const s of await shipments()) {
      const out = await inT(() => processReconcileJob({ data: { shipmentId: String(s._id) } }, { now: () => later }));
      expect(out.result).toBe("awaiting");
    }
    expect((await shipments()).map((x) => x.status)).toEqual(["unknown_booking", "unknown_booking"]);
    const batch = await loadBatch(batchId);
    expect(batch.items.map((i) => i.status)).toEqual(["checking", "checking"]);
    expect(batch.counts).toMatchObject({ pending: 0, checking: 2 });
    expect(["queued", "running"]).not.toContain(batch.status);
    expect(sent).toHaveLength(2);
  });

  it("takes the rate limiter once per item", async () => {
    const orders = await inT(() => makeOrders(4));
    mockToken();
    mockOrders();
    const spy = jest.spyOn(pathaoProvider.shared("rateLimiter"), "acquire");
    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it("never has more than two create_order requests in flight", async () => {
    const orders = await inT(() => makeOrders(8));
    mockToken();
    let inFlight = 0;
    let most = 0;
    let total = 0;
    nock(HOST).persist().post(ORDERS).reply(function reply(uri, body, cb) {
      inFlight += 1;
      total += 1;
      most = Math.max(most, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        cb(null, booked(body));
      }, 50);
    });
    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    expect(total).toBe(8);
    expect(most).toBe(2);
  });

  it("login refused after 3 bookings: the rest fail COURIER_AUTH_FAILED and are never sent", async () => {
    const orders = await inT(() => makeOrders(10));
    // The first token works; every later login is refused
    nock(HOST).post(TOKEN).reply(200, loadFixture("token").body);
    nock(HOST).persist().post(TOKEN).reply(401, { message: "Unauthorized", type: "error", code: 401 });
    const sent = [];
    nock(HOST).persist().post(ORDERS, (b) => { sent.push(b.merchant_order_id); return true; })
      .reply((uri, body) => (sent.length <= 3 ? booked(body) : [401, { message: "Unauthorized", type: "error", code: 401 }]));

    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    const batch = await loadBatch(batchId);
    expect(batch.counts).toMatchObject({ booked: 3, failed: 7, pending: 0, checking: 0 });
    const failed = batch.items.filter((i) => i.status === "failed");
    expect(failed.every((i) => i.code === "COURIER_AUTH_FAILED")).toBe(true);
    // 3 booked, plus at most the two refused while both workers were in flight
    expect(sent.length).toBeGreaterThanOrEqual(4);
    expect(sent.length).toBeLessThanOrEqual(5);
    // No shipment of the batch is left uncertain
    expect((await shipments()).filter((s) => s.status === "unknown_booking")).toHaveLength(0);
  });

  it("options.weightKg 2 reaches every payload as item_weight 2", async () => {
    const orders = await inT(() => makeOrders(3));
    mockToken();
    const sent = mockOrders();
    const { batchId } = (await start(orders, { options: { weightKg: 2, itemType: "parcel", deliverySpeed: "normal" } }).expect(202)).body.data;
    expect((await loadBatch(batchId)).options).toMatchObject({ weightKg: 2 });
    await run(batchId);
    expect(sent).toHaveLength(3);
    expect(sent.every((b) => b.item_weight === 2)).toBe(true);
  });

  it("retry failed re-sends only the failed items, on their own invoices", async () => {
    const orders = await inT(() => makeOrders(4));
    mockToken();
    const refuse = [invoiceOf(1)];
    const sent = mockOrders({ refuse });
    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    expect(sent).toHaveLength(4);

    nock.cleanAll();
    mockToken();
    const again = mockOrders();
    await as().post(`/shipments/batches/${batchId}/retry-failed`).send().expect(202);
    await run(batchId, 1);
    expect(again.map((b) => b.merchant_order_id)).toEqual(refuse);
    const batch = await loadBatch(batchId);
    expect(batch.counts).toMatchObject({ booked: 4, failed: 0, pending: 0 });
    // The failed shipment was booked again on the same document
    expect(await shipments()).toHaveLength(4);
  });

  // Review L4: the bulk weight rule is the single booking's: under 0.5 kg is raised to 0.5, not refused
  it("a weight under 0.5 kg in options is accepted and raised to Pathao's 0.5 kg minimum", async () => {
    const orders = await inT(() => makeOrders(1));
    mockToken();
    const sent = mockOrders();
    const { batchId } = (await start(orders, { options: { weightKg: 0.4 } }).expect(202)).body.data;
    await run(batchId);
    expect(sent.map((b) => b.item_weight)).toEqual([0.5]);
  });

  // Review L6: the fallback refusal names the batch's courier
  it("a refused payload with no field message fails as \"Pathao can't accept these details.\"", async () => {
    const orders = await inT(() => makeOrders(1));
    mockToken();
    const { batchId } = (await start(orders).expect(202)).body.data;
    jest.spyOn(pathaoProvider, "toPayload").mockReturnValue({ ok: false, fields: {}, warnings: [] });
    await run(batchId);
    const batch = await loadBatch(batchId);
    expect(batch.items[0]).toMatchObject({ status: "failed", code: "COURIER_VALIDATION_FAILED", message: "Pathao can't accept these details." });
  });

  it("a weight above 10 kg in options is refused (400) and makes no batch", async () => {
    const orders = await inT(() => makeOrders(1));
    await start(orders, { options: { weightKg: 11 } }).expect(400);
    expect(await inT(() => CourierBatch.countDocuments())).toBe(0);
  });

  it("a Steadfast bulk with no provider keeps its own batch and no options", async () => {
    const orders = await inT(() => makeOrders(1));
    const res = await as().post("/shipments/bulk").send({ orderIds: ids(orders), options: { weightKg: 2 } }).expect(202);
    const batch = await loadBatch(res.body.data.batchId);
    expect(batch).toMatchObject({ provider: "steadfast", options: null, chunkSize: 100 });
  });

  // Review M1: the bulk pre-check refuses an order another courier could not confirm
  it("pre-check: an unconfirmed Steadfast failure skips the order (UNCONFIRMED_ELSEWHERE); a definite one does not", async () => {
    const orders = await inT(() => makeOrders(2));
    const failedOn = (order, error) => inT(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: order.invoiceId, status: "failed", active: false, error,
      recipient: { name: "X", phone: "01712345678", address: "House 1" }, codAmount: 0,
    }));
    await failedOn(orders[0], { code: "COURIER_UNCONFIRMED", message: "Steadfast could not confirm this booking", at: new Date() });
    await failedOn(orders[1], { code: "COURIER_AUTH_FAILED", message: "bad key", at: new Date() });
    const res = await start(orders).expect(202);
    expect(res.body.data.skipped).toEqual([
      expect.objectContaining({ orderId: String(orders[0]._id), reason: "UNCONFIRMED_ELSEWHERE" }),
    ]);
    const batch = await loadBatch(res.body.data.batchId);
    expect(batch.items.map((i) => String(i.order))).toEqual([String(orders[1]._id)]);
  });

  // Review H1: one chunk of a Pathao batch at a time; the limiter never fails an unsent item
  it("queues only the first chunk; each chunk queues the next when it ends (failure path too)", async () => {
    const { bulkChunkJobId } = require("../../src/queues/courier.queue");
    const orders = await inT(() => makeOrders(5));
    mockToken();
    mockOrders();
    process.env.COURIER_QUEUED_CHUNK_SIZE = "2";
    try {
      const { batchId } = (await start(orders).expect(202)).body.data;
      const queued = async () => (await jobs("bulk-chunk")).map((j) => j.id).sort();
      expect(await queued()).toEqual([bulkChunkJobId(batchId, 0, 0)]);
      await inT(() => bulk.processBulkChunk(batchId, { chunk: 0, round: 0 }));
      expect(await queued()).toEqual([bulkChunkJobId(batchId, 0, 0), bulkChunkJobId(batchId, 0, 1)].sort());
      // Chunk 1's job died on its last attempt: its pending items fail unsent and chunk 2 is queued
      await inT(() => bulk.failChunkPending(batchId, { chunk: 1, round: 0 }));
      expect(await queued()).toContain(bulkChunkJobId(batchId, 0, 2));
      await inT(() => bulk.processBulkChunk(batchId, { chunk: 2, round: 0 }));
      const batch = await loadBatch(batchId);
      expect(batch.counts).toMatchObject({ booked: 3, failed: 2, pending: 0 });
      expect(batch.status).toBe("completed_with_errors");
    } finally {
      delete process.env.COURIER_QUEUED_CHUNK_SIZE;
    }
  });

  it("an item the local rate limiter held back is booked on its next pass, sent once, never failed", async () => {
    const { customError } = require("../../src/lib/CustomError");
    const orders = await inT(() => makeOrders(3));
    mockToken();
    const sent = mockOrders();
    const realBook = pathaoProvider.book.bind(pathaoProvider);
    let held = 0;
    jest.spyOn(pathaoProvider, "book").mockImplementation(async (c, input) => {
      if (input.invoice === invoiceOf(1) && held < 2) {
        held += 1;
        throw new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL");
      }
      return realBook(c, input);
    });
    const { batchId } = (await start(orders).expect(202)).body.data;
    const out = await run(batchId);
    expect(out).toMatchObject({ result: "processed", booked: 3, failed: 0 });
    expect(held).toBe(2);
    expect(sent.map((b) => b.merchant_order_id).sort()).toEqual([invoiceOf(0), invoiceOf(1), invoiceOf(2)]);
    const all = await shipments();
    // The held-back order kept one shipment and its invoice (retried in place)
    expect(all).toHaveLength(3);
    expect(all.every((x) => x.consignmentId)).toBe(true);
    const batch = await loadBatch(batchId);
    expect(batch.status).toBe("completed");
    expect(batch.items.every((i) => i.status === "booked")).toBe(true);
  });

  it("an item held back on every pass stays pending (the job retries); it is never failed or sent", async () => {
    const { customError } = require("../../src/lib/CustomError");
    const orders = await inT(() => makeOrders(2));
    mockToken();
    const sent = mockOrders();
    const realBook = pathaoProvider.book.bind(pathaoProvider);
    const limited = jest.spyOn(pathaoProvider, "book").mockImplementation(async (c, input) => {
      if (input.invoice === invoiceOf(0)) throw new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL");
      return realBook(c, input);
    });
    const { batchId } = (await start(orders).expect(202)).body.data;
    await expect(run(batchId)).rejects.toMatchObject({ code: "RATE_LIMITED_LOCAL" });
    let batch = await loadBatch(batchId);
    expect(batch.status).toBe("running");
    expect(batch.items.map((i) => i.status)).toEqual(["pending", "booked"]);
    expect(sent.map((b) => b.merchant_order_id)).toEqual([invoiceOf(1)]);

    // The job's next attempt, with the limiter free again, books it on the same shipment
    limited.mockRestore();
    await run(batchId);
    batch = await loadBatch(batchId);
    expect(batch.status).toBe("completed");
    expect(batch.counts).toMatchObject({ booked: 2, failed: 0, pending: 0 });
    expect(sent.map((b) => b.merchant_order_id).sort()).toEqual([invoiceOf(0), invoiceOf(1)]);
    expect(await shipments()).toHaveLength(2);
  });

  it("a bulk create_order asks the limiter as background work", async () => {
    const orders = await inT(() => makeOrders(1));
    mockToken();
    mockOrders();
    const acquire = jest.spyOn(pathaoProvider.shared("rateLimiter"), "acquire");
    const { batchId } = (await start(orders).expect(202)).body.data;
    await run(batchId);
    expect(acquire).toHaveBeenCalledWith(expect.any(String), { background: true });
  });

  it("a Pathao batch is chunked by COURIER_QUEUED_CHUNK_SIZE (default 50)", async () => {
    const orders = await inT(() => makeOrders(3));
    process.env.COURIER_QUEUED_CHUNK_SIZE = "2";
    try {
      const { batchId } = (await start(orders).expect(202)).body.data;
      const batch = await loadBatch(batchId);
      expect(batch).toMatchObject({ provider: "pathao", chunkSize: 2, chunks: 2 });
    } finally {
      delete process.env.COURIER_QUEUED_CHUNK_SIZE;
    }
  });
});
