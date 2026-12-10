const jwt = require("jsonwebtoken");
const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setSettingsEnv } = require("../helpers/settings");
const { loadApp, createTenantWithStaff, STAFF_ENV } = require("../helpers/tenantApp");
const { runForTenant } = require("../../src/tenancy/context");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");
const TenantDomain = require("../../src/models/platform/tenantDomain.model");
const Product = require("../../src/models/product.model");
const Variant = require("../../src/models/variant.model");
const LimitedOffer = require("../../src/models/limitedOffer.model");
const Discount = require("../../src/models/discount.model");
const Category = require("../../src/models/category.model");
const service = require("../../src/settings/settings.service");
const { cache } = require("../../src/config/redis.config");

/**
 * A catalogue discount created in the dashboard (Discount → Create) prices the
 * storefront the same way it prices the sale form: only while it is active
 * and today falls within its dates. The shop shows the retail price struck
 * through as `compareAtPrice`, and checkout charges the discounted price.
 */
describe("storefront catalogue discounts", () => {
  let app;
  let velor;
  let cap;
  let shirt;
  let blue;
  let category;
  const envBackup = { ...process.env };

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
    await cache.flushdb();

    velor = await createTenantWithStaff({ slug: "velor", email: "staff@velor.test" });
    await TenantDomain.create({ tenantId: velor.tenant._id, host: "velor.com", status: "active", isPrimary: true });

    await runForTenant(velor.tenant._id, async () => {
      category = await Category.create({ name: "Wear", slug: "wear" });
      cap = await Product.create({ category: category._id, name: "Cap", slug: "cap", variantType: "singleVariant", retailPrice: 500, stock: 10, purchasePrice: 0 });
      shirt = await Product.create({ category: category._id, name: "Shirt", slug: "shirt", variantType: "multipleVariant", purchasePrice: 0 });
      blue = await Variant.create({ product: shirt._id, variantName: "Shirt Blue", slug: "shirt-blue", color: "Blue", retailPrice: 900, stockVariant: 4 });
      await Variant.create({ product: shirt._id, variantName: "Shirt Red", slug: "shirt-red", color: "Red", retailPrice: 800, stockVariant: 2 });
      shirt.variant = await Variant.find({ product: shirt._id }).distinct("_id");
      await shirt.save();
      await LimitedOffer.create({ product: cap._id, priority: 1 });
      await LimitedOffer.create({ product: shirt._id, variant: blue._id, priority: 2 });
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
    "x-tenant": velor.tenant.slug,
    Authorization: `Bearer ${jwt.sign({ sub: String(velor.user._id), tid: String(velor.tenant._id), tv: 0 }, STAFF_ENV.ACCESS_TOKEN_SECRET, { expiresIn: "1d" })}`,
  });
  const shop = (path) => request(app.server).get(`/api/v1/shop${path}`).set({ "x-tenant-host": "velor.com" });
  const day = (offsetDays) => new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);

  // The dashboard form sends date-only values
  const createFlatHalfOff = (overrides = {}) =>
    request(app.server)
      .post("/api/v1/discount")
      .set(staff())
      .send({
        discountName: "Half off everything",
        discountValidFrom: day(-1),
        discountValidTo: day(1),
        discountType: "percentance",
        discountValueByPercentance: 50,
        discountPlan: "flat",
        ...overrides,
      })
      .expect(201);

  const expectFullPrice = async () => {
    const list = (await shop("/products").expect(200)).body.data.products;
    expect(list.find((p) => p.slug === "cap")).toMatchObject({ price: 500, compareAtPrice: null });
    expect(list.find((p) => p.slug === "shirt")).toMatchObject({ price: 800, compareAtPrice: null });
  };

  it("a flat 50% discount halves every storefront price and keeps the retail price to strike through", async () => {
    await expectFullPrice();
    await createFlatHalfOff();

    const list = (await shop("/products").expect(200)).body.data.products;
    const capCard = list.find((p) => p.slug === "cap");
    expect(capCard).toMatchObject({ price: 250, maxPrice: 250, compareAtPrice: 500 });
    expect(capCard).not.toHaveProperty("discount");
    const shirtCard = list.find((p) => p.slug === "shirt");
    expect(shirtCard).toMatchObject({ price: 400, maxPrice: 450, compareAtPrice: 800 });
    expect(shirtCard.variants.find((v) => v.slug === "shirt-blue")).toMatchObject({ price: 450, compareAtPrice: 900 });

    const one = (await shop("/products/shirt").expect(200)).body.data.product;
    expect(one).toMatchObject({ price: 400, compareAtPrice: 800 });

    const offers = (await shop("/limited-offers").expect(200)).body.data.products;
    expect(offers).toHaveLength(2);
    expect(offers[0]).toMatchObject({ slug: "cap", price: 250, compareAtPrice: 500 });
    expect(offers[1]).toMatchObject({ slug: "shirt", variantId: String(blue._id), price: 450, compareAtPrice: 900 });
  });

  it("a flat amount discount takes that many taka off each item", async () => {
    await createFlatHalfOff({ discountType: "tk", discountValueByAmount: 100, discountValueByPercentance: 0 });
    const list = (await shop("/products").expect(200)).body.data.products;
    expect(list.find((p) => p.slug === "cap")).toMatchObject({ price: 400, compareAtPrice: 500 });
  });

  it("a flat discount also reaches a product added after it was created", async () => {
    await createFlatHalfOff();
    await runForTenant(velor.tenant._id, () =>
      Product.create({ category: category._id, name: "Bag", slug: "bag", variantType: "singleVariant", retailPrice: 1000, stock: 1, purchasePrice: 0 }),
    );
    const list = (await shop("/products").expect(200)).body.data.products;
    expect(list.find((p) => p.slug === "bag")).toMatchObject({ price: 500, compareAtPrice: 1000 });
  });

  it("a discount outside its dates is not applied", async () => {
    await createFlatHalfOff({ discountValidFrom: day(2), discountValidTo: day(5) });
    await expectFullPrice();
  });

  it("deactivating puts prices back, activating applies them again, and the toggle flips isActive", async () => {
    const { slug } = (await createFlatHalfOff()).body.data;
    // Warm the storefront caches while the discount is on
    await shop("/products").expect(200);
    await shop("/limited-offers").expect(200);

    const off = await request(app.server).post(`/api/v1/discount/deactive?slug=${slug}`).set(staff()).expect(200);
    expect(off.body.data.isActive).toBe(false);
    expect((await runForTenant(velor.tenant._id, () => Discount.findOne({ slug }).lean())).isActive).toBe(false);
    await expectFullPrice();
    const offers = (await shop("/limited-offers").expect(200)).body.data.products;
    expect(offers[0]).toMatchObject({ price: 500, compareAtPrice: null });

    // The dashboard list shows the new status straight away
    const listed = (await request(app.server).get("/api/v1/discount").set(staff()).expect(200)).body.data;
    expect(listed.find((d) => d.slug === slug).isActive).toBe(false);

    // A second click from a list still showing "active" is not an error
    await request(app.server).post(`/api/v1/discount/deactive?slug=${slug}`).set(staff()).expect(200);

    const on = await request(app.server).post(`/api/v1/discount/active?slug=${slug}`).set(staff()).expect(200);
    expect(on.body.data.isActive).toBe(true);
    const list = (await shop("/products").expect(200)).body.data.products;
    expect(list.find((p) => p.slug === "cap")).toMatchObject({ price: 250, compareAtPrice: 500 });
  });

  it("the cart is priced at the discounted price, like the storefront", async () => {
    await createFlatHalfOff();
    const res = await request(app.server)
      .put("/api/v1/shop/cart")
      .set({ "x-tenant-host": "velor.com", "x-guest-id": "guest-abc" })
      .send({
        items: [
          { productId: String(cap._id), quantity: 2 },
          { productId: String(shirt._id), variantId: String(blue._id), quantity: 1 },
        ],
      })
      .expect(200);
    expect(res.body.data.cart.items.map((i) => i.unitPrice)).toEqual([250, 450]);
    expect(res.body.data.cart.subTotal).toBe(250 * 2 + 450);
  });
});
