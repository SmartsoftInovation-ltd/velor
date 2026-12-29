// Pathao Sprint 03 Task 18: the new booking routes (POST /shipments with Pathao, /shipments/quote,
// /shipments/:id/resolve, /shipments/couriers, /shipments/couriers/pathao/stores and a Pathao
// /shipments/bulk) leak no secret in any answer, audit row or log, and stay inside the caller's
// own store. Every Pathao host is mocked (nock); nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { eventually } = require("../helpers/wait");
const { makeOrders } = require("../helpers/bulk");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { auditQueue } = require("../../src/queues/audit.queue");
const { courierQueue } = require("../../src/queues/courier.queue");
const { cache } = require("../../src/config/redis.config");
const { TEST_CREDS, TEST_WEBHOOK, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan, FULL_PHONE } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.bookingsec.example";
const ORDERS = "/aladdin/api/v1/orders";
const PRICE = "/aladdin/api/v1/merchant/price-plan";
const INFO = (cid) => `/aladdin/api/v1/orders/${cid}/info`;
const TOKEN = loadFixture("token").body;
const FIXTURE = loadFixture("create-order");
const ORDER_INFO = loadFixture("order-info");
const SECRETS = [
  TEST_CREDS.clientId, TEST_CREDS.clientSecret, TEST_CREDS.username, TEST_CREDS.password,
  TEST_WEBHOOK.secret, TEST_WEBHOOK.integration, TOKEN.access_token, TOKEN.refresh_token,
];
const QUOTE = { provider: "pathao", itemType: "parcel", deliverySpeed: "normal", weightKg: 0.5, cityId: 1, zoneId: 298 };
const PHONE = "01712345678";
const MIN = 60000;

const matchingOrder = (over = {}) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "ORD-TEST-0001",
  shippingInfo: { fullName: "Test Recipient", phone: PHONE, address: "House 1, Road 2, Dhanmondi, Dhaka" },
  ...over,
});

