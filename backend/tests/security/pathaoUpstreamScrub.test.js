// Pathao's own error text (body.message and errors on a 4xx/5xx) reaches shipment.error and the
// API answer. If Pathao ever echoes the bearer token, refresh token, client id/secret, login email
// or password, none of them may be stored, answered or logged. Every Pathao host is mocked (nock).
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { courierQueue } = require("../../src/queues/courier.queue");
const { TEST_CREDS, TEST_WEBHOOK, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

const TOKEN = loadFixture("token").body;
const SECRETS = [
  TOKEN.access_token, TOKEN.refresh_token,
  TEST_CREDS.clientId, TEST_CREDS.clientSecret, TEST_CREDS.username, TEST_CREDS.password,
];
useLogScan({ secrets: SECRETS });

const HOST = "https://pathao.scrub.example";
const ORDERS = "/aladdin/api/v1/orders";
const ECHO = `Bearer ${TOKEN.access_token} refresh=${TOKEN.refresh_token} client=${TEST_CREDS.clientId}:` +
  `${TEST_CREDS.clientSecret} login=${TEST_CREDS.username}/${TEST_CREDS.password}`;

describe("Pathao upstream error text never carries credentials", () => {
  const ctx = useIntegrationApp();
  let A;
  let owner;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = () => api(ctx.server, { token: tokenFor(owner), tenant: "pscrub-a" });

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
    A = await tenantFactory.create({ slug: "pscrub-a" });
    owner = await createUserIn(A, { owner: true });
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(A._id, "pathao", {
      enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS,
      webhookSecret: TEST_WEBHOOK.secret, webhookIntegrationSecret: TEST_WEBHOOK.integration,
    });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);
    nock(HOST).persist().post(/issue-token/).reply(200, { ...TOKEN });
    nock(HOST).persist().get(/\/stores/).reply(200, loadFixture("stores").body);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  const newOrder = (invoiceId) => inA(() => Order.create({
    items: [{ name: "Test item", quantity: 1 }],
    totalAmount: 1250, finalAmount: 1250, paymentMethod: "cod", orderStatus: "Confirmed", invoiceId,
    shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
  }));
  const book = async (invoiceId) => {
    const order = await newOrder(invoiceId);
    return asA().post("/shipments").send({ orderId: String(order._id), provider: "pathao", overrides: {} });
  };
  const expectClean = (label, value) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    for (const s of SECRETS) expect(`${label}: ${text}`).not.toContain(s);
  };
  const storedShipment = (id) => inA(() => Shipment.findById(id).lean());

  it("a 500 echoing the token and secrets: the 202 answer and the stored shipment hold none of them", async () => {
    nock(HOST).post(ORDERS).reply(500, { message: ECHO });
    const res = await book("ORD-SCRUB-0001");
    expect(res.status).toBe(202);
    expectClean("answer", JSON.stringify(res.body) + (res.text || ""));
    const shipment = await storedShipment(res.body.data.id);
    expect(shipment.error).toBeTruthy();
    expect(shipment.error.message).toContain("[redacted]");
    expectClean("shipment", shipment);
    expectClean("events", await inA(() => ShipmentEvent.find({}).lean()));
  });

  it("a 422 echoing them in message and errors: the 422 answer and the stored shipment hold none", async () => {
    nock(HOST).post(ORDERS).reply(422, {
      message: ECHO, type: "error", code: 422, errors: { recipient_address: [ECHO] },
    });
    const res = await book("ORD-SCRUB-0002");
    expect(res.status).toBe(422);
    expectClean("answer", JSON.stringify(res.body) + (res.text || ""));
    expect(JSON.stringify(res.body)).toContain("[redacted]");
    const shipment = await inA(() => Shipment.findOne({}).sort({ createdAt: -1 }).lean());
    if (shipment) expectClean("shipment", shipment);
    expectClean("events", await inA(() => ShipmentEvent.find({}).lean()));
  });
});
