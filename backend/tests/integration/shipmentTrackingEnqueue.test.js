const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");

let seq = 0;
const fixtureOrder = (over = {}) => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "SL-1A2B3C4D",
  shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
  ...over,
});

describe("GET /shipments/:id/events enqueues a background tracking fetch when stale (H10)", () => {
  const ctx = useIntegrationApp();
  let A;
  let ownerA;
  const { courierQueue } = require("../../src/queues/courier.queue");
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = () => api(ctx.server, { token: tokenFor(ownerA), tenant: "couriershop" });
  const trackingJobs = async (id) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed"]))
      .filter((j) => j.name === "tracking" && j.data.shipmentId === String(id));
  const make = async (over = {}) => {
    const o = await inA(() => Order.create(fixtureOrder({ invoiceId: `SL-H10${seq + 1}` })));
    const s = await inA(() => Shipment.create({
      order: o._id, provider: "steadfast", invoice: o.invoiceId, status: "booked", active: true,
      providerStatus: "in_review", consignmentId: `C${++seq}`, trackingCode: "15BAEB8A", bookedAt: new Date(),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060, source: "dashboard", ...over,
    }));
    return s._id;
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });
  beforeEach(async () => {
    await testRedis().flushdb();
    A = await tenantFactory.create({ slug: "couriershop" });
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => nock.cleanAll());

  it("13. never fetched: one tracking job, no HTTP in the request, the answer unchanged", async () => {
    const id = await make();
    const res = await asA().get(`/shipments/${id}/events`);
    expect(res.status).toBe(200);
    expect(res.body.data.trackingFetchedAt).toBeNull();
    expect(res.body.data.items).toEqual([]);
    expect(nock.pendingMocks()).toHaveLength(0);
    expect(await inA(() => CourierApiLog.countDocuments({}))).toBe(0);
    const jobs = await trackingJobs(id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].data).toEqual({ shipmentId: String(id), tenantId: String(A._id) });
    // A second look in the same 5-minute slot adds no second job
    await asA().get(`/shipments/${id}/events`);
    expect(await trackingJobs(id)).toHaveLength(1);
  });

  it("13. fetched a minute ago: nothing is enqueued; five minutes ago: one job", async () => {
    const fresh = await make({ sync: { trackingFetchedAt: new Date(Date.now() - 60000) } });
    expect((await asA().get(`/shipments/${fresh}/events`)).status).toBe(200);
    expect(await trackingJobs(fresh)).toHaveLength(0);
    const old = await make({ sync: { trackingFetchedAt: new Date(Date.now() - 6 * 60000) } });
    await asA().get(`/shipments/${old}/events`);
    expect(await trackingJobs(old)).toHaveLength(1);
  });

  it("13. a shipment that cannot be refreshed, or a down queue, changes nothing about the answer", async () => {
    const cancelled = await make({ status: "cancelled", active: false });
    expect((await asA().get(`/shipments/${cancelled}/events`)).status).toBe(200);
    expect(await trackingJobs(cancelled)).toHaveLength(0);
    const id = await make();
    jest.spyOn(courierQueue, "add").mockRejectedValueOnce(new Error("redis down"));
    const res = await asA().get(`/shipments/${id}/events`);
    expect(res.status).toBe(200);
  });
});
