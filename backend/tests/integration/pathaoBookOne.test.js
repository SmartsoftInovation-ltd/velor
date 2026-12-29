// Sprint 3 Task 7: ShipmentService books one order with the chosen courier, Pathao included.
// Every Pathao host is mocked with nock (sandbox override); nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { createUserIn } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const { mapStatus } = require("../../src/service/couriers/providers/pathao/pathaoStatus");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.bookone.example";
const ORDERS = "/aladdin/api/v1/orders";
const TOKEN = "/aladdin/api/v1/issue-token";
const FIXTURE = loadFixture("create-order");
// Our orders carry no secondary phone, so the sent body is the fixture's without it
const { recipient_secondary_phone: _alt, ...EXPECTED_BODY } = FIXTURE.request; // eslint-disable-line no-unused-vars
const DESTINATION = { cityId: 1, zoneId: 1, areaId: 1, cityName: "Dhaka", zoneName: "Z1", areaName: "A1", source: "staff" };

const matchingOrder = (over = {}) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "ORD-TEST-0001",
  shippingInfo: {
    fullName: "Test Recipient",
    phone: "01712345678",
    address: "House 1, Road 2, Dhanmondi, Dhaka",
    note: "Handle with care",
  },
  ...over,
});

describe("ShipmentService books with Pathao (Task 7)", () => {
  useIntegrationApp();
  let tenant;
  let actor;
  const inT = (fn) => runForTenant(tenant._id, fn);

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    tenant = await tenantFactory.create({ slug: "pathaobookone" });
    const owner = await createUserIn(tenant, { owner: true });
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
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
  });

  const newOrder = (over) => inT(() => Order.create(matchingOrder(over)));
  const book = (orderId, opts = {}) => inT(() => service.bookOne(orderId, { actor, provider: "pathao", ...opts }));
  const mockToken = () => nock(HOST).post(TOKEN).optionally().reply(200, loadFixture("token").body);
  const shipments = () => inT(() => Shipment.find({}).lean());
  const events = (id) => inT(() => ShipmentEvent.find({ shipment: id }).sort({ _id: 1 }).lean());

  it("books: one create-order with the fixture body, a booked Pathao shipment, the order's courier set", async () => {
    const order = await newOrder();
    mockToken();
    const sent = [];
    const pathao = nock(HOST).post(ORDERS, (body) => { sent.push(body); return true; }).reply(200, FIXTURE.body);

    const result = await book(order._id, { overrides: { destination: DESTINATION } });
    expect(result.outcome).toBe("booked");
    expect(pathao.isDone()).toBe(true);
    expect(sent).toEqual([EXPECTED_BODY]);

    const [s] = await shipments();
    expect(s).toMatchObject({
      provider: "pathao",
      status: mapStatus("Pending").status,
      consignmentId: "DL0000000001",
      trackingCode: "DL0000000001",
      deliveryCharge: 80,
      storeId: "130820",
      weightKg: 0.5,
      itemType: "parcel",
      deliverySpeed: "normal",
      itemQuantity: 1,
      invoice: "ORD-TEST-0001",
      codAmount: 1250,
      codOverride: null,
    });
    expect(s.destination).toMatchObject({ cityId: 1, zoneId: 1, areaId: 1, cityName: "Dhaka", source: "staff" });
    // P4: the webhook courier's safety-net poll is scheduled at booking, at least a minute out
    expect(s.sync.nextPollAt).toBeInstanceOf(Date);
    expect(s.sync.nextPollAt.getTime()).toBeGreaterThanOrEqual(Date.now() + 50000);

    const fresh = await inT(() => Order.findById(order._id).lean());
    expect(fresh.courier).toMatchObject({ name: "pathao", consignmentId: "DL0000000001" });
    const texts = (await events(s._id)).map((e) => e.text);
    expect(texts).toEqual(["Booking sent to Pathao", "Booked with Pathao: consignment DL0000000001"]);
  });

  it("COD 1249.5 goes out as 1250 and the shipment records the rounding", async () => {
    const order = await newOrder({ finalAmount: 1249.5 });
    mockToken();
    const sent = [];
    nock(HOST).post(ORDERS, (body) => { sent.push(body); return true; }).reply(200, FIXTURE.body);

    await book(order._id);
    expect(sent[0].amount_to_collect).toBe(1250);
    const [s] = await shipments();
    expect(s.codAmount).toBe(1250);
    expect(s.codOverride).toMatchObject({ original: 1249.5, reason: "rounded to integer" });
    expect(s.codOverride.by ?? null).toBeNull();
  });

  it("weight 12 kg: 422 COURIER_VALIDATION_FAILED with fields.weightKg, no HTTP and no shipment", async () => {
    const order = await newOrder();
    const pathao = nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
    await expect(book(order._id, { overrides: { weightKg: 12 } })).rejects.toMatchObject({
      statusCode: 422,
      code: "COURIER_VALIDATION_FAILED",
      data: expect.objectContaining({ fields: expect.objectContaining({ weightKg: expect.any(String) }) }),
    });
    expect(pathao.isDone()).toBe(false);
    expect(await shipments()).toHaveLength(0);
  });

  it("Pathao's 422 envelope: the shipment fails and the answer carries Pathao's fields", async () => {
    const order = await newOrder();
    mockToken();
    nock(HOST).post(ORDERS).reply(422, {
      message: "Please fix the given errors", type: "error", code: 422,
      errors: { recipient_phone: ["The recipient phone format is invalid."] },
    });
    await expect(book(order._id)).rejects.toMatchObject({
      statusCode: 422,
      code: "COURIER_VALIDATION_FAILED",
      data: expect.objectContaining({ fieldSource: "provider", fields: expect.objectContaining({ recipient_phone: expect.anything() }) }),
    });
    const [s] = await shipments();
    expect(s).toMatchObject({ provider: "pathao", status: "failed", active: false });
  });

  it("token refused: the shipment fails, Pathao's state is auth failed, and the next book is refused before HTTP", async () => {
    const order = await newOrder();
    nock(HOST).post(TOKEN).reply(401, { message: "Unauthorized", type: "error", code: 401 });
    const pathao = nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
    await expect(book(order._id)).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(pathao.isDone()).toBe(false);
    const [s] = await shipments();
    expect(s).toMatchObject({ provider: "pathao", status: "failed" });

    const state = await inT(() => CourierIntegrationState.findOne({ provider: "pathao" }).lean());
    expect(state.authStatus).toBe("failed");
    const steadfastState = await inT(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(steadfastState?.authStatus ?? "unknown").not.toBe("failed");

    const second = await newOrder({ invoiceId: "ORD-TEST-0002" });
    await expect(book(second._id)).rejects.toMatchObject({
      code: "COURIER_AUTH_FAILED",
      message: expect.stringContaining("Pathao refused the login"),
    });
    expect(await shipments()).toHaveLength(1);
  });

  it("retry of a failed Pathao shipment re-sends with the stored invoice on the same document", async () => {
    const order = await newOrder();
    mockToken();
    nock(HOST).post(ORDERS).reply(422, { message: "Please fix the given errors", type: "error", code: 422, errors: { recipient_address: ["bad"] } });
    await expect(book(order._id)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    const [failed] = await shipments();

    // The order's invoice is edited meanwhile: the stored one is what Pathao gets again
    await inT(() => Order.updateOne({ _id: order._id }, { $set: { invoiceId: "ORD-EDITED" } }));
    const sent = [];
    nock(HOST).post(ORDERS, (body) => { sent.push(body); return true; }).reply(200, FIXTURE.body);
    const result = await inT(() => service.retry(failed._id, { actor }));
    expect(result.outcome).toBe("booked");
    expect(sent).toHaveLength(1);
    expect(sent[0].merchant_order_id).toBe("ORD-TEST-0001");
    const all = await shipments();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ _id: failed._id, provider: "pathao", consignmentId: "DL0000000001" });
  });

  it("a failed Steadfast shipment does not block booking the order with Pathao (D8)", async () => {
    const order = await newOrder();
    await inT(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: "ORD-TEST-0001", status: "failed", active: false,
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1" }, codAmount: 1250,
    }));
    mockToken();
    nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
    const result = await book(order._id);
    expect(result.outcome).toBe("booked");
    expect(result.shipment.provider).toBe("pathao");
    expect(await shipments()).toHaveLength(2);
  });

  // Review M1: an order whose earlier booking could not be confirmed may already be a parcel with
  // that courier, so no other courier may book it; only a definite refusal frees it
  it.each([
    ["COURIER_UNCONFIRMED", "Steadfast could not confirm this booking after 4 checks"],
    // Saved before the code existed
    ["COURIER_UNAVAILABLE", "Steadfast could not confirm this booking after 4 checks"],
  ])("an unconfirmed Steadfast failure (%s) blocks Pathao: 422, nothing sent", async (code, message) => {
    const order = await newOrder();
    await inT(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: "ORD-TEST-0001", status: "failed", active: false,
      error: { code, message, at: new Date() },
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1" }, codAmount: 1250,
    }));
    mockToken();
    const create = nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 422, code: "SHIPMENT_NOT_ELIGIBLE" });
    expect(err.data.reasons.map((r) => r.code)).toEqual(["UNCONFIRMED_ELSEWHERE"]);
    expect(err.data.reasons[0].message).toMatch(/Steadfast/);
    expect(create.isDone()).toBe(false);
    expect(await shipments()).toHaveLength(1);
  });

  it("a definite refusal (validation) on Steadfast still frees the order for Pathao", async () => {
    const order = await newOrder();
    await inT(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: "ORD-TEST-0001", status: "failed", active: false,
      error: { code: "COURIER_VALIDATION_FAILED", message: "bad phone", at: new Date() },
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1" }, codAmount: 1250,
    }));
    mockToken();
    nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
    expect((await book(order._id)).outcome).toBe("booked");
  });

  // A 500 on create-order is as uncertain as a timeout (nock's replyWithError hangs jest here)
  it("an uncertain create-order is unknown_booking and nothing sends it again (no reconcile re-send)", async () => {
    const order = await newOrder();
    mockToken();
    const first = nock(HOST).post(ORDERS).reply(500, { message: "Server Error" });
    const again = nock(HOST).post(ORDERS).reply(200, FIXTURE.body);
    const result = await book(order._id);
    expect(result.outcome).toBe("unknown");
    expect(first.isDone()).toBe(true);
    const [s] = await shipments();
    expect(s.status).toBe("unknown_booking");

    // A reconcile (worker, sweeper or Check again) never re-sends an uncertain Pathao booking
    const out = await inT(() => service.reconcile(s._id, { force: true }));
    expect(out.result).toBe("awaiting");
    expect(again.isDone()).toBe(false);
    expect((await shipments())[0].status).toBe("unknown_booking");
  });
});
