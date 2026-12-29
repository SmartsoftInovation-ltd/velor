const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};
const DAY = 24 * 60 * 60 * 1000;

describe("GET /shipments/ready filters, sort and eligibility (H1)", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const order = (over = {}, inT = inA) => inT(() => Order.create({
    items: [{ name: "T-Shirt", quantity: 1 }],
    totalAmount: 1000,
    finalAmount: 1000,
    paymentMethod: "cod",
    orderStatus: "Confirmed",
    invoiceId: `SL-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
    shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
    ...over,
  }));
  const ready = async (query = "", as = asA()) => {
    const res = await as.get(`/shipments/ready${query}`);
    expect(res.status).toBe(200);
    return res.body.data;
  };
  const ids = (data) => data.items.map((i) => i.orderId);
  const connect = async (tenant, extra = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true, ...extra,
    });
    settings.clearSettingsCache();
  };
  const bookFailed = async (o, as = asA()) => {
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.400_errors"));
    const res = await as.post("/shipments").send({ orderId: String(o._id) });
    expect(res.status).toBe(422);
    return res.body.data.shipmentId;
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());
  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => nock.cleanAll());

  it("1. default sort is newest first, and a clean row is eligible", async () => {
    const o1 = await order();
    const o2 = await order();
    const o3 = await order();
    const data = await ready();
    expect(ids(data)).toEqual([String(o3._id), String(o2._id), String(o1._id)]);
    expect(data.items[0]).toEqual(expect.objectContaining({
      eligible: true, reasons: [], fields: {}, retryShipmentId: null, paymentStatus: expect.anything(),
    }));
  });

  it("2. sort=oldest ascends, and cursor paging has no overlap or gaps", async () => {
    const made = [];
    for (let i = 0; i < 5; i += 1) made.push(String((await order())._id));
    expect(ids(await ready("?sort=oldest"))).toEqual(made);
    const seen = [];
    let cursor = null;
    do {
      const data = await ready(`?sort=oldest&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      seen.push(...ids(data));
      cursor = data.nextCursor;
    } while (cursor);
    expect(seen).toEqual(made);
  });

  it("3. a failed booking is listed for Retry with its shipment id", async () => {
    const o = await order();
    const shipmentId = await bookFailed(o);
    const [row] = (await ready()).items;
    expect(row.orderId).toBe(String(o._id));
    expect(row.eligible).toBe(false);
    expect(row.reasons.map((r) => r.code)).toContain("RETRY_EXISTING");
    expect(row.retryShipmentId).toBe(String(shipmentId));
  });

  it("4. after a successful retry the order is gone from the list", async () => {
    const o = await order();
    const shipmentId = await bookFailed(o);
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.success"));
    const res = await asA().post(`/shipments/${shipmentId}/retry`).send({});
    expect(res.status).toBe(200);
    expect((await ready()).items).toEqual([]);
  });

  it("5. a bad phone is not eligible and names the field", async () => {
    await order({ shippingInfo: { fullName: "Rahim", phone: "12345", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" } });
    const [row] = (await ready()).items;
    expect(row.eligible).toBe(false);
    expect(row.reasons.map((r) => r.code)).toContain("INVALID_FIELDS");
    expect(row.fields["recipient.phone"]).toBeTruthy();
  });

  it("6. an unpaid online order says why and has no COD amount", async () => {
    await order({ paymentMethod: "sslcommerz", paymentStatus: "Pending" });
    const [row] = (await ready()).items;
    expect(row.eligible).toBe(false);
    expect(row.reasons.map((r) => r.code)).toContain("UNPAID_ONLINE_ORDER");
    expect(row.codAmount).toBeNull();
  });

  it("7. q searches invoice, name and phone, and is escaped", async () => {
    const byInvoice = await order({ invoiceId: "SL-1A2B3C4D", shippingInfo: { fullName: "Nasir", phone: "01655555555", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" } });
    const byName = await order({ shippingInfo: { fullName: "Karim Rahim", phone: "01899999999", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" } });
    const byPhone = await order({ shippingInfo: { fullName: "Salma", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" } });
    expect(ids(await ready("?q=1A2B"))).toEqual([String(byInvoice._id)]);
    expect(ids(await ready("?q=RAHIM"))).toEqual([String(byName._id)]);
    expect(ids(await ready("?q=01712"))).toEqual([String(byPhone._id)]);
    expect(ids(await ready(`?q=${encodeURIComponent("+880 1712")}`))).toEqual([String(byPhone._id)]);
    expect((await ready(`?q=${encodeURIComponent(".*")}`)).items).toEqual([]);
  });

  it("8. from and to keep only orders created in range", async () => {
    const now = Date.now();
    const old = await order({ createdAt: new Date(now - 10 * DAY) });
    const mid = await order({ createdAt: new Date(now - 5 * DAY) });
    const recent = await order({ createdAt: new Date(now - 1 * DAY) });
    const iso = (ms) => encodeURIComponent(new Date(ms).toISOString());
    expect(ids(await ready(`?from=${iso(now - 6 * DAY)}&to=${iso(now - 4 * DAY)}`))).toEqual([String(mid._id)]);
    expect(ids(await ready(`?from=${iso(now - 6 * DAY)}`))).toEqual([String(recent._id), String(mid._id)]);
    expect(ids(await ready(`?to=${iso(now - 6 * DAY)}`))).toEqual([String(old._id)]);
    expect((await asA().get("/shipments/ready?from=not-a-date")).status).toBe(400);
  });

  it("9. status narrows to one bookable status; bookableFrom can empty it", async () => {
    await order({ orderStatus: "Confirmed" });
    const pack = await order({ orderStatus: "Packaging" });
    expect(ids(await ready("?status=Packaging"))).toEqual([String(pack._id)]);
    expect((await asA().get("/shipments/ready?status=Pending")).status).toBe(400);
    await connect(A, { bookableFrom: "packaging" });
    expect(await ready("?status=Confirmed")).toEqual({ items: [], nextCursor: null });
  });

  it("10. payment=paid keeps success, payment=cod keeps the rest", async () => {
    const paid = await order({ paymentMethod: "sslcommerz", paymentStatus: "success" });
    const cod = await order({ paymentStatus: "Pending" });
    expect(ids(await ready("?payment=paid"))).toEqual([String(paid._id)]);
    expect(ids(await ready("?payment=cod"))).toEqual([String(cod._id)]);
    expect((await asA().get("/shipments/ready?payment=x")).status).toBe(400);
  });

  it("11. bad limit, sort and q length are 400", async () => {
    expect((await asA().get("/shipments/ready?limit=101")).status).toBe(400);
    expect((await asA().get("/shipments/ready?sort=x")).status).toBe(400);
    expect((await asA().get(`/shipments/ready?q=${"a".repeat(101)}`)).status).toBe(400);
  });

  it("12. tenant isolation: another store's failed shipment never leaks", async () => {
    const mine = await order({ invoiceId: "SL-SAME0001" });
    const theirs = await order({ invoiceId: "SL-SAME0001" }, inB);
    await bookFailed(theirs, asB());
    const [row] = (await ready()).items;
    expect(row.orderId).toBe(String(mine._id));
    expect(row.retryShipmentId).toBeNull();
    expect(row.eligible).toBe(true);
    const bData = await ready("", asB());
    expect(ids(bData)).toEqual([String(theirs._id)]);
  });

  it("13. permissions and flag", async () => {
    await order();
    const viewer = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view"] } }));
    expect((await asA(viewer).get("/shipments/ready")).status).toBe(200);
    const none = tokenFor(await createUserIn(A, { grants: { orders: ["view"] } }));
    expect((await asA(none).get("/shipments/ready")).status).toBe(403);
    await connect(A, { courierV2: false });
    expect((await asA().get("/shipments/ready")).status).toBe(404);
  });
});
