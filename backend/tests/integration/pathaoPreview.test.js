// Sprint 3 Task 8: the booking preview and Ready to Ship for Pathao, and the request shape
// (provider, Pathao overrides). Every Pathao host is mocked with nock; nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.preview.example";
const SLUG = "pathaopreview";
const CITY_LIST = "/aladdin/api/v1/city-list";
// Today's Steadfast preview keys, plus the courier it is for
const STEADFAST_KEYS = ["eligible", "reasons", "invoice", "codAmount", "codOriginal", "payload", "fields", "warnings", "provider", "label", "capabilities"];

const order = (over = {}) => ({
  items: [{ name: "Test item", quantity: 2 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "ORD-PREVIEW-1",
  shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi", city: "Dhaka" },
  ...over,
});

describe("Pathao preview, Ready to Ship and request shape (Task 8)", () => {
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
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    tenant = await tenantFactory.create({ slug: SLUG });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Shipment.init();
  });
  afterEach(() => nock.cleanAll());

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: SLUG });
  const inT = (fn) => runForTenant(tenant._id, fn);
  const newOrder = (over) => inT(() => Order.create(order(over)));
  const mockCities = () => {
    nock(HOST).post(/issue-token/).optionally().reply(200, loadFixture("token").body);
    return nock(HOST).get(CITY_LIST).optionally().reply(200, loadFixture("cities").body);
  };
  const preview = (body) => as().post("/shipments/preview").send(body);

  it("Pathao preview: the store's defaults and Dhaka matched from the address (source auto)", async () => {
    const o = await newOrder();
    mockCities();
    const res = await preview({ orderId: String(o._id), provider: "pathao" }).expect(200);
    const data = res.body.data;
    expect(data).toMatchObject({ eligible: true, provider: "pathao", label: "Pathao" });
    expect(data.capabilities).toMatchObject({ stores: true, locations: true });
    expect(data.booking).toEqual({
      storeId: "130820",
      weightKg: 0.5,
      itemType: "parcel",
      deliverySpeed: "normal",
      itemQuantity: 2,
      destination: { cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "auto" },
    });
    expect(data.payload).toMatchObject({ store_id: 130820, merchant_order_id: "ORD-PREVIEW-1", amount_to_collect: 1250, item_weight: 0.5 });
  });

  it("the same customer and address booked with Pathao before: that parcel's zone (source history)", async () => {
    const earlier = await newOrder({ invoiceId: "ORD-EARLIER" });
    await inT(() => Shipment.create({
      order: earlier._id, provider: "pathao", invoice: "ORD-EARLIER", status: "booked", active: false, consignmentId: "DL1",
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" }, codAmount: 100,
      destination: { cityId: 1, zoneId: 298, areaId: 5, cityName: "Dhaka", zoneName: "Dhanmondi", areaName: "Road 2", source: "staff" },
    }));
    const o = await newOrder({ shippingInfo: { ...order().shippingInfo, phone: "+880 1712-345678" } });
    const res = await preview({ orderId: String(o._id), provider: "pathao" }).expect(200);
    expect(res.body.data.booking.destination).toEqual({
      cityId: 1, zoneId: 298, areaId: 5, cityName: "Dhaka", zoneName: "Dhanmondi", areaName: "Road 2", source: "history",
    });
  });

  // Review M2: the suggestion shown is the destination booked; the preview payload is the booked one
  it("with no override, the suggested destination is in the preview payload and in the booked create_order", async () => {
    const earlier = await newOrder({ invoiceId: "ORD-EARLIER" });
    await inT(() => Shipment.create({
      order: earlier._id, provider: "pathao", invoice: "ORD-EARLIER", status: "booked", active: false, consignmentId: "DL1",
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" }, codAmount: 100,
      destination: { cityId: 1, zoneId: 298, areaId: 5, cityName: "Dhaka", zoneName: "Dhanmondi", areaName: "Road 2", source: "staff" },
    }));
    const o = await newOrder();
    const shown = (await preview({ orderId: String(o._id), provider: "pathao" }).expect(200)).body.data;
    expect(shown.payload).toMatchObject({ recipient_city: 1, recipient_zone: 298, recipient_area: 5 });

    let sent = null;
    nock(HOST).post(/issue-token/).optionally().reply(200, loadFixture("token").body);
    nock(HOST).post("/aladdin/api/v1/orders", (body) => { sent = body; return true; }).reply(200, loadFixture("create-order").body);
    await as().post("/shipments").send({ orderId: String(o._id), provider: "pathao" }).expect(201);
    expect(sent).toEqual(shown.payload);
    const [booked] = await inT(() => Shipment.find({ order: o._id }).lean());
    expect(booked.destination).toMatchObject({ cityId: 1, zoneId: 298, areaId: 5 });
  });

  it("an explicit null destination books with none (Pathao matches the address)", async () => {
    const o = await newOrder();
    mockCities();
    const shown = (await preview({ orderId: String(o._id), provider: "pathao", overrides: { destination: null } }).expect(200)).body.data;
    expect(shown.booking.destination).toBeNull();
    expect(shown.payload.recipient_city).toBeUndefined();
  });

  it("an unknown city and no history: destination null", async () => {
    const o = await newOrder({ shippingInfo: { ...order().shippingInfo, city: "Atlantis" } });
    mockCities();
    const res = await preview({ orderId: String(o._id), provider: "pathao" }).expect(200);
    expect(res.body.data.booking.destination).toBeNull();
  });

  it("staff overrides win in the booking block and the payload", async () => {
    const o = await newOrder();
    const destination = { cityId: 2, zoneId: 3, areaId: null, cityName: "Ctg", zoneName: "Z", areaName: null, source: "staff" };
    const res = await preview({
      orderId: String(o._id), provider: "pathao", overrides: { weightKg: 2, itemType: "document", deliverySpeed: "on_demand", itemQuantity: 4, destination },
    }).expect(200);
    expect(res.body.data.booking).toMatchObject({ weightKg: 2, itemType: "document", deliverySpeed: "on_demand", itemQuantity: 4, destination });
    expect(res.body.data.payload).toMatchObject({ item_weight: 2, item_type: 1, delivery_type: 12, item_quantity: 4, recipient_city: 2, recipient_zone: 3 });
  });

  it("Steadfast preview (no provider) keeps today's keys plus the courier, with no booking block", async () => {
    const o = await newOrder();
    const res = await preview({ orderId: String(o._id) }).expect(200);
    expect(Object.keys(res.body.data).sort()).toEqual([...STEADFAST_KEYS].sort());
    expect(res.body.data).toMatchObject({ provider: "steadfast", label: "Steadfast" });
  });

  it("asking for a courier that is not enabled: 422 COURIER_NOT_CONFIGURED", async () => {
    await settings.updateSection(tenant._id, "pathao", { enabled: false });
    settings.clearSettingsCache();
    const o = await newOrder();
    const res = await preview({ orderId: String(o._id), provider: "pathao" }).expect(422);
    expect(res.body.code).toBe("COURIER_NOT_CONFIGURED");
  });

  it("GET /shipments/ready?provider=pathao checks rows with Pathao's mapper (an unusable store → INVALID_FIELDS storeId)", async () => {
    await settings.updateSection(tenant._id, "pathao", { storeId: "0" });
    settings.clearSettingsCache();
    const o = await newOrder();
    const res = await as().get("/shipments/ready?provider=pathao").expect(200);
    const row = res.body.data.items.find((i) => i.orderId === String(o._id));
    expect(row.eligible).toBe(false);
    expect(row.reasons.map((r) => r.code)).toEqual(["INVALID_FIELDS"]);
    expect(row.fields).toHaveProperty("storeId");

    // The same order is bookable with Steadfast
    const sf = await as().get("/shipments/ready").expect(200);
    expect(sf.body.data.items.find((i) => i.orderId === String(o._id)).eligible).toBe(true);
  });

  it("a failed Steadfast shipment is not a Pathao retry on the ready list (D8)", async () => {
    const o = await newOrder();
    await inT(() => Shipment.create({
      order: o._id, provider: "steadfast", invoice: "ORD-PREVIEW-1", status: "failed", active: false,
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1" }, codAmount: 1250,
    }));
    const pathao = (await as().get("/shipments/ready?provider=pathao").expect(200)).body.data.items.find((i) => i.orderId === String(o._id));
    expect(pathao).toMatchObject({ eligible: true, retryShipmentId: null });
    const steadfast = (await as().get("/shipments/ready").expect(200)).body.data.items.find((i) => i.orderId === String(o._id));
    expect(steadfast.reasons.map((r) => r.code)).toEqual(["RETRY_EXISTING"]);
  });

  // Review M1: an unconfirmed booking blocks the other courier; its own courier offers the retry
  it("an unconfirmed Pathao failure blocks Steadfast on the ready list; Pathao offers its retry", async () => {
    const o = await newOrder();
    const failed = await inT(() => Shipment.create({
      order: o._id, provider: "pathao", invoice: "ORD-PREVIEW-1", status: "failed", active: false,
      error: { code: "COURIER_UNCONFIRMED", message: "Pathao could not confirm this booking", at: new Date() },
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1" }, codAmount: 1250,
    }));
    const steadfast = (await as().get("/shipments/ready").expect(200)).body.data.items.find((i) => i.orderId === String(o._id));
    expect(steadfast).toMatchObject({ eligible: false, retryShipmentId: null });
    expect(steadfast.reasons.map((r) => r.code)).toEqual(["UNCONFIRMED_ELSEWHERE"]);
    const pathao = (await as().get("/shipments/ready?provider=pathao").expect(200)).body.data.items.find((i) => i.orderId === String(o._id));
    expect(pathao).toMatchObject({ eligible: false, retryShipmentId: String(failed._id) });
    expect(pathao.reasons.map((r) => r.code)).toEqual(["RETRY_EXISTING"]);
  });

  describe("Joi", () => {
    let id;
    beforeEach(async () => {
      id = String((await newOrder())._id);
    });

    it.each([
      ["weightKg not a number", { weightKg: "x" }],
      ["itemType box", { itemType: "box" }],
      ["destination without a city", { destination: { zoneId: 5 } }],
      ["storeId not digits", { storeId: "abc" }],
      ["deliverySpeed fast", { deliverySpeed: "fast" }],
      ["itemQuantity 0", { itemQuantity: 0 }],
    ])("%s → 400", async (_name, overrides) => {
      await preview({ orderId: id, provider: "pathao", overrides }).expect(400);
      await as().post("/shipments").send({ orderId: id, provider: "pathao", overrides }).expect(400);
    });

    it("provider DHL! → 400 on preview, book and ready", async () => {
      await preview({ orderId: id, provider: "DHL!" }).expect(400);
      await as().post("/shipments").send({ orderId: id, provider: "DHL!" }).expect(400);
      await as().get("/shipments/ready?provider=DHL!").expect(400);
    });
  });
});
