// Sprint 3 Task 14: the Steadfast-pinned modules (tracking, cancel request, recall, returns list,
// nightly tracking) leave a Pathao shipment alone: nothing is read from either courier for it and
// nothing about it changes. Since P4 the status sync, the refresh and the poll scheduler are
// provider-neutral: a Pathao parcel is read from Pathao only (order info), never from Steadfast,
// and its answer moves it forward only (rank guard). Every host is mocked (nock).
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
const service = require("../../src/service/couriers/shipment.service");
const shipmentSync = require("../../src/service/couriers/shipmentSync.service");
const courierReturn = require("../../src/service/couriers/courierReturn.service");
const { runPollScheduler } = require("../../src/jobs/courierPollScheduler.job");
const { runCourierNightly } = require("../../src/jobs/courierNightly.job");
const { processCourierJob } = require("../../src/workers/courier.worker");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.pinned.example";
const STEADFAST_ORIGIN = new URL(TEST_BASE_URL).origin;
const PAST = new Date(Date.now() - 3600000);

const order = (i) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: `ORD-PIN-000${i}`,
  shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
});

describe("Steadfast-pinned modules leave Pathao shipments alone (Task 14)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let pathao;
  let steadfast;
  let upstream;
  const inT = (fn) => runForTenant(tenant._id, fn);
  const { courierQueue } = require("../../src/queues/courier.queue");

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
    tenant = await tenantFactory.create({ slug: "pathaopinned" });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);

    // A booked Pathao parcel, out for delivery and due a poll
    const o = await inT(() => Order.create(order(1)));
    nock(HOST).post(/issue-token/).optionally().reply(200, loadFixture("token").body);
    nock(HOST).post("/aladdin/api/v1/orders").reply(200, loadFixture("create-order").body);
    const { shipment } = await inT(() => service.bookOne(o._id, { provider: "pathao", actor: { id: owner._id, name: "Owner" } }));
    pathao = await inT(() => Shipment.findByIdAndUpdate(
      shipment._id,
      { $set: { status: "in_transit", "sync.nextPollAt": PAST } },
      { new: true },
    ).lean());

    // A Steadfast parcel due the same poll, so the scheduler has something it may queue
    const o2 = await inT(() => Order.create(order(2)));
    steadfast = await inT(() => Shipment.create({
      order: o2._id,
      provider: "steadfast",
      invoice: "ORD-PIN-0002",
      attempt: 1,
      status: "in_transit",
      active: true,
      consignmentId: "SF-1",
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1" },
      codAmount: 1250,
      sync: { nextPollAt: PAST },
    }));
    nock.cleanAll();
    // From here on any request to either courier is recorded (and must not happen)
    upstream = [];
    const record = (req) => upstream.push(`${req.method} ${req.path}`);
    nock(HOST).persist().get(/.*/).reply(function r() { record(this.req); return [500, {}]; });
    nock(HOST).persist().post(/.*/).reply(function r() { record(this.req); return [500, {}]; });
    nock(STEADFAST_ORIGIN).persist().get(/.*/).reply(function r() { record(this.req); return [500, {}]; });
    nock(STEADFAST_ORIGIN).persist().post(/.*/).reply(function r() { record(this.req); return [500, {}]; });
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
  });

  const as = () => api(app.server, { token: tokenFor(owner), tenant: "pathaopinned" });
  const unchanged = async () => {
    const now = await inT(() => Shipment.findById(pathao._id).lean());
    expect(now.status).toBe("in_transit");
    expect(now.sync?.lastPolledAt ?? null).toBeNull();
    expect(now.cancelRequest ?? null).toBeNull();
    expect(now.returnRequest ?? null).toBeNull();
  };

  // P4: the safety-net poll covers a Pathao parcel too; each is queued for its own courier
  it("the poll scheduler queues the Steadfast parcel and the Pathao one", async () => {
    const enqueue = jest.fn(async () => true);
    const out = await runPollScheduler({ redis: testRedis(), enqueue });
    expect(out.result).toBe("done");
    const queued = enqueue.mock.calls.map(([s]) => String(s._id));
    expect(queued).toContain(String(steadfast._id));
    expect(queued).toContain(String(pathao._id));
  });

  // From here, Pathao's order info answers "Pending" and Steadfast must still never be asked
  const pathaoAnswers = () => {
    nock.cleanAll();
    const record = (req) => upstream.push(`${req.method} ${req.path}`);
    nock(HOST).post(/issue-token/).optionally().reply(200, loadFixture("token").body);
    nock(HOST).persist().get(/\/orders\/[^/]+\/info$/).reply(function r() { record(this.req); return [200, loadFixture("order-info").body]; });
    nock(STEADFAST_ORIGIN).persist().get(/.*/).reply(function r() { record(this.req); return [500, {}]; });
    nock(STEADFAST_ORIGIN).persist().post(/.*/).reply(function r() { record(this.req); return [500, {}]; });
  };
  const onlyPathaoInfo = () => {
    expect(upstream.length).toBeGreaterThan(0);
    for (const call of upstream) expect(call).toMatch(/^GET \/aladdin\/api\/v1\/orders\/[^/]+\/info$/);
  };
  // An older status ("Pending") never moves an in-transit parcel back
  const notMovedBack = async () => {
    const now = await inT(() => Shipment.findById(pathao._id).lean());
    expect(now.status).toBe("in_transit");
    expect(now.cancelRequest ?? null).toBeNull();
    expect(now.returnRequest ?? null).toBeNull();
  };

  it("POST /shipments/:id/refresh reads Pathao's order info only, and moves nothing back (P4)", async () => {
    pathaoAnswers();
    await as().post(`/shipments/${pathao._id}/refresh`).send().expect(200);
    onlyPathaoInfo();
    await notMovedBack();
  });

  it("cancel-request is 422 ACTION_NOT_SUPPORTED and records nothing", async () => {
    await inT(() => Shipment.updateOne({ _id: pathao._id }, { $set: { status: "booked" } }));
    const res = await as().post(`/shipments/${pathao._id}/cancel-request`).send({ reason: "Customer called" }).expect(422);
    expect(res.body.code).toBe("ACTION_NOT_SUPPORTED");
    const now = await inT(() => Shipment.findById(pathao._id).lean());
    expect(now.cancelRequest ?? null).toBeNull();
  });

  it("return-request is 422 ACTION_NOT_SUPPORTED with no courier request", async () => {
    const res = await as().post(`/shipments/${pathao._id}/return-request`).send({ reason: "Customer refused" }).expect(422);
    expect(res.body.code).toBe("ACTION_NOT_SUPPORTED");
    expect(upstream).toEqual([]);
    await unchanged();
  });

  it("a sync job for it reads Pathao only and moves nothing back (P4)", async () => {
    pathaoAnswers();
    const out = await inT(() => processCourierJob({ name: "sync", data: { shipmentId: String(pathao._id), reason: "poll" } }));
    expect(out.result).not.toBe("failed");
    onlyPathaoInfo();
    await notMovedBack();
    const now = await inT(() => Shipment.findById(pathao._id).lean());
    expect(now.sync.lastPolledAt).toBeInstanceOf(Date);
  });

  it("a tracking job and refreshTracking are skipped", async () => {
    const out = await inT(() => shipmentSync.refreshTracking(pathao._id));
    expect(out).toEqual({ result: "skipped", eventsAdded: 0 });
    const job = await inT(() => processCourierJob({ name: "tracking", data: { shipmentId: String(pathao._id) } }));
    expect(job?.result ?? "skipped").toBe("skipped");
    expect(upstream).toEqual([]);
  });

  it("syncShipment from a webhook reads Pathao only and moves nothing back (P4)", async () => {
    pathaoAnswers();
    const out = await inT(() => shipmentSync.syncShipment(pathao._id, { source: "webhook" }));
    expect(out.result).not.toBe("failed");
    onlyPathaoInfo();
    await notMovedBack();
  });

  it("the returns list counts and lists only Steadfast parcels", async () => {
    await inT(() => Shipment.updateOne({ _id: pathao._id }, { $set: { status: "cancelled", active: false } }));
    const out = await inT(() => courierReturn.listReturns({ tab: "coming-back" }));
    expect(out.items.map((i) => String(i.shipment._id))).not.toContain(String(pathao._id));
    expect(out.counts["coming-back"]).toBe(0);
  });

  it("the nightly tracking pass queues only Steadfast parcels", async () => {
    const tracking = jest.fn(async () => true);
    await runCourierNightly({
      redis: testRedis(),
      enqueue: { tenantSync: jest.fn(async () => true), payouts: jest.fn(async () => true), tracking },
    });
    const queued = tracking.mock.calls.map(([s]) => String(s._id));
    expect(queued).toContain(String(steadfast._id));
    expect(queued).not.toContain(String(pathao._id));
  });
});
