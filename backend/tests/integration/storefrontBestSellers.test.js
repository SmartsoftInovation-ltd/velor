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

/**
 * The storefront's "Best sellers" section lists products with `sold > 0` from
 * GET /shop/products. A web order counts from checkout (its stock is taken),
 * stays counted when staff confirm it, and stops counting when it is
 * cancelled or deleted. A product with variants counts its variants' sales.
 */
describe("storefront best sellers", () => {
  let app;
  let velor;
  let cola;
  let shirt;
  let blue;
  const envBackup = { ...process.env };

  const VELOR = { "x-tenant-host": "velor.com" };
  const GUEST = { "x-guest-id": "guest-best" };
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

  const placeWebOrder = async (line) => {
    await request(app.server).post("/api/v1/cart/add").set({ ...VELOR, ...GUEST }).send(line).expect(200);
    const res = await request(app.server)
      .post("/api/v1/shop/order")
      .set({ ...VELOR, ...GUEST })
      .send({ shippingInfo: SHIPPING, paymentMethod: "cod" })
      .expect(201);
    return res.body.data.order;
  };

  const setStatus = (order, orderStatus) =>
    request(app.server).put(`/api/v1/order/order-update/${order._id}`).set(staff()).send({ orderStatus });

  const storefront = async () => {
    const res = await request(app.server).get("/api/v1/shop/products").set(VELOR).expect(200);
    return new Map(res.body.data.products.map((p) => [p.slug, p]));
  };

  it("lists a confirmed web order's product as sold, with the page already cached", async () => {
    // The list is cached before the order: the order must not wait out the TTL
    expect((await storefront()).get("cola").sold).toBe(0);

    const order = await placeWebOrder({ productId: String(cola._id), quantity: 2 });
    await setStatus(order, "Confirmed").expect(200);

    const cards = await storefront();
    expect(cards.get("cola")).toMatchObject({ sold: 2, stock: 8 });
  });

  it("counts a variant's web sales on its product", async () => {
    const order = await placeWebOrder({ productId: String(shirt._id), variantId: String(blue._id), quantity: 3 });
    await setStatus(order, "Confirmed").expect(200);

    expect((await storefront()).get("shirt").sold).toBe(3);
  });

  it("adds counter sales to web sales", async () => {
    await runForTenant(velor.tenant._id, () => Variant.updateOne({ _id: blue._id }, { $set: { posSold: 4 } }));
    await placeWebOrder({ productId: String(shirt._id), variantId: String(blue._id), quantity: 1 });

    expect((await storefront()).get("shirt").sold).toBe(5);
  });

  it("stops counting a cancelled order, once, and counts it again if it is brought back", async () => {
    const order = await placeWebOrder({ productId: String(shirt._id), variantId: String(blue._id), quantity: 2 });
    await setStatus(order, "Confirmed").expect(200);

    await setStatus(order, "Cancelled").expect(200);
    let card = (await storefront()).get("shirt");
    expect(card.sold).toBe(0);
    expect(card.variants.find((v) => v.slug === "shirt-blue").stock).toBe(4);

    // Cancelling again gives nothing back twice
    await setStatus(order, "Cancelled").expect(200);
    card = (await storefront()).get("shirt");
    expect(card.sold).toBe(0);
    expect(card.variants.find((v) => v.slug === "shirt-blue").stock).toBe(4);

    // Only the variant's stock moved, never the parent product's
    const parent = await runForTenant(velor.tenant._id, () => Product.findById(shirt._id).lean());
    expect(parent.stock ?? 0).toBe(0);
    expect(parent.totalSales ?? 0).toBe(0);

    await setStatus(order, "Confirmed").expect(200);
    card = (await storefront()).get("shirt");
    expect(card.sold).toBe(2);
    expect(card.variants.find((v) => v.slug === "shirt-blue").stock).toBe(2);
  });

  it("refuses to bring a cancelled order back when its stock is gone", async () => {
    const order = await placeWebOrder({ productId: String(cola._id), quantity: 2 });
    await setStatus(order, "Cancelled").expect(200);
    await runForTenant(velor.tenant._id, () => Product.updateOne({ _id: cola._id }, { $set: { stock: 1 } }));

    await setStatus(order, "Confirmed").expect(409);
    expect((await storefront()).get("cola")).toMatchObject({ sold: 0, stock: 1 });
  });

  it("deleting a cancelled order does not give its stock back a second time", async () => {
    const order = await placeWebOrder({ productId: String(cola._id), quantity: 2 });
    await setStatus(order, "Cancelled").expect(200);

    await request(app.server).delete(`/api/v1/order/order-delete/${order._id}`).set(staff()).expect(200);
    expect((await storefront()).get("cola")).toMatchObject({ sold: 0, stock: 10 });
  });

  it("deleting a live order takes it out of best sellers", async () => {
    const order = await placeWebOrder({ productId: String(cola._id), quantity: 2 });

    await request(app.server).delete(`/api/v1/order/order-delete/${order._id}`).set(staff()).expect(200);
    expect((await storefront()).get("cola")).toMatchObject({ sold: 0, stock: 10 });
  });
});
