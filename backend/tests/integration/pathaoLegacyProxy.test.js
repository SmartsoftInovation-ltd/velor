// Sprint 3 Task 15: the legacy /courier Pathao routes proxy to the new booking and location
// handlers. Each answers with Deprecation: true (even a 401); a courierV2 store books through
// ShipmentService; COURIER_LEGACY_PROXY=false reaches the legacy handlers. Every host is mocked.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { cache } = require("../../src/config/redis.config");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const PathaoCourier = require("../../src/service/couriers/PathaoCourier");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.legacyproxy.example";
const ORDERS = "/aladdin/api/v1/orders";
const BASE = process.env.BASE_URL || "/api/v1";

const ROUTES = [
  ["post", "/courier/pathao-create-order", "/shipments"],
  ["post", "/courier/pathao-bulk-create-orders", "/shipments/bulk"],
  ["get", "/courier/order-shortinfo/DL0000000001", "/shipments/:id"],
  ["get", "/courier/cities", "/courier-locations/pathao/cities"],
  ["get", "/courier/zone/1", "/courier-locations/pathao/cities/:cityId/zones"],
  ["get", "/courier/areas/298", "/courier-locations/pathao/zones/:zoneId/areas"],
];

const newOrder = (i = 1) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: `ORD-LEG-000${i}`,
  shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
});

