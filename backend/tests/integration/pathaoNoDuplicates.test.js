// Sprint 3 Task 16 (PTH-004, R-P01): an uncertain Pathao booking is never sent twice. One shared
// counter records the merchant_order_id of every create_order request; every other request to the
// Pathao host is recorded too. Each case ends with at most one create_order per merchant order id
// (exactly one for the orders that were sent). Every Pathao host is mocked with nock.
const nock = require("nock");
const axios = require("axios");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { makeOrders, invoiceOf } = require("../helpers/bulk");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const { getProvider } = require("../../src/service/couriers/providers");
const { processCourierJob, processReconcileJob } = require("../../src/workers/courier.worker");
const { LOCK_KEY, sweepReconcile } = require("../../src/jobs/courierReconcileSweep.job");
const { courierQueue } = require("../../src/queues/courier.queue");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.noduplicates.example";
const ORDERS = "/aladdin/api/v1/orders";
const FIXTURE = loadFixture("create-order");
const TOKEN_BODY = loadFixture("token").body;
const ORDER_INVOICE = "ORD-TEST-0001";
const MIN = 60000;
const SLOW_MS = 1000;

const matchingOrder = (over = {}) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: ORDER_INVOICE,
  shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
  ...over,
});

const bookedReply = (body) => [200, {
  ...FIXTURE.body,
  data: { ...FIXTURE.body.data, consignment_id: `DL-${body.merchant_order_id}`, merchant_order_id: body.merchant_order_id },
}];

