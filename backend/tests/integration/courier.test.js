const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const Order = require("../../src/models/order.model");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const SteadFastCourier = require("../../src/service/couriers/steadFast/SteadFastCourier");
const { courierQueue } = require("../../src/queues/courier.queue");
const { auditQueue } = require("../../src/queues/audit.queue");
const { eventually } = require("../helpers/wait");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");

const TENANT_PATHAO = "https://pathao.tenant.example";
const SANDBOX_PATHAO = "https://courier-api-sandbox.pathao.com";
const STEADFAST = "https://steadfast.tenant.example/api/v1";

// Courier calls go to the store's configured courier account; every upstream
// HTTP call is mocked with nock, nothing reaches the network.
describe("courier routes (/courier)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    // useIntegrationApp resets process.env before each test, so the override is set here
    process.env.PATHAO_LIVE_BASE_URL = TENANT_PATHAO;
    tenant = await tenantFactory.create({ slug: "couriershop" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" });

  describe("Pathao city / zone / area lookups", () => {
    beforeEach(async () => {
      await settings.updateSection(tenant._id, "pathao", {
        enabled: true, environment: "live", clientId: "client-1", clientSecret: "dummy-secret", username: "u@shop.test", password: "dummy-pass", storeId: "77",
      });
      settings.clearSettingsCache();
    });

    // BUG-004: CityZone ignores the store's settings and always calls Pathao's
    // sandbox with credentials written into the source
    it("calls the store's own Pathao account, not the sandbox [BUG-004]", async () => {
      const tenantCall = nock(TENANT_PATHAO).post(/issue-token/, (body) => body.client_id === "client-1").reply(200, { access_token: "t", refresh_token: "r", expires_in: 3600 })
        .get(/city-list/).reply(200, { data: { data: [{ city_id: 1, city_name: "Dhaka" }] } });
      const sandbox = nock(SANDBOX_PATHAO).post(/issue-token/).reply(200, { access_token: "t", expires_in: 3600 }).get(/city-list/).reply(200, {});
      await as().get("/courier/cities").expect(200);
      expect(sandbox.isDone()).toBe(false);
      expect(tenantCall.isDone()).toBe(true);
    });

    it("an upstream 404 for an unknown city is a client error, not a 500 [BUG-004]", async () => {
      nock(SANDBOX_PATHAO).post(/issue-token/).reply(200, { access_token: "t", expires_in: 3600 }).get(/zone-list/).reply(404, { message: "not found" });
      nock(TENANT_PATHAO).post(/issue-token/).reply(200, { access_token: "t", expires_in: 3600 }).get(/zone-list/).reply(404, { message: "not found" });
      const res = await as().get("/courier/zone/999999");
      expect(res.status).toBeLessThan(500);
    });
  });

  describe("Steadfast booking", () => {
    let order;
    beforeEach(async () => {
      await settings.updateSection(tenant._id, "steadfast", { enabled: true, baseUrl: STEADFAST, apiKey: "dummy-key", secretKey: "dummy-secret" });
      settings.clearSettingsCache();
      order = await runForTenant(tenant._id, () =>
        Order.create({ items: [], totalAmount: 900, finalAmount: 960, paymentMethod: "cod", invoiceId: "INV-SF1", shippingInfo: { fullName: "Rahim", phone: "01712345678", address: "Dhaka" } }),
      );
    });

    it("sends the order to the store's Steadfast account with its credentials and COD amount", async () => {
      let sent;
      const scope = nock(STEADFAST, { reqheaders: { "Api-Key": "dummy-key", "Secret-Key": "dummy-secret" } })
        .post("/create_order", (body) => (sent = body))
        .reply(200, { status: 200, consignment: { tracking_code: "SF123", status: "in_review" } });
      const res = await as().post("/courier/steadfast-create-order").send({ orderId: order._id.toString() });
      expect(scope.isDone()).toBe(true);
      expect(res.headers.deprecation).toBe("true");
      expect(res.headers.link).toBe(`<${process.env.BASE_URL || "/api/v1"}/shipments>; rel="successor-version"`);
      expect(sent).toMatchObject({ invoice: "INV-SF1", recipient_phone: "01712345678", cod_amount: 960 });
    });

    // BUG-073: after Steadfast accepts the consignment the order is saved with
    // orderStatus "COURIER_<status>", outside the schema enum: the save fails,
    // the API answers 500 and the tracking code is lost (a retry books twice)
    test.failing("records the tracking code after a successful booking [BUG-073]", async () => {
      nock(STEADFAST).post("/create_order").reply(200, { status: 200, consignment: { tracking_code: "SF123", status: "in_review" } });
      const res = await as().post("/courier/steadfast-create-order").send({ orderId: order._id.toString() });
      expect(res.status).toBe(201);
      const stored = await runForTenant(tenant._id, () => Order.findById(order._id).lean());
      expect(stored.courier.trackingId).toBe("SF123");
    });

    // F1: a store without courierV2 keeps the legacy route exactly as it was: the legacy
    // handler is reached for any body (no Joi), with a Deprecation header and no Shipment
    it("courierV2 off: both routes reach the legacy SteadFastCourier, unchanged, with the Deprecation header", async () => {
      const single = jest.spyOn(SteadFastCourier.prototype, "createOrder").mockResolvedValue({ legacy: "single" });
      const bulk = jest.spyOn(SteadFastCourier.prototype, "bulkCreateOrders").mockResolvedValue([{ legacy: "bulk" }]);
      try {
        const one = await as().post("/courier/steadfast-create-order").send({ orderId: "x", merchantId: "m1" });
        expect(one.status).toBe(201);
        expect(one.headers.deprecation).toBe("true");
        expect(one.body).toMatchObject({ message: "Steadfast order created", data: { legacy: "single" } });
        expect(single).toHaveBeenCalledWith("x");

        const many = await as().post("/courier/steadfast-bulk-create-orders").send({ orderIds: [] });
        expect(many.status).toBe(201);
        expect(many.headers.deprecation).toBe("true");
        expect(many.body).toMatchObject({ message: "Steadfast bulk orders created", data: [{ legacy: "bulk" }] });
        expect(bulk).toHaveBeenCalledWith([]);
      } finally {
        single.mockRestore();
        bulk.mockRestore();
      }
      expect(await runForTenant(tenant._id, () => Shipment.countDocuments({}))).toBe(0);
    });

    it("422 COURIER_NOT_CONFIGURED when the store has no Steadfast account", async () => {
      await settings.updateSection(tenant._id, "steadfast", { enabled: false });
      settings.clearSettingsCache();
      const res = await as().post("/courier/steadfast-create-order").send({ orderId: order._id.toString() }).expect(422);
      expect(res.body.code).toBe("COURIER_NOT_CONFIGURED");
    });
  });

  // Sprint 3 Task 8 (F1): for a courierV2 store the legacy routes book through ShipmentService
  describe("Steadfast booking through ShipmentService (courierV2 stores)", () => {
    const ORIGIN = new URL(TEST_BASE_URL).origin;
    const CREATE = "/api/v1/create_order";
    const INVOICE = "SL-1A2B3C4D";
    const REQUEST_BODY = loadFixture("create_order.request").body;
    const reply = (name) => {
      const f = loadFixture(name);
      return [f.httpStatus, f.body];
    };
    // The fixture order from sprint-02-tasks.md Global Constraints
    const fixtureOrder = (over = {}) => ({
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
      ...over,
    });
    const connect = async (t, extra = {}) => {
      await settings.updateSection(t._id, "steadfast", {
        enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true, ...extra,
      });
      settings.clearSettingsCache();
    };
    const inA = (fn) => runForTenant(tenant._id, fn);
    const newOrder = (over) => inA(() => Order.create(fixtureOrder(over)));
    const shipments = () => inA(() => Shipment.find({}).lean());
    const create = (body, client = as()) => client.post("/courier/steadfast-create-order").send(body);
    const bulk = (body, client = as()) => client.post("/courier/steadfast-bulk-create-orders").send(body);
    const auditCreates = async () => (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
      .filter((j) => j.data.entity?.type === "shipment" && j.data.action === "CREATE");

    beforeEach(async () => {
      await connect(tenant);
      await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    });
    afterEach(() => {
      delete process.env.COURIER_LEGACY_PROXY;
      delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
    });

    it("records the tracking code after a successful booking [BUG-073]", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const res = await create({ orderId: String(order._id) });
      expect(res.status).toBe(201);
      expect(res.headers.deprecation).toBe("true");
      expect(res.body.data).toMatchObject({ status: "booked", trackingCode: "15BAEB8A", invoice: INVOICE });

      const stored = await inA(() => Order.findById(order._id).lean());
      expect(stored.courier.trackingId).toBe("15BAEB8A");
      expect(stored.orderStatus).toBe("Confirmed");
      const all = await shipments();
      expect(all).toHaveLength(1);
      expect(all[0].source).toBe("dashboard");
    });

    it("calls the store's own Steadfast account with its keys and the fixture body; merchantId is ignored", async () => {
      const order = await newOrder();
      const sf = nock(ORIGIN, { reqheaders: { "Api-Key": TEST_KEYS.apiKey, "Secret-Key": TEST_KEYS.secretKey } })
        .post(CREATE, REQUEST_BODY).reply(...reply("create_order.success"));
      const res = await create({ orderId: String(order._id), merchantId: "anything" });
      expect(res.status).toBe(201);
      expect(sf.isDone()).toBe(true);
      await eventually(async () => {
        const jobs = await auditCreates();
        expect(jobs).toHaveLength(1);
        expect(jobs[0].data).toMatchObject({ entity: { label: INVOICE }, after: { status: "booked", invoice: INVOICE, codAmount: 1060 } });
      });
    });

    it("422 COURIER_NOT_CONFIGURED when Steadfast is not enabled", async () => {
      await connect(tenant, { enabled: false });
      const order = await newOrder();
      const res = await create({ orderId: String(order._id) });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("COURIER_NOT_CONFIGURED");
      expect(res.headers.deprecation).toBe("true");
      expect(await shipments()).toEqual([]);
    });

    it("a double click gives [201, 409] and one Steadfast call", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).once().delay(300).reply(...reply("create_order.success"));
      const [r1, r2] = await Promise.all([create({ orderId: String(order._id) }), create({ orderId: String(order._id) })]);
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      expect(nock.isDone()).toBe(true);
      expect(await shipments()).toHaveLength(1);
    });

    it("a write timeout answers 202 and queues one reconcile job", async () => {
      process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
      const res = await create({ orderId: String(order._id) });
      expect(res.status).toBe(202);
      expect(res.headers.deprecation).toBe("true");
      expect(res.body.data.status).toBe("unknown_booking");
      const jobs = (await courierQueue.getDelayed()).filter((j) => j.data.shipmentId === res.body.data.id);
      expect(jobs).toHaveLength(1);
    });

    it("400 (Joi) on a missing or malformed orderId and on bad bulk id lists", async () => {
      const order = await newOrder();
      const oid = String(order._id);
      for (const body of [{}, { orderId: "x" }]) {
        const res = await create(body);
        expect(res.status).toBe(400);
        expect(res.headers.deprecation).toBe("true");
      }
      const many = Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(24, "0"));
      for (const body of [{}, { orderIds: [] }, { orderIds: many }, { orderIds: [oid, oid] }]) {
        expect((await bulk(body)).status).toBe(400);
      }
      expect(await shipments()).toEqual([]);
    });

    it("bulk books each order in turn and answers one row per order, in request order", async () => {
      const booked = await newOrder();
      const badPhone = await newOrder({ invoiceId: "SL-22222222", shippingInfo: { ...fixtureOrder().shippingInfo, phone: "12345" } });
      const pending = await newOrder({ invoiceId: "SL-33333333", orderStatus: "Pending" });
      nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.success"));
      const ids = [booked, badPhone, pending].map((o) => String(o._id));
      const res = await bulk({ orderIds: ids, merchantId: "anything" });
      expect(res.status).toBe(201);
      expect(res.headers.deprecation).toBe("true");
      expect(res.body.message).toBe("Steadfast bulk orders created");
      expect(res.body.data).toEqual([
        { orderId: ids[0], invoice: INVOICE, trackingId: "15BAEB8A", status: "booked" },
        { orderId: ids[1], error: expect.any(String), code: "COURIER_VALIDATION_FAILED" },
        { orderId: ids[2], error: expect.any(String), code: "SHIPMENT_NOT_ELIGIBLE" },
      ]);
      expect(nock.isDone()).toBe(true);
      expect(await shipments()).toHaveLength(1);
      // One audit CREATE per booked shipment, the same entry POST /shipments writes
      await eventually(async () => {
        const jobs = await auditCreates();
        expect(jobs).toHaveLength(1);
        expect(jobs[0].data).toMatchObject({
          entity: { type: "shipment", label: INVOICE },
          after: { status: "booked", invoice: INVOICE, consignmentId: "1424107", codAmount: 1060 },
        });
      });
    });

    it("rollback: COURIER_LEGACY_PROXY=false sends both routes to the legacy class, with the Deprecation header and no Shipment", async () => {
      process.env.COURIER_LEGACY_PROXY = "false";
      const single = jest.spyOn(SteadFastCourier.prototype, "createOrder").mockResolvedValue({ legacy: "single" });
      const many = jest.spyOn(SteadFastCourier.prototype, "bulkCreateOrders").mockResolvedValue([{ legacy: "bulk" }]);
      try {
        const order = await newOrder();
        const one = await create({ orderId: String(order._id) });
        expect(one.status).toBe(201);
        expect(one.headers.deprecation).toBe("true");
        expect(one.body).toMatchObject({ message: "Steadfast order created", data: { legacy: "single" } });
        expect(single).toHaveBeenCalledWith(String(order._id));
        const b = await bulk({ orderIds: [String(order._id)] });
        expect(b.status).toBe(201);
        expect(b.headers.deprecation).toBe("true");
        expect(many).toHaveBeenCalledWith([String(order._id)]);
      } finally {
        single.mockRestore();
        many.mockRestore();
      }
      expect(await shipments()).toEqual([]);
    });

    it("courier-delivery:view alone gets 403 on both routes", async () => {
      const order = await newOrder();
      const viewer = api(ctx.server, { token: tokenFor(await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } })), tenant: "couriershop" });
      expect((await create({ orderId: String(order._id) }, viewer)).status).toBe(403);
      expect((await bulk({ orderIds: [String(order._id)] }, viewer)).status).toBe(403);
      expect(await shipments()).toEqual([]);
    });

    it("tenant isolation: another store's owner gets 404 Order not found, with no HTTP and no Shipment", async () => {
      const other = await tenantFactory.create({ slug: "othershop" });
      await connect(other);
      const otherOwner = await createUserIn(other, { owner: true });
      const asOther = api(ctx.server, { token: tokenFor(otherOwner), tenant: "othershop" });
      const order = await newOrder();
      const sf = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const res = await create({ orderId: String(order._id) }, asOther);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Order not found");
      expect(sf.isDone()).toBe(false);
      expect(await shipments()).toEqual([]);
      expect(await runForTenant(other._id, () => Shipment.countDocuments({}))).toBe(0);
    });
  });
});