describe("Pathao booking routes: no secret leaks, no store crosses (Task 18)", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = () => api(ctx.server, { token: tokenFor(ownerA), tenant: "pbsec-a" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "pbsec-b" });
  // A's token with B's store header
  const aAsB = () => api(ctx.server, { token: tokenFor(ownerA), tenant: "pbsec-b" });

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    await courierQueue.close();
  });

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", {
      enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS,
      webhookSecret: TEST_WEBHOOK.secret, webhookIntegrationSecret: TEST_WEBHOOK.integration,
    });
  };

  beforeEach(async () => {
    await testRedis().flushdb();
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    A = await tenantFactory.create({ slug: "pbsec-a" });
    B = await tenantFactory.create({ slug: "pbsec-b" });
    ownerA = await createUserIn(A, { owner: true });
    ownerB = await createUserIn(B, { owner: true });
    await connect(A);
    await connect(B);
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);
    nock(HOST).persist().post(/issue-token/).reply(200, { ...TOKEN });
    nock(HOST).persist().get(/\/stores/).reply(200, loadFixture("stores").body);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  const wholeAnswer = (res) => JSON.stringify(res.body) + JSON.stringify(res.headers) + (res.text || "");
  const expectClean = (res) => {
    const text = wholeAnswer(res);
    SECRETS.forEach((secret) => expect(text).not.toContain(secret));
    return res;
  };
  const newOrder = (over) => inA(() => Order.create(matchingOrder(over)));
  const book = (as, orderId) => as().post("/shipments").send({ orderId: String(orderId), provider: "pathao", overrides: {} });
  // An A shipment Pathao never confirmed (create_order answered 500), its window already over
  const unconfirmedInA = async (invoiceId = "ORD-TEST-0001") => {
    const order = await newOrder({ invoiceId });
    nock(HOST).post(ORDERS).reply(500, { message: "Server Error" });
    const res = expectClean(await book(asA, order._id));
    expect(res.status).toBe(202);
    await inA(() => Shipment.updateOne({ _id: res.body.data.id }, { $set: { awaitingWebhookUntil: new Date(Date.now() - MIN) } }));
    return res.body.data.id;
  };
  const auditJobsFor = async (entityId) => (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
    .filter((j) => j.data.entity?.type === "shipment" && String(j.data.entity?.id) === String(entityId));

  describe("no secret in any answer", () => {
    it("POST /shipments with Pathao: booked, uncertain and refused", async () => {
      // The bearer token Pathao receives is the only secret on a create_order request
      const auth = [];
      const answer = (status, body) => function reply() {
        auth.push(this.req.headers.authorization);
        return [status, body];
      };
      nock(HOST).post(ORDERS).reply(answer(200, FIXTURE.body));
      expect(expectClean(await book(asA, (await newOrder())._id)).status).toBe(201);
      nock(HOST).post(ORDERS).reply(answer(500, { message: "Server Error" }));
      expect(expectClean(await book(asA, (await newOrder({ invoiceId: "ORD-TEST-0002" }))._id)).status).toBe(202);
      nock(HOST).post(ORDERS).reply(answer(422, {
        message: "Please fix the given errors", type: "error", code: 422,
        errors: { recipient_address: ["The recipient address is too short."] },
      }));
      expect(expectClean(await book(asA, (await newOrder({ invoiceId: "ORD-TEST-0003" }))._id)).status).toBe(422);
      expect(auth).toEqual(Array(3).fill(`Bearer ${TOKEN.access_token}`));
    });

    it("POST /shipments/quote: success, Pathao down, and a login Pathao refuses", async () => {
      nock(HOST).post(PRICE).reply(200, loadFixture("price-plan").body);
      expect(expectClean(await asA().post("/shipments/quote").send(QUOTE)).status).toBe(200);
      nock(HOST).post(PRICE).times(3).reply(500, { message: "Server Error" });
      expect(expectClean(await asA().post("/shipments/quote").send({ ...QUOTE, zoneId: 1 })).status).toBe(502);
      // A login refused with Pathao echoing the credentials it was sent
      nock.cleanAll();
      const login = nock(HOST).post(/issue-token/)
        .reply(401, { message: `bad ${TEST_CREDS.password} ${TEST_CREDS.clientSecret}`, type: "error", code: 401 });
      const tokens = await cache.keys(`t:${A._id}:courier:pathao:token:*`);
      expect(tokens.length).toBeGreaterThan(0);
      await cache.del(...tokens);
      const refused = expectClean(await asA().post("/shipments/quote").send({ ...QUOTE, zoneId: 2 }));
      expect(login.isDone()).toBe(true);
      expect(refused.status).toBeGreaterThanOrEqual(400);
    });

    it("POST /shipments/:id/resolve: found it, a mismatch and book again", async () => {
      const id = await unconfirmedInA();
      const other = { ...ORDER_INFO.body, data: { ...ORDER_INFO.body.data, merchant_order_id: "ORD-OTHER-9" } };
      nock(HOST).get(INFO("DL0000000001")).reply(200, other);
      expect(expectClean(await asA().post(`/shipments/${id}/resolve`).send({ found: true, consignmentId: "DL0000000001" })).status).toBe(422);
      nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
      expect(expectClean(await asA().post(`/shipments/${id}/resolve`).send({ found: false })).status).toBe(201);

      const id2 = await unconfirmedInA("ORD-TEST-0002");
      nock(HOST).get(INFO("DL0000000002")).reply(200, {
        ...ORDER_INFO.body, data: { ...ORDER_INFO.body.data, consignment_id: "DL0000000002", merchant_order_id: "ORD-TEST-0002" },
      });
      expect(expectClean(await asA().post(`/shipments/${id2}/resolve`).send({ found: true, consignmentId: "DL0000000002" })).status).toBe(200);
    });

    it("GET /shipments/couriers and GET /shipments/couriers/pathao/stores", async () => {
      const couriers = expectClean(await asA().get("/shipments/couriers").expect(200));
      expect(JSON.stringify(couriers.body)).not.toMatch(/clientSecret|password|accessToken|refreshToken/);
      expectClean(await asA().get("/shipments/couriers/pathao/stores").expect(200));
    });

    it("POST /shipments/bulk with Pathao and its batch view", async () => {
      const orders = await inA(() => makeOrders(2));
      const res = expectClean(await asA().post("/shipments/bulk")
        .send({ provider: "pathao", orderIds: orders.map((o) => String(o._id)), options: { weightKg: 1 } }));
      expect(res.status).toBe(202);
      expectClean(await asA().get(`/shipments/batches/${res.body.data.batchId}`).expect(200));
    });
  });

  describe("one store never reaches another's", () => {
    it("B cannot resolve A's shipment: 404, nothing changes, no Pathao call", async () => {
      const id = await unconfirmedInA();
      const sends = nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
      const info = nock(HOST).get(INFO("DL0000000001")).reply(200, ORDER_INFO.body);
      const again = expectClean(await asB().post(`/shipments/${id}/resolve`).send({ found: false }));
      expect(again.status).toBe(404);
      const found = expectClean(await asB().post(`/shipments/${id}/resolve`).send({ found: true, consignmentId: "DL0000000001" }));
      expect(found.status).toBe(404);
      expect(JSON.stringify(again.body) + JSON.stringify(found.body)).not.toContain("ORD-TEST-0001");
      expect(sends.isDone()).toBe(false);
      expect(info.isDone()).toBe(false);
      expect(await inA(() => Shipment.findById(id).lean())).toMatchObject({ status: "unknown_booking", consignmentId: null });
    });

    it("B's quote never reads A's cache key: B asks Pathao itself and writes under its own prefix", async () => {
      const plan = nock(HOST).post(PRICE).times(2).reply(200, loadFixture("price-plan").body);
      await asA().post("/shipments/quote").send(QUOTE).expect(200);
      const [keyA] = await cache.keys(`t:${A._id}:courier:pathao:quote:*`);
      expect(keyA).toBeDefined();
      const cachedA = await cache.get(keyA);

      const touched = [];
      for (const m of ["get", "set", "del", "exists"]) {
        const real = cache[m].bind(cache);
        jest.spyOn(cache, m).mockImplementation((key, ...rest) => {
          touched.push(String(key));
          return real(key, ...rest);
        });
      }
      await asB().post("/shipments/quote").send(QUOTE).expect(200);
      expect(plan.isDone()).toBe(true);
      expect(touched.filter((k) => k.includes(String(A._id)))).toEqual([]);
      const keysB = await cache.keys(`t:${B._id}:courier:pathao:quote:*`);
      expect(keysB).toHaveLength(1);
      expect(keysB[0]).not.toBe(keyA);
      expect(await cache.get(keyA)).toBe(cachedA);
    });

    it.each([
      ["post", "/shipments", () => ({ orderId: "6b0000000000000000000001", provider: "pathao", overrides: {} })],
      ["post", "/shipments/quote", () => QUOTE],
      ["post", "/shipments/:id/resolve", () => ({ found: false })],
      ["get", "/shipments/couriers", null],
      ["get", "/shipments/couriers/pathao/stores", null],
      ["post", "/shipments/bulk", () => ({ provider: "pathao", orderIds: ["6b0000000000000000000001"] })],
    ])("A's token with B's x-tenant: %s %s is refused with 401 and touches nothing", async (method, path, body) => {
      const sends = nock(HOST).post(/.*/).reply(200, {});
      const bShipment = await runForTenant(B._id, () => Shipment.create({
        order: "6b0000000000000000000001", provider: "pathao", invoice: "ORD-B-1", status: "unknown_booking", active: true,
        awaitingWebhookUntil: new Date(Date.now() - MIN),
        recipient: { name: "B Recipient", phone: PHONE, address: "House 9, Road 9, Dhaka" }, codAmount: 100,
      }));
      let req = aAsB()[method](path.replace(":id", String(bShipment._id)));
      if (body) req = req.send(body());
      const res = expectClean(await req);
      expect(res.status).toBe(401);
      expect(sends.isDone()).toBe(false);
      expect(await runForTenant(B._id, () => Shipment.findById(bShipment._id).lean())).toMatchObject({ status: "unknown_booking" });
      expect(await runForTenant(B._id, () => CourierBatch.countDocuments({}))).toBe(0);
      expect(await cache.keys(`t:${B._id}:courier:pathao:*`)).toEqual([]);
    });
  });

  describe("audit rows", () => {
    it("the resolve audit row holds ids and statuses only: no secret, phone, name or address", async () => {
      const id = await unconfirmedInA();
      nock(HOST).get(INFO("DL0000000001")).reply(200, ORDER_INFO.body);
      await asA().post(`/shipments/${id}/resolve`).send({ found: true, consignmentId: "DL0000000001" }).expect(200);
      await eventually(async () => {
        const rows = (await auditJobsFor(id)).filter((j) => j.data.action === "UPDATE");
        expect(rows).toHaveLength(1);
        const row = rows[0].data;
        expect(row.entity).toEqual({ type: "shipment", id: String(id), label: "ORD-TEST-0001" });
        expect(row.changes.map((c) => c.field).sort()).toEqual(["consignmentId", "resolved", "status"]);
        expect(row.changes.find((c) => c.field === "consignmentId")).toMatchObject({ after: "DL0000000001" });
        expect(row.changes.find((c) => c.field === "status").before).toBe("unknown_booking");
        const text = JSON.stringify(rows.map((j) => j.data));
        SECRETS.forEach((secret) => expect(text).not.toContain(secret));
        expect(text).not.toMatch(FULL_PHONE);
        expect(text).not.toContain("Test Recipient");
        expect(text).not.toContain("House 1, Road 2");
      });
    });

    it("the booking audit rows of a Pathao booking hold no secret or phone either", async () => {
      nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
      const res = await book(asA, (await newOrder())._id);
      expect(res.status).toBe(201);
      await eventually(async () => {
        const rows = await auditJobsFor(res.body.data.id);
        expect(rows.length).toBeGreaterThan(0);
        const text = JSON.stringify(rows.map((j) => j.data));
        SECRETS.forEach((secret) => expect(text).not.toContain(secret));
        expect(text).not.toMatch(FULL_PHONE);
      });
    });
  });
});