describe("legacy Pathao routes proxy to the new handlers (Task 15)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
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

  const connect = async ({ courierV2 = true } = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
  };

  beforeEach(async () => {
    await testRedis().flushdb();
    const stale = await cache.keys("p:courier:pathao:loc:*");
    if (stale.length) await cache.del(...stale);
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    tenant = await tenantFactory.create({ slug: "pathaolegacy" });
    owner = await createUserIn(tenant, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
    delete process.env.COURIER_LEGACY_PROXY;
  });

  const as = (token = tokenFor(owner)) => api(app.server, { token, tenant: "pathaolegacy" });
  const mockToken = () => nock(HOST).post(/issue-token/).optionally().times(3).reply(200, loadFixture("token").body);

  it.each(ROUTES)("%s %s carries Deprecation: true and its successor, even on 401", async (method, path, successor) => {
    const res = await api(app.server, { tenant: "pathaolegacy" })[method](path).send({});
    expect(res.status).toBe(401);
    expect(res.headers.deprecation).toBe("true");
    expect(res.headers.link).toBe(`<${BASE}${successor}>; rel="successor-version"`);
  });

  it("v2 store: pathao-create-order books through ShipmentService, never the legacy PathaoCourier", async () => {
    await connect();
    const legacy = jest.spyOn(PathaoCourier.prototype, "createOrder");
    const order = await inT(() => Order.create(newOrder()));
    mockToken();
    const sent = [];
    nock(HOST).post(ORDERS, (b) => { sent.push(b); return true; }).reply(200, loadFixture("create-order").body);

    const res = await as().post("/courier/pathao-create-order").send({ orderId: String(order._id), merchantId: "ignored" });
    expect(res.status).toBe(201);
    expect(res.headers.deprecation).toBe("true");
    expect(res.body.data).toMatchObject({ provider: "pathao", consignmentId: "DL0000000001" });
    expect(legacy).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    const shipments = await inT(() => Shipment.find({}).lean());
    expect(shipments).toHaveLength(1);
    expect(shipments[0]).toMatchObject({ provider: "pathao", invoice: "ORD-LEG-0001" });
  });

  it("v2 store: pathao-create-order checks the body (400 for a bad order id)", async () => {
    await connect();
    await as().post("/courier/pathao-create-order").send({ orderId: "x" }).expect(400);
  });

  it("v2 store: pathao-bulk-create-orders books each order through bookOne, one row per order", async () => {
    await connect();
    const legacy = jest.spyOn(PathaoCourier.prototype, "bulkOrderByIds");
    const a = await inT(() => Order.create(newOrder(1)));
    const b = await inT(() => Order.create(newOrder(2)));
    mockToken();
    const sent = [];
    const body = loadFixture("create-order").body;
    nock(HOST).persist().post(ORDERS, (x) => { sent.push(x.merchant_order_id); return true; })
      .reply((uri, req) => [200, { ...body, data: { ...body.data, consignment_id: `DL-${req.merchant_order_id}` } }]);

    const res = await as().post("/courier/pathao-bulk-create-orders").send({ orderIds: [String(a._id), String(b._id)] });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Pathao bulk orders created");
    expect(res.body.data).toEqual([
      { orderId: String(a._id), invoice: "ORD-LEG-0001", trackingId: "DL-ORD-LEG-0001", status: expect.any(String) },
      { orderId: String(b._id), invoice: "ORD-LEG-0002", trackingId: "DL-ORD-LEG-0002", status: expect.any(String) },
    ]);
    expect(sent).toEqual(["ORD-LEG-0001", "ORD-LEG-0002"]);
    expect(legacy).not.toHaveBeenCalled();
  });

  it("non-v2 store: pathao-create-order and the bulk route reach the legacy handlers", async () => {
    await connect({ courierV2: false });
    const single = jest.spyOn(PathaoCourier.prototype, "createOrder").mockResolvedValue({ legacy: "single" });
    const many = jest.spyOn(PathaoCourier.prototype, "bulkOrderByIds").mockResolvedValue([{ legacy: "bulk" }]);
    const order = await inT(() => Order.create(newOrder()));
    const one = await as().post("/courier/pathao-create-order").send({ orderId: String(order._id) });
    expect(one.status).toBe(201);
    expect(one.headers.deprecation).toBe("true");
    expect(one.body.data).toEqual({ legacy: "single" });
    expect(single).toHaveBeenCalled();
    const bulk = await as().post("/courier/pathao-bulk-create-orders").send({ orderIds: [String(order._id)] });
    expect(bulk.status).toBe(201);
    expect(many).toHaveBeenCalled();
    expect(await inT(() => Shipment.countDocuments())).toBe(0);
  });

  it("COURIER_LEGACY_PROXY=false: all six routes reach the legacy handlers", async () => {
    await connect();
    process.env.COURIER_LEGACY_PROXY = "false";
    const create = jest.spyOn(PathaoCourier.prototype, "createOrder").mockResolvedValue({ legacy: "single" });
    const many = jest.spyOn(PathaoCourier.prototype, "bulkOrderByIds").mockResolvedValue([{ legacy: "bulk" }]);
    const info = jest.spyOn(PathaoCourier.prototype, "getOrderInfo").mockResolvedValue({ legacy: "info" });
    const cityZone = require("../../src/service/couriers/courierCityZone");
    const cities = jest.spyOn(cityZone.prototype, "getCities").mockResolvedValue({ legacy: "cities" });
    const zones = jest.spyOn(cityZone.prototype, "getZones").mockResolvedValue({ legacy: "zones" });
    const areas = jest.spyOn(cityZone.prototype, "getAreas").mockResolvedValue({ legacy: "areas" });
    const order = await inT(() => Order.create(newOrder()));

    await as().post("/courier/pathao-create-order").send({ orderId: String(order._id) }).expect(201);
    await as().post("/courier/pathao-bulk-create-orders").send({ orderIds: [String(order._id)] }).expect(201);
    expect((await as().get("/courier/order-shortinfo/123").expect(200)).body.data).toEqual({ legacy: "info" });
    expect((await as().get("/courier/cities").expect(200)).body.data).toEqual({ legacy: "cities" });
    expect((await as().get("/courier/zone/1").expect(200)).body.data).toEqual({ legacy: "zones" });
    expect((await as().get("/courier/areas/298").expect(200)).body.data).toEqual({ legacy: "areas" });
    for (const spy of [create, many, info, cities, zones, areas]) expect(spy).toHaveBeenCalled();
  });

  it("/courier/cities answers the legacy shape from the platform cache (second call: no upstream)", async () => {
    await connect({ courierV2: false });
    mockToken();
    const upstream = nock(HOST).get(/\/city-list$/).once().reply(200, loadFixture("cities").body);
    const first = await as().get("/courier/cities").expect(200);
    const second = await as().get("/courier/cities").expect(200);
    expect(upstream.isDone()).toBe(true);
    expect(first.headers.deprecation).toBe("true");
    expect(first.body.data).toEqual({ data: { data: [{ city_id: 1, city_name: "Dhaka" }] } });
    expect(second.body.data).toEqual(first.body.data);
  });

  it("/courier/zone and /courier/areas map zone and area fields back", async () => {
    await connect();
    mockToken();
    nock(HOST).get(/\/cities\/1\/zone-list$/).reply(200, loadFixture("zones").body);
    nock(HOST).get(/\/zones\/298\/area-list$/).reply(200, loadFixture("areas").body);
    const zones = await as().get("/courier/zone/1").expect(200);
    expect(zones.body.data.data.data[0]).toEqual({ zone_id: expect.any(Number), zone_name: expect.any(String) });
    const areas = await as().get("/courier/areas/298").expect(200);
    expect(areas.body.data.data.data).toEqual([
      { area_id: 37, area_name: "Bonolota", home_delivery_available: true, pickup_available: true },
    ]);
  });

  it("a location id that is not a positive integer is 400 with no upstream request", async () => {
    await connect();
    const upstream = nock(HOST).get(/.*/).reply(200, {});
    await as().get("/courier/zone/abc").expect(400);
    await as().get("/courier/areas/0").expect(400);
    expect(upstream.isDone()).toBe(false);
  });

  it("v2 store: short-info of an unknown consignment is 404 with no upstream request", async () => {
    await connect();
    const upstream = nock(HOST).get(/.*/).reply(200, {});
    const res = await as().get("/courier/order-shortinfo/DL-UNKNOWN").expect(404);
    expect(res.headers.deprecation).toBe("true");
    expect(upstream.isDone()).toBe(false);
  });

  it("v2 store: short-info of a stored Pathao consignment reads Pathao's order info", async () => {
    await connect();
    const order = await inT(() => Order.create(newOrder()));
    mockToken();
    nock(HOST).post(ORDERS).reply(200, loadFixture("create-order").body);
    await as().post("/shipments").send({ orderId: String(order._id), provider: "pathao" }).expect(201);
    const info = loadFixture("order-info");
    nock(HOST).get(/\/orders\/DL0000000001\/info$/).reply(200, info.body);
    const res = await as().get("/courier/order-shortinfo/DL0000000001").expect(200);
    expect(res.body.data).toEqual({
      consignment_id: expect.any(String),
      merchant_order_id: expect.anything(),
      order_status: expect.anything(),
      order_status_slug: expect.anything(),
      updated_at: expect.anything(),
    });
    expect(Object.keys(res.body.data).sort()).toEqual(["consignment_id", "merchant_order_id", "order_status", "order_status_slug", "updated_at"]);
  });
});
