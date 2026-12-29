// Sprint 3 Task 9: an uncertain Pathao booking waits 30 minutes for its webhook (an await-webhook
// job), never a reconcile. Every Pathao and Steadfast host is mocked with nock.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { processCourierJob } = require("../../src/workers/courier.worker");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.unknown.example";
const ORDERS = "/aladdin/api/v1/orders";
const TOKEN = "/aladdin/api/v1/issue-token";
const FIXTURE = loadFixture("create-order");
const NOW = new Date("2026-06-01T10:00:00Z");
const MIN = 60000;

const matchingOrder = (over = {}) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "ORD-TEST-0001",
  shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
  ...over,
});

describe("an uncertain Pathao booking waits for its webhook (Task 9)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let actor;
  const { courierQueue } = require("../../src/queues/courier.queue");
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
    tenant = await tenantFactory.create({ slug: "pathaounknown" });
    owner = await createUserIn(tenant, { owner: true });
    actor = { id: owner._id, name: "Owner" };
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
  });

  const newOrder = (over) => inT(() => Order.create(matchingOrder(over)));
  const mockToken = () => nock(HOST).post(TOKEN).optionally().reply(200, loadFixture("token").body);
  const jobs = async (name) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed", "prioritized"])).filter((j) => j.name === name);
  const shipments = () => inT(() => Shipment.find({}).lean());
  const events = (id) => inT(() => ShipmentEvent.find({ shipment: id }).sort({ _id: 1 }).lean());

  const countOrders = () => {
    const sent = [];
    return { sent, record: (body) => { sent.push(body.merchant_order_id); return true; } };
  };

  const expectWaiting = async (count) => {
    const [s] = await shipments();
    expect(s).toMatchObject({ provider: "pathao", status: "unknown_booking", active: true });
    expect(new Date(s.awaitingWebhookUntil).getTime()).toBe(NOW.getTime() + 30 * MIN);
    expect(count.sent).toEqual(["ORD-TEST-0001"]);
    const waits = await jobs("await-webhook");
    expect(waits).toHaveLength(1);
    expect(waits[0].data).toMatchObject({ shipmentId: String(s._id) });
    expect(waits[0].opts.delay).toBe(30 * MIN);
    expect(waits[0].id).toBe(`await-webhook-${s._id}-${Math.floor((NOW.getTime() + 30 * MIN) / MIN)}`);
    expect(await jobs("reconcile")).toHaveLength(0);
    return s;
  };

  it("create-order times out: unknown_booking with a 30-minute window, one await-webhook job, no reconcile", async () => {
    const order = await newOrder();
    mockToken();
    const count = countOrders();
    // A real client timeout: the reply comes after the write timeout (replyWithError never
    // reaches axios here and the request hangs for the full default timeout)
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    nock(HOST).post(ORDERS, count.record).delay(1000).reply(200, FIXTURE.body);
    const result = await inT(() => service.bookOne(order._id, { actor, provider: "pathao", now: () => NOW }));
    expect(result.outcome).toBe("unknown");
    await expectWaiting(count);
  });

  it("a 500 reply is as uncertain: the same wait, no reconcile", async () => {
    const order = await newOrder();
    mockToken();
    const count = countOrders();
    nock(HOST).post(ORDERS, count.record).reply(500, { message: "Server Error" });
    await inT(() => service.bookOne(order._id, { actor, provider: "pathao", now: () => NOW }));
    await expectWaiting(count);
  });

  it("POST /shipments answers 202 with the shipment", async () => {
    const order = await newOrder();
    mockToken();
    nock(HOST).post(ORDERS).reply(500, { message: "Server Error" });
    const res = await api(app.server, { token: tokenFor(owner), tenant: "pathaounknown" })
      .post("/shipments").send({ orderId: String(order._id), provider: "pathao", overrides: {} });
    expect(res.status).toBe(202);
    expect(res.body.message).toBe("Pathao is slow to answer; we are checking the booking");
    expect(res.body.data).toMatchObject({ provider: "pathao", status: "unknown_booking" });
    expect(await jobs("reconcile")).toHaveLength(0);
    expect(await jobs("await-webhook")).toHaveLength(1);
  });

  it("a Steadfast unknown still schedules a reconcile only", async () => {
    const order = await newOrder({ invoiceId: "SL-UNKNOWN1" });
    nock(TEST_BASE_URL).post("/api/v1/create_order").reply(500, { status: 500, message: "Server Error" });
    const result = await inT(() => service.bookOne(order._id, { actor, provider: "steadfast", now: () => NOW }));
    expect(result.outcome).toBe("unknown");
    const [s] = await shipments();
    expect(s.awaitingWebhookUntil).toBeNull();
    expect(await jobs("reconcile")).toHaveLength(1);
    expect(await jobs("await-webhook")).toHaveLength(0);
  });

  describe("expireAwaitWebhook", () => {
    const waiting = async () => {
      const order = await newOrder();
      mockToken();
      nock(HOST).post(ORDERS).reply(500, { message: "Server Error" });
      await inT(() => service.bookOne(order._id, { actor, provider: "pathao", now: () => NOW }));
      const [s] = await shipments();
      return s;
    };
    const unconfirmedEvents = async (id) => (await events(id)).filter((e) => e.dedupeKey.startsWith("booking:unconfirmed:"));

    it("before the deadline: skipped, nothing written", async () => {
      const s = await waiting();
      const out = await inT(() => service.expireAwaitWebhook(s._id, { now: () => new Date(NOW.getTime() + 29 * MIN) }));
      expect(out.result).toBe("skipped");
      expect(await unconfirmedEvents(s._id)).toHaveLength(0);
    });

    it("after the deadline: one error event for staff and a socket update; a second run writes nothing", async () => {
      const s = await waiting();
      const publish = jest.spyOn(courierEvents, "publish");
      const pending = nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
      const later = () => new Date(NOW.getTime() + 31 * MIN);

      const out = await inT(() => service.expireAwaitWebhook(s._id, { now: later }));
      expect(out.result).toBe("unconfirmed");
      const [e] = await unconfirmedEvents(s._id);
      expect(e).toMatchObject({
        type: "error",
        source: "system",
        status: "unknown_booking",
        text: "Pathao did not confirm this booking. Search the Pathao portal for merchant order id ORD-TEST-0001.",
        dedupeKey: `booking:unconfirmed:${NOW.getTime() + 30 * MIN}`,
      });
      const fresh = (await shipments())[0];
      expect(fresh).toMatchObject({ status: "unknown_booking", reconcile: expect.objectContaining({ lastResult: "unconfirmed" }) });
      expect(publish.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.SHIPMENT_UPDATED)).toHaveLength(1);

      const again = await inT(() => service.expireAwaitWebhook(s._id, { now: later }));
      expect(again.result).toBe("skipped");
      expect(await unconfirmedEvents(s._id)).toHaveLength(1);
      expect(publish.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.SHIPMENT_UPDATED)).toHaveLength(1);
      // Never a courier call
      expect(pending.isDone()).toBe(false);
    });

    it("a shipment booked meanwhile is skipped", async () => {
      const s = await waiting();
      await inT(() => Shipment.updateOne({ _id: s._id }, { $set: { status: "booked", consignmentId: "DL1" } }));
      const out = await inT(() => service.expireAwaitWebhook(s._id, { now: () => new Date(NOW.getTime() + 31 * MIN) }));
      expect(out.result).toBe("skipped");
      expect(await unconfirmedEvents(s._id)).toHaveLength(0);
    });

    it("the worker routes an await-webhook job to it", async () => {
      const s = await waiting();
      await inT(() => Shipment.updateOne({ _id: s._id }, { $set: { awaitingWebhookUntil: new Date(Date.now() - MIN) } }));
      const out = await inT(() => processCourierJob({ name: "await-webhook", data: { shipmentId: String(s._id) } }));
      expect(out).toEqual({ result: "unconfirmed" });
      expect(await unconfirmedEvents(s._id)).toHaveLength(1);
    });
  });
});
