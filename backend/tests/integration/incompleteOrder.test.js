const jwt = require("jsonwebtoken");
const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setSettingsEnv } = require("../helpers/settings");
const { loadApp, createTenantWithStaff, STAFF_ENV } = require("../helpers/tenantApp");
const { runForTenant } = require("../../src/tenancy/context");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const TenantDomain = require("../../src/models/platform/tenantDomain.model");
const Product = require("../../src/models/product.model");
const Variant = require("../../src/models/variant.model");
const Category = require("../../src/models/category.model");
const service = require("../../src/settings/settings.service");
const { cache } = require("../../src/config/redis.config");

const IncompleteOrder = require("../../src/models/incompleteOrder.model");
const Order = require("../../src/models/order.model");
const Cart = require("../../src/models/cart.model");

/**
 * A checkout a shopper starts and leaves is saved as an incomplete order once
 * they give a phone number. Staff see it a minute after the last change; it
 * takes no stock until they convert it into a Pending order. Placing the order
 * on the website removes it.
 */
describe("incomplete orders", () => {
  let app;
  let velor;
  let cola;
  let shirt;
  let blue;
  const envBackup = { ...process.env };

  const VELOR = { "x-tenant-host": "velor.com" };
  const GUEST = { "x-guest-id": "guest-incomplete" };
  const SHIPPING = { fullName: "Rahim", phone: "01711000000", address: "12 Road, Dhaka" };

  beforeAll(async () => {
    setSettingsEnv();
    await connectTestDb();
    app = loadApp();
    service.setSettingsPublisher(async () => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  beforeEach(async () => {
    process.env = { ...envBackup, ...STAFF_ENV };
    setSettingsEnv();
    process.env.TENANCY_MODE = "strict";
    process.env.TRUST_TENANT_HOST_HEADER = "true";
    invalidateTenantCache();
    service.clearSettingsCache();
    resetRateLimitCounters();
    await cache.flushdb();

    velor = await createTenantWithStaff({ slug: "velor", email: "staff@velor.test" });
    await TenantDomain.create({ tenantId: velor.tenant._id, host: "velor.com", status: "active" });

    await runForTenant(velor.tenant._id, async () => {
      const category = await Category.create({ name: "Drinks", slug: "drinks" });
      cola = await Product.create({
        name: "Cola", slug: "cola", category: category._id, retailPrice: 500,
        purchasePrice: 100, variantType: "singleVariant", stock: 10,
      });
      shirt = await Product.create({
        name: "Shirt", slug: "shirt", category: category._id, variantType: "multipleVariant", purchasePrice: 0,
      });
      blue = await Variant.create({ product: shirt._id, variantName: "Shirt Blue", slug: "shirt-blue", retailPrice: 900, stockVariant: 4 });
      const red = await Variant.create({ product: shirt._id, variantName: "Shirt Red", slug: "shirt-red", retailPrice: 800, stockVariant: 2 });
      shirt.variant = [blue._id, red._id];
      await shirt.save();
    });
  });

  afterEach(async () => {
    await cache.flushdb();
    await clearTestDb();
    invalidateTenantCache();
  });

  afterAll(async () => {
    process.env = { ...envBackup };
    jest.restoreAllMocks();
    await app.close();
    await disconnectTestDb();
  });

  const staff = () => ({
    "x-tenant": "velor",
    Authorization: `Bearer ${jwt.sign(
      { sub: String(velor.user._id), tid: String(velor.tenant._id), tv: 0, aud: "staff" },
      STAFF_ENV.ACCESS_TOKEN_SECRET,
      { expiresIn: "1d" },
    )}`,
  });

  const addToCart = (line, guest = GUEST) =>
    request(app.server).post("/api/v1/cart/add").set({ ...VELOR, ...guest }).send(line).expect(200);
  const saveIncomplete = (body, guest = GUEST) =>
    request(app.server).post("/api/v1/shop/order/incomplete").set({ ...VELOR, ...guest }).send(body);
  const list = async () => (await request(app.server).get("/api/v1/order/incomplete-orders").set(staff()).expect(200)).body.data;
  // Pretends the shopper stopped typing over a minute ago
  const ageAll = () =>
    runForTenant(velor.tenant._id, () =>
      IncompleteOrder.collection.updateMany({}, { $set: { updatedAt: new Date(Date.now() - 2 * 60 * 1000) } }),
    );

  it("narrows the list, count and value to a date range", async () => {
    await addToCart({ productId: String(cola._id), quantity: 2 });
    await saveIncomplete({ shippingInfo: { fullName: "Rahim", phone: "01711000000" } }).expect(200);
    await ageAll();
    const all = await list();
    expect(all.total).toBe(1);
    expect(all.totalAmount).toBe(all.items[0].finalAmount);

    const at = (params) =>
      request(app.server).get("/api/v1/order/incomplete-orders").query(params).set(staff());
    const day = 24 * 60 * 60 * 1000;
    const inRange = (await at({ from: new Date(Date.now() - day).toISOString(), to: new Date().toISOString() }).expect(200)).body.data;
    expect(inRange.total).toBe(1);
    const before = (await at({ to: new Date(Date.now() - day).toISOString() }).expect(200)).body.data;
    expect(before).toMatchObject({ total: 0, totalAmount: 0, items: [] });
    await at({ from: "not-a-date" }).expect(400);
  });

  it("counts orders per status for a date range, and an empty range is zero", async () => {
    await addToCart({ productId: String(cola._id), quantity: 1 });
    await request(app.server).post("/api/v1/shop/order").set({ ...VELOR, ...GUEST })
      .send({ shippingInfo: SHIPPING, paymentMethod: "cod" }).expect(201);

    const stats = (params = {}) =>
      request(app.server).get("/api/v1/order/getordercountandamount").query(params).set(staff()).expect(200);
    const day = 24 * 60 * 60 * 1000;

    expect((await stats()).body.data.totalOrder).toBe(1);
    const today = (await stats({ from: new Date(Date.now() - day).toISOString(), to: new Date(Date.now() + day).toISOString() })).body.data;
    expect(today.totalOrder).toBe(1);
    expect(today.orderCountAndAmount).toEqual([expect.objectContaining({ count: 1 })]);
    const past = (await stats({ to: new Date(Date.now() - day).toISOString() })).body.data;
    expect(past).toEqual({ orderCountAndAmount: [], totalOrder: 0 });
  });

  it("needs a phone number", async () => {
    await addToCart({ productId: String(cola._id), quantity: 1 });
    await saveIncomplete({ shippingInfo: { fullName: "Rahim" } }).expect(400);
    await saveIncomplete({ shippingInfo: { fullName: "Rahim", phone: "abc" } }).expect(400);
  });

  it("shows the checkout to staff a minute after the shopper stops, and takes no stock", async () => {
    await addToCart({ productId: String(cola._id), quantity: 2 });
    await addToCart({ variantId: String(blue._id), productId: String(shirt._id), quantity: 1 });
    await saveIncomplete({ shippingInfo: { fullName: "Rahim", phone: "01711000000" } }).expect(200);
    // Typed again: still one record per shopper
    await saveIncomplete({ shippingInfo: { fullName: "Rahim Uddin", phone: "01711000000", city: "Dhaka" } }).expect(200);

    expect((await list()).items).toHaveLength(0);

    await ageAll();
    const { items, total } = await list();
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      orderStatus: "Incomplete",
      shippingInfo: { fullName: "Rahim Uddin", phone: "01711000000", city: "Dhaka" },
      subtotal: 1900,
      totalQuantity: 3,
    });
    expect(items[0].items.map((line) => line.name).sort()).toEqual(["Cola", "Shirt"]);

    const stock = await runForTenant(velor.tenant._id, () => Product.findById(cola._id).lean());
    expect(stock.stock).toBe(10);
  });

  it("is removed when the shopper places the order", async () => {
    await addToCart({ productId: String(cola._id), quantity: 1 });
    await saveIncomplete({ shippingInfo: { phone: "01711000000" } }).expect(200);
    await request(app.server)
      .post("/api/v1/shop/order")
      .set({ ...VELOR, ...GUEST })
      .send({ shippingInfo: SHIPPING, paymentMethod: "cod" })
      .expect(201);

    await ageAll();
    expect((await list()).total).toBe(0);
  });

  it("converts into a Pending order that takes stock, and can be deleted", async () => {
    await addToCart({ productId: String(cola._id), quantity: 3 });
    await saveIncomplete({ shippingInfo: { fullName: "Karim", phone: "01811000000" } }).expect(200);
    await addToCart({ productId: String(cola._id), quantity: 1 }, { "x-guest-id": "guest-other" });
    await saveIncomplete({ shippingInfo: { phone: "01911000000" } }, { "x-guest-id": "guest-other" }).expect(200);
    await ageAll();

    const [karim] = (await list()).items.sort((a, b) => a.shippingInfo.phone.localeCompare(b.shippingInfo.phone));
    const res = await request(app.server).post(`/api/v1/order/incomplete-orders/${karim._id}/convert`).set(staff()).expect(201);
    expect(res.body.data.order.orderStatus).toBe("Pending");

    const order = await runForTenant(velor.tenant._id, () => Order.findById(res.body.data.order._id).lean());
    expect(order).toMatchObject({ orderStatus: "Pending", paymentMethod: "cod", totalQuantity: 3, finalAmount: 1500 });
    const cola2 = await runForTenant(velor.tenant._id, () => Product.findById(cola._id).lean());
    expect(cola2.stock).toBe(7);

    // Karim's bag is emptied on the server, and the storefront is told when, so it
    // drops the same lines from the browser; the other shopper's bag is untouched
    const cart = await runForTenant(velor.tenant._id, () => Cart.findOne({ guestId: "guest-incomplete" }).lean());
    expect(cart.items).toHaveLength(0);
    const status = (await request(app.server).get("/api/v1/shop/cart/status").set({ ...VELOR, ...GUEST }).expect(200)).body.data;
    expect(status.invoiceId).toBe(order.invoiceId);
    expect(new Date(status.convertedAt).getTime()).toBeGreaterThan(Date.now() - 60 * 1000);
    const other = (await request(app.server).get("/api/v1/shop/cart/status").set({ ...VELOR, "x-guest-id": "guest-other" }).expect(200)).body.data;
    expect(other).toEqual({ convertedAt: null, invoiceId: null });
    const otherCart = await runForTenant(velor.tenant._id, () => Cart.findOne({ guestId: "guest-other" }).lean());
    expect(otherCart.items).toHaveLength(1);

    // With the bag gone there is nothing left to save as incomplete
    await saveIncomplete({ shippingInfo: { fullName: "Karim", phone: "01811000000" } }).expect(200);
    await ageAll();

    const left = (await list()).items;
    expect(left).toHaveLength(1);
    await request(app.server).delete(`/api/v1/order/incomplete-orders/${left[0]._id}`).set(staff()).expect(200);
    expect((await list()).total).toBe(0);
  });

  it("staff can view one and edit its checkout details; it stays in the list", async () => {
    await addToCart({ productId: String(cola._id), quantity: 2 });
    await saveIncomplete({ shippingInfo: { fullName: "Rahim", phone: "01711000000" } }).expect(200);
    await ageAll();
    const [row] = (await list()).items;

    const one = await request(app.server).get(`/api/v1/order/incomplete-orders/${row._id}`).set(staff()).expect(200);
    expect(one.body.data).toMatchObject({ orderStatus: "Incomplete", shippingInfo: { fullName: "Rahim" }, totalQuantity: 2 });

    const res = await request(app.server)
      .patch(`/api/v1/order/incomplete-orders/${row._id}`)
      .set(staff())
      .send({ shippingInfo: { fullName: "Rahim Uddin", address: "12 Road", city: "Dhaka", email: "r@x.com" } })
      .expect(200);
    expect(res.body.data.shippingInfo).toMatchObject({ fullName: "Rahim Uddin", phone: "01711000000", address: "12 Road", city: "Dhaka" });
    // Not pushed out of the list for a minute
    expect((await list()).items[0].shippingInfo.fullName).toBe("Rahim Uddin");

    await request(app.server).patch(`/api/v1/order/incomplete-orders/${row._id}`).set(staff()).send({ shippingInfo: { phone: "abc" } }).expect(400);
    await request(app.server).patch(`/api/v1/order/incomplete-orders/${row._id}`).set(staff()).send({}).expect(400);

    // The converted order carries the edited details
    const created = await request(app.server).post(`/api/v1/order/incomplete-orders/${row._id}/convert`).set(staff()).expect(201);
    const order = await runForTenant(velor.tenant._id, () => Order.findById(created.body.data.order._id).lean());
    expect(order.shippingInfo).toMatchObject({ fullName: "Rahim Uddin", address: "12 Road", city: "Dhaka" });
  });

  it("refuses to convert when an item is out of stock", async () => {
    await addToCart({ productId: String(cola._id), quantity: 2 });
    await saveIncomplete({ shippingInfo: { phone: "01711000000" } }).expect(200);
    await runForTenant(velor.tenant._id, () => Product.updateOne({ _id: cola._id }, { stock: 1 }));
    await ageAll();

    const [row] = (await list()).items;
    await request(app.server).post(`/api/v1/order/incomplete-orders/${row._id}/convert`).set(staff()).expect(400);
    expect((await list()).total).toBe(1);
  });
});