describe("an uncertain Pathao booking is never sent twice (Task 16)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let actor;
  // Every create_order merchant_order_id, in order; every other Pathao request as "METHOD path"
  let creates;
  let others;
  // How the next create_order is answered: (body, n) → "booked" | "timeout" | "500" | "422"
  let answer;
  const inT = (fn) => runForTenant(tenant._id, fn);
  const asOwner = () => api(app.server, { token: tokenFor(owner), tenant: "pathaonodup" });

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
    await courierQueue.close();
  });

  beforeEach(async () => {
    await testRedis().flushdb();
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    // Cases book more than 5 parcels. useIntegrationApp restores process.env before every test,
    // so the override is set here rather than once in beforeAll.
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    tenant = await tenantFactory.create({ slug: "pathaonodup" });
    owner = await createUserIn(tenant, { owner: true });
    actor = { id: owner._id, name: "Owner" };
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);

    creates = [];
    others = [];
    answer = () => "booked";
    nock(HOST).persist().post(ORDERS).reply(function reply(uri, raw, cb) {
      const body = typeof raw === "string" ? JSON.parse(raw) : raw;
      creates.push(body.merchant_order_id);
      const mode = answer(body, creates.length);
      if (mode === "timeout") {
        setTimeout(() => cb(null, bookedReply(body)), SLOW_MS);
        return;
      }
      if (mode === "500") return cb(null, [500, { message: "Server Error" }]);
      if (mode === "422") {
        return cb(null, [422, { message: "Please fix the given errors", type: "error", code: 422, errors: { recipient_address: ["bad"] } }]);
      }
      return cb(null, bookedReply(body));
    });
    nock(HOST).persist().post(/issue-token/).reply(function reply(uri) {
      others.push(`POST ${uri}`);
      return [200, TOKEN_BODY];
    });
    // Anything else (an order-info lookup, a status read) is recorded and answered empty
    nock(HOST).persist().post(/.*/).reply(function reply(uri) {
      others.push(`POST ${uri}`);
      return [200, {}];
    });
    nock(HOST).persist().get(/.*/).reply(function reply(uri) {
      others.push(`GET ${uri}`);
      return [200, {}];
    });
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
  });

  const perInvoice = () => creates.reduce((m, id) => ({ ...m, [id]: (m[id] || 0) + 1 }), {});
  // The invariant every case ends with: no merchant order id sent twice, each sent one sent once
  const expectNoDuplicates = (sent = []) => {
    const counts = perInvoice();
    expect(Math.max(0, ...Object.values(counts))).toBeLessThanOrEqual(1);
    sent.forEach((id) => expect(counts[id]).toBe(1));
  };
  // The token and the city list (the suggested destination of a single booking, review M2) are reads
  const nonTokenCalls = () => others.filter((c) => !c.includes("issue-token") && !c.includes("/city-list"));
  const newOrder = (over) => inT(() => Order.create(matchingOrder(over)));
  const load = (id) => inT(() => Shipment.findById(id).lean());
  const jobs = async (name) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed", "prioritized"])).filter((j) => j.name === name);
  const book = (orderId) => asOwner().post("/shipments").send({ orderId: String(orderId), provider: "pathao", overrides: {} });

  // Every automatic path that could act on an uncertain booking, run in turn: reconcile (plain
  // and forced), the sweeper and whatever it queues, the 30-minute expiry (before and after its
  // deadline) and staff's Check again.
  const runEverything = async (shipmentId) => {
    await inT(() => service.reconcile(shipmentId));
    await inT(() => service.reconcile(shipmentId, { force: true }));
    await testRedis().del(LOCK_KEY);
    await sweepReconcile({ now: new Date(Date.now() + 60 * MIN), redis: testRedis() });
    for (const job of await jobs("reconcile")) await inT(() => processReconcileJob(job));
    const s = await load(shipmentId);
    await inT(() => service.expireAwaitWebhook(shipmentId, { now: () => new Date(Date.now() + 10 * MIN) }));
    const after = s.awaitingWebhookUntil ? new Date(new Date(s.awaitingWebhookUntil).getTime() + MIN) : new Date(Date.now() + 31 * MIN);
    await inT(() => service.expireAwaitWebhook(shipmentId, { now: () => after }));
    await inT(() => service.expireAwaitWebhook(shipmentId, { now: () => after }));
    const check = await asOwner().post(`/shipments/${shipmentId}/check`).send({});
    expect(check.status).toBe(422);
    expect(check.body.code).toBe("ACTION_NOT_SUPPORTED");
  };

  const expectUncertainThenQuiet = async (res) => {
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ provider: "pathao", status: "unknown_booking" });
    expect(creates).toEqual([ORDER_INVOICE]);
    const id = res.body.data.id;
    await runEverything(id);
    expect(creates).toEqual([ORDER_INVOICE]);
    expect(nonTokenCalls()).toEqual([]);
    expect((await load(id)).status).toBe("unknown_booking");
    expectNoDuplicates([ORDER_INVOICE]);
  };

  it("(a) a write timeout answers 202; reconcile, the sweeper, the expiry and Check again send nothing more", async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    answer = () => "timeout";
    const order = await newOrder();
    await expectUncertainThenQuiet(await book(order._id));
  });

  it("(b) a 500 reply: the same, one create_order", async () => {
    answer = () => "500";
    const order = await newOrder();
    await expectUncertainThenQuiet(await book(order._id));
  });

  it("(c) the connection resets after the body went out: the same, one create_order", async () => {
    // nock's replyWithError never reaches axios on this Node; the reset is raised once the
    // request has been answered by the interceptor, so the body really was sent and counted
    const realRequest = axios.request.bind(axios);
    jest.spyOn(axios, "request").mockImplementation(async (config) => {
      const res = await realRequest(config);
      if (String(config.method).toLowerCase() === "post" && String(config.url).endsWith(ORDERS)) {
        throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
      }
      return res;
    });
    const order = await newOrder();
    await expectUncertainThenQuiet(await book(order._id));
  });

  it("(d) a crash between the lock and the send: unknown_booking, no create_order ever", async () => {
    jest.spyOn(getProvider("pathao"), "book").mockRejectedValueOnce(new Error("worker crashed"));
    const order = await newOrder();
    const res = await book(order._id);
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ provider: "pathao", status: "unknown_booking" });
    expect(creates).toEqual([]);
    await runEverything(res.body.data.id);
    expect(creates).toEqual([]);
    expect(nonTokenCalls()).toEqual([]);
    expectNoDuplicates();
  });

  it("(d') a real crash leaves it booking with a lapsed lease: the sweeper and reconcile park it, never send", async () => {
    const order = await newOrder();
    const p = await inT(() => service.prepareBooking(order._id, {}, { provider: "pathao" }));
    const past = () => new Date(Date.now() - 10 * MIN);
    const { shipment } = await inT(() => service.lockNew(p, { actor, now: past }));
    expect((await load(shipment._id)).status).toBe("booking");
    await testRedis().del(LOCK_KEY);
    const swept = await sweepReconcile({ now: new Date(), redis: testRedis() });
    expect(swept.queued).toBe(1);
    for (const job of await jobs("reconcile")) await inT(() => processReconcileJob(job));
    expect((await load(shipment._id)).status).toBe("unknown_booking");
    await runEverything(shipment._id);
    expect(creates).toEqual([]);
    expectNoDuplicates();
  });

  it("(e) two concurrent POST /shipments for one order: one create_order, one 409 SHIPMENT_EXISTS", async () => {
    answer = () => "booked";
    const order = await newOrder();
    // The first request is still waiting on Pathao while the second arrives
    nock.cleanAll();
    nock(HOST).persist().post(/issue-token/).reply(200, TOKEN_BODY);
    nock(HOST).persist().post(ORDERS).delay(200).reply((uri, raw) => {
      const body = typeof raw === "string" ? JSON.parse(raw) : raw;
      creates.push(body.merchant_order_id);
      return bookedReply(body);
    });
    const results = await Promise.all([book(order._id), book(order._id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409).body.code).toBe("SHIPMENT_EXISTS");
    expect(creates).toEqual([ORDER_INVOICE]);
    expect(await inT(() => Shipment.countDocuments({}))).toBe(1);
    expectNoDuplicates([ORDER_INVOICE]);
  });

  it("(f) a bulk of 20 with 5 timeouts, its chunk processed twice: 20 create_order requests", async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "150";
    const slow = [1, 5, 9, 13, 17].map(invoiceOf);
    answer = (body) => (slow.includes(body.merchant_order_id) ? "timeout" : "booked");
    const orders = await inT(() => makeOrders(20));
    const res = await asOwner().post("/shipments/bulk")
      .send({ orderIds: orders.map((o) => String(o._id)), provider: "pathao", options: { weightKg: 1 } });
    expect(res.status).toBe(202);
    const { batchId } = res.body.data;
    const first = await inT(() => bulk.processBulkChunk(batchId, { chunk: 0, round: 0 }));
    expect(first).toMatchObject({ booked: 15, checking: 5, failed: 0 });
    const again = await inT(() => bulk.processBulkChunk(batchId, { chunk: 0, round: 0 }));
    expect(again.result).toBe("done");
    // The timed-out replies are still on their way; let them land before counting
    await new Promise((r) => setTimeout(r, SLOW_MS));
    expect(creates).toHaveLength(20);
    expectNoDuplicates(orders.map((_, i) => invoiceOf(i)));

    // The five uncertain shipments, run through every automatic path, stay at one each
    const unknown = await inT(() => Shipment.find({ status: "unknown_booking" }).lean());
    expect(unknown.map((s) => s.invoice).sort()).toEqual([...slow].sort());
    for (const s of unknown) await runEverything(s._id);
    expect(creates).toHaveLength(20);
    expectNoDuplicates();
  }, 30000);

  it("(g) a sync and a reconcile job delivered again by BullMQ for Pathao shipments book nothing and only read order info", async () => {
    const booked = await newOrder();
    const res = await book(booked._id);
    expect(res.status).toBe(201);
    answer = () => "500";
    const uncertain = await newOrder({ invoiceId: "ORD-TEST-0002" });
    const res2 = await book(uncertain._id);
    expect(res2.status).toBe(202);
    expect(creates).toEqual([ORDER_INVOICE, "ORD-TEST-0002"]);
    others.length = 0;

    for (const shipmentId of [res.body.data.id, res2.body.data.id]) {
      for (let i = 0; i < 2; i += 1) {
        await inT(() => processCourierJob({ name: "sync", data: { shipmentId, reason: "poll" } }));
        await inT(() => processCourierJob({ name: "reconcile", data: { shipmentId } }));
      }
    }
    expect(creates).toEqual([ORDER_INVOICE, "ORD-TEST-0002"]);
    // P4: the booked parcel's safety-net poll reads its order info (read only, retried on a 500);
    // the uncertain one has no consignment id and is never read. Nothing else is sent.
    const calls = nonTokenCalls();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toBe(`GET /aladdin/api/v1/orders/${res.body.data.consignmentId}/info`);
    expectNoDuplicates([ORDER_INVOICE, "ORD-TEST-0002"]);
  });

  it("(h) Book again pressed in two tabs after the deadline: 2 create_order in all for that invoice", async () => {
    answer = () => "500";
    const order = await newOrder();
    const res = await book(order._id);
    expect(res.status).toBe(202);
    const id = res.body.data.id;
    await inT(() => Shipment.updateOne({ _id: id }, { $set: { awaitingWebhookUntil: new Date(Date.now() - MIN) } }));
    nock.cleanAll();
    nock(HOST).persist().post(/issue-token/).reply(200, TOKEN_BODY);
    nock(HOST).persist().post(ORDERS).delay(200).reply((uri, raw) => {
      const body = typeof raw === "string" ? JSON.parse(raw) : raw;
      creates.push(body.merchant_order_id);
      return bookedReply(body);
    });
    const again = () => asOwner().post(`/shipments/${id}/resolve`).send({ found: false });
    const results = await Promise.all([again(), again()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409).body.code).toBe("SHIPMENT_NOT_UNKNOWN");
    expect(creates).toEqual([ORDER_INVOICE, ORDER_INVOICE]);
    // A third press on the now-booked shipment is refused too
    expect((await again()).status).toBe(409);
    expect(creates).toHaveLength(2);
  });

  it("(i) retry of a Pathao unknown_booking is refused NOT_FAILED and sends nothing", async () => {
    answer = () => "500";
    const order = await newOrder();
    const res = await book(order._id);
    expect(res.status).toBe(202);
    const id = res.body.data.id;
    const retried = await asOwner().post(`/shipments/${id}/retry`).send({});
    expect(retried.status).toBe(422);
    expect(retried.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
    expect(retried.body.data.reasons[0].code).toBe("NOT_FAILED");
    await expect(inT(() => service.retry(id, { actor }))).rejects.toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE" });
    expect(creates).toEqual([ORDER_INVOICE]);
    expect(nonTokenCalls()).toEqual([]);
    expectNoDuplicates([ORDER_INVOICE]);
  });
});
