const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setSettingsEnv } = require("../helpers/settings");
const { loadApp, createTenantWithStaff, STAFF_ENV } = require("../helpers/tenantApp");
const { runForTenant } = require("../../src/tenancy/context");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const TenantDomain = require("../../src/models/platform/tenantDomain.model");
const Product = require("../../src/models/product.model");
const Category = require("../../src/models/category.model");
const service = require("../../src/settings/settings.service");
const { cache } = require("../../src/config/redis.config");

/**
 * A shopper's review must reach the product page's Reviews tab and the
 * product's card (rating and count) on the next visit, cached or not.
 */

describe("storefront product reviews", () => {
  let app;
  let velor;
  let pizza;
  const envBackup = { ...process.env };

  const VELOR = { "x-tenant-host": "velor.com" };
  const PIZZA = { "x-tenant-host": "pizzashop.com" };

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
    pizza = await createTenantWithStaff({ slug: "pizzashop", email: "staff@pizza.test" });
    await TenantDomain.create({ tenantId: velor.tenant._id, host: "velor.com", status: "active" });
    await TenantDomain.create({ tenantId: pizza.tenant._id, host: "pizzashop.com", status: "active" });

    await runForTenant(velor.tenant._id, async () => {
      const category = await Category.create({ name: "Drinks", slug: "drinks" });
      await Product.create({ name: "Cola", slug: "cola", category: category._id, retailPrice: 500, variantType: "singleVariant", stock: 3 });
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

  const signUp = async (headers, email, name = "Rahim") => {
    const res = await request(app.server)
      .post("/api/v1/shop/auth/register")
      .set(headers)
      .send({ name, email, password: "Shopper-Pass1" })
      .expect(201);
    return { ...headers, Authorization: `Bearer ${res.body.data.accessToken}` };
  };
  const post = (headers, body, slug = "cola") =>
    request(app.server).post(`/api/v1/shop/products/${slug}/reviews`).set(headers).send(body);
  const reviews = (headers, slug = "cola") => request(app.server).get(`/api/v1/shop/products/${slug}/reviews`).set(headers);
  const card = async (headers) => {
    const res = await request(app.server).get("/api/v1/shop/products").set(headers).expect(200);
    return res.body.data.products.find((p) => p.slug === "cola");
  };
  const page = async (headers) => (await request(app.server).get("/api/v1/shop/products/cola").set(headers).expect(200)).body.data.product;

  it("shows a submitted review on the product page and on the card, past the cache", async () => {
    // Warm both caches first, as a visit before the review would
    expect(await card(VELOR)).toMatchObject({ rating: 0, reviewCount: 0 });
    expect(await page(VELOR)).toMatchObject({ rating: 0, reviewCount: 0 });

    const rahim = await signUp(VELOR, "rahim@example.com");
    const res = await post(rahim, { rating: 5, title: "Great", body: "Cold and fizzy", name: "Rahim U." }).expect(201);
    expect(res.body.data.review).toMatchObject({ author: "Rahim U.", rating: 5, title: "Great", body: "Cold and fizzy" });

    const karim = await signUp(VELOR, "karim@example.com", "Karim");
    await post(karim, { rating: 4 }).expect(201);

    const list = (await reviews(VELOR).expect(200)).body.data.reviews;
    expect(list.map((r) => [r.author, r.rating])).toEqual([["Karim", 4], ["Rahim U.", 5]]);

    expect(await card(VELOR)).toMatchObject({ rating: 4.5, reviewCount: 2 });
    expect(await page(VELOR)).toMatchObject({ rating: 4.5, reviewCount: 2 });
  });

  it("keeps one review per shopper: posting again edits it", async () => {
    const rahim = await signUp(VELOR, "rahim@example.com");
    await post(rahim, { rating: 2, body: "Flat" }).expect(201);
    await post(rahim, { rating: 5, body: "Better the second time" }).expect(201);

    const list = (await reviews(VELOR).expect(200)).body.data.reviews;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ author: "Rahim", rating: 5, body: "Better the second time" });
    expect(await card(VELOR)).toMatchObject({ rating: 5, reviewCount: 1 });
  });

  it("refuses a guest, a bad rating and an unknown product", async () => {
    await post(VELOR, { rating: 5 }).expect(401);
    const rahim = await signUp(VELOR, "rahim@example.com");
    await post(rahim, { rating: 0 }).expect(400);
    await post(rahim, { rating: 6 }).expect(400);
    await post(rahim, { rating: 5 }, "nope").expect(404);
    expect((await reviews(VELOR).expect(200)).body.data.reviews).toEqual([]);
  });

  it("keeps reviews inside their store", async () => {
    const rahim = await signUp(VELOR, "rahim@example.com");
    await post(rahim, { rating: 5 }).expect(201);
    // The other store has no "cola" at all
    await reviews(PIZZA).expect(404);
  });
});
