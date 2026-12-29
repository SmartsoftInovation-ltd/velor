const mongoose = require("mongoose");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { flushRedis, testRedis, closeRedis, closeAppRedis } = require("../helpers/redis");
const { runForTenant, runAsPlatform } = require("../../src/tenancy/context");
const cacheUtil = require("../../src/utils/cache.util");
const { stampPurchasePrices, stampDiscountSource } = require("../../src/utils/saleCost.util");
const Product = require("../../src/models/product.model");
const Variant = require("../../src/models/variant.model");
const Discount = require("../../src/models/discount.model");

// cache.util against the real test Redis; saleCost.util against Mongo.
describe("cache.util (tenant-scoped Redis cache)", () => {
  const tenantA = new mongoose.Types.ObjectId();
  const tenantB = new mongoose.Types.ObjectId();

  beforeEach(flushRedis);
  afterAll(async () => {
    await closeAppRedis();
    await closeRedis();
  });

  it("stores JSON under t:<tenant>:<key> with the given TTL, and reads it back", async () => {
    await runForTenant(tenantA, () => cacheUtil.setCache("product:list", { n: 1 }, 120));
    expect(await testRedis().get(`t:${tenantA}:product:list`)).toBe('{"n":1}');
    const ttl = await testRedis().ttl(`t:${tenantA}:product:list`);
    expect(ttl).toBeGreaterThan(100);
    expect(ttl).toBeLessThanOrEqual(120);
    expect(await runForTenant(tenantA, () => cacheUtil.getCache("product:list"))).toEqual({ n: 1 });
  });

  it("defaults to a 60 second TTL — no cache entry lives forever", async () => {
    await runForTenant(tenantA, () => cacheUtil.setCache("k", 1));
    const ttl = await testRedis().ttl(`t:${tenantA}:k`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it("never lets one tenant read another's entry", async () => {
    await runForTenant(tenantA, () => cacheUtil.setCache("same-key", "A"));
    expect(await runForTenant(tenantB, () => cacheUtil.getCache("same-key"))).toBeNull();
  });

  it("refuses to cache without a tenant (TenancyError), uses p: for platform code", async () => {
    await expect(cacheUtil.getCache("x")).rejects.toMatchObject({ name: "TenancyError" });
    await runAsPlatform(() => cacheUtil.setCache("x", 1));
    expect(await testRedis().get("p:x")).toBe("1");
  });

  it("answers null for a corrupt entry instead of throwing", async () => {
    await testRedis().set(`t:${tenantA}:bad`, "{not json");
    expect(await runForTenant(tenantA, () => cacheUtil.getCache("bad"))).toBeNull();
  });

  it("namespace versions start at 1, go to 2 on the first bump, then count up; old keys become unreachable", async () => {
    await runForTenant(tenantA, async () => {
      expect(await cacheUtil.getNsVersion("brand")).toBe(1);
      const k1 = await cacheUtil.buildCacheKey("brand", "all");
      expect(k1).toBe("brand:v1:all");
      expect(await cacheUtil.bumpNsVersion("brand")).toBe(2);
      expect(await cacheUtil.bumpNsVersion("brand")).toBe(3);
      expect(await cacheUtil.buildCacheKey("brand", "all")).toBe("brand:v3:all");
    });
    expect(await testRedis().ttl(`t:${tenantA}:brand:v`)).toBe(-1);
  });

  it("bumping a namespace the dashboard reads also bumps the dashboard; others do not", async () => {
    await runForTenant(tenantA, async () => {
      await cacheUtil.bumpNsVersion("sales");
      expect(await cacheUtil.getNsVersion("dashboard")).toBe(2);
      await cacheUtil.bumpNsVersion("coupon");
      expect(await cacheUtil.getNsVersion("dashboard")).toBe(2);
    });
    expect([...cacheUtil.DASHBOARD_SOURCE_NAMESPACES]).toEqual(expect.arrayContaining(["sales", "purchase", "stock", "account"]));
  });

  // BUG-066: bumpOne() turns the very first INCR (result 1) into 2 with a
  // separate SET; when other bumps land in between, that SET drags the version
  // back down to 2 and keys cached at the higher versions become live again
  it("concurrent bumps never move the version backwards [BUG-066]", async () => {
    await runForTenant(tenantA, () => Promise.all(Array.from({ length: 25 }, () => cacheUtil.bumpNsVersion("load"))));
    // first bump goes 1→2, so 25 bumps land on 26
    expect(await runForTenant(tenantA, () => cacheUtil.getNsVersion("load"))).toBe(26);
  });
});

describe("stampPurchasePrices (sale line cost)", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const inTenant = (fn) => runForTenant(tenantId, fn);
  let product;
  let freeVariant;
  let unpricedVariant;

  beforeAll(connectTestDb);
  beforeEach(async () => {
    product = await inTenant(() => Product.collection.insertOne({ tenantId, name: "P", purchasePrice: 400 }));
    freeVariant = await inTenant(() => Variant.collection.insertOne({ tenantId, product: product.insertedId, purchasePrice: 0 }));
    unpricedVariant = await inTenant(() => Variant.collection.insertOne({ tenantId, product: product.insertedId }));
  });
  afterEach(clearTestDb);
  afterAll(disconnectTestDb);

  it("stamps the product's price on a product line, ignoring a price in the request", async () => {
    const [line] = await inTenant(() => stampPurchasePrices([{ productId: product.insertedId, purchasePrice: 1 }]));
    expect(line.purchasePrice).toBe(400);
  });

  it("a variant priced 0 is stamped 0; a variant with no price falls back to its product", async () => {
    const lines = await inTenant(() =>
      stampPurchasePrices([
        { productId: product.insertedId, variantId: freeVariant.insertedId },
        { productId: product.insertedId, variantId: unpricedVariant.insertedId },
      ]),
    );
    expect(lines.map((l) => l.purchasePrice)).toEqual([0, 400]);
  });

  it("keeps the first stamp of a line already on the sale", async () => {
    const [line] = await inTenant(() => stampPurchasePrices([{ productId: product.insertedId }], null, [{ productId: product.insertedId, purchasePrice: 250 }]));
    expect(line.purchasePrice).toBe(250);
  });

  it("ignores previous lines with no price or no ids and reads the catalogue instead", async () => {
    const [line] = await inTenant(() =>
      stampPurchasePrices([{ productId: product.insertedId }], null, [{ productId: product.insertedId }, { purchasePrice: 9 }]),
    );
    expect(line.purchasePrice).toBe(400);
  });

  it("stamps 0 for an unknown product; passes empty input through", async () => {
    const [line] = await inTenant(() => stampPurchasePrices([{ productId: new mongoose.Types.ObjectId() }]));
    expect(line.purchasePrice).toBe(0);
    expect(await stampPurchasePrices([])).toEqual([]);
    expect(await stampPurchasePrices(undefined)).toBeUndefined();
  });

  it("never reads another tenant's catalogue", async () => {
    const other = new mongoose.Types.ObjectId();
    const [line] = await runForTenant(other, () => stampPurchasePrices([{ productId: product.insertedId }]));
    expect(line.purchasePrice).toBe(0);
  });
});

describe("stampDiscountSource (whose discount a sale line carries)", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const inTenant = (fn) => runForTenant(tenantId, fn);
  const day = 24 * 60 * 60 * 1000;
  const insertDiscount = (fields) =>
    inTenant(() =>
      Discount.collection.insertOne({
        tenantId,
        discountName: `D${Math.random()}`,
        discountPlan: "product",
        isActive: true,
        discountValidFrom: new Date(Date.now() - 2 * day),
        discountValidTo: new Date(Date.now() + 2 * day),
        ...fields,
      }),
    );
  const insertProduct = (fields = {}) => inTenant(() => Product.collection.insertOne({ tenantId, name: `P${new mongoose.Types.ObjectId()}`, ...fields }));
  const insertVariant = (fields = {}) => inTenant(() => Variant.collection.insertOne({ tenantId, ...fields }));
  const stamp = (...args) => inTenant(() => stampDiscountSource(...args));

  let tk50; // product discount: 50 taka off
  let pct10; // variant discount: 10 percent off
  let product;
  let variant;

  beforeAll(connectTestDb);
  beforeEach(async () => {
    tk50 = (await insertDiscount({ discountType: "tk", discountValueByAmount: 50 })).insertedId;
    pct10 = (await insertDiscount({ discountType: "percentance", discountValueByPercentance: 10 })).insertedId;
    product = (await insertProduct({ discount: tk50 })).insertedId;
    variant = (await insertVariant({ product, discount: pct10 })).insertedId;
  });
  afterEach(clearTestDb);
  afterAll(async () => {
    await closeAppRedis();
    await disconnectTestDb();
  });

  it("passes empty and non-array input through untouched", async () => {
    expect(await stampDiscountSource([])).toEqual([]);
    expect(await stampDiscountSource(undefined)).toBeUndefined();
    expect(await stampDiscountSource(null)).toBeNull();
    expect(await stampDiscountSource("x")).toBe("x");
  });

  it("a line with no discount gets null, whatever the request said", async () => {
    const lines = await stamp([
      { productId: product, discount: 0, discountSource: "catalogue" },
      { productId: product, discountSource: "seller" },
      { productId: product, discount: -5 },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual([null, null, null]);
  });

  it("matches the product's catalogue discount exactly (tk ↔ amount), with and without an explicit type", async () => {
    const lines = await stamp([
      { productId: product, discount: 50, discountType: "amount" },
      { productId: product, discount: 50 },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual(["catalogue", "catalogue"]);
  });

  it("uses the variant's own discount first (percentance ↔ percent)", async () => {
    const lines = await stamp([
      { productId: product, variantId: variant, discount: 10, discountType: "percent" },
      // the product's 50 tk is not what a variant line with its own discount gets
      { productId: product, variantId: variant, discount: 50, discountType: "amount" },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual(["catalogue", "seller"]);
  });

  it("falls back to the product's discount for a variant with none", async () => {
    const bare = (await insertVariant({ product })).insertedId;
    const [line] = await stamp([{ productId: product, variantId: bare, discount: 50, discountType: "amount" }]);
    expect(line.discountSource).toBe("catalogue");
  });

  it("a type mismatch is the seller's: tk 10 vs 10 percent, percent 50 vs 50 tk", async () => {
    const lines = await stamp([
      { productId: product, discount: 50, discountType: "percent" },
      { productId: product, variantId: variant, discount: 10, discountType: "amount" },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual(["seller", "seller"]);
  });

  it("a value that differs from the catalogue's (raised or lowered) is the seller's", async () => {
    const lines = await stamp([
      { productId: product, discount: 60, discountType: "amount" },
      { productId: product, variantId: variant, discount: 5, discountType: "percent" },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual(["seller", "seller"]);
  });

  it("ignores a discountSource sent in the request", async () => {
    const [line] = await stamp([{ productId: product, discount: 30, discountType: "amount", discountSource: "catalogue" }]);
    expect(line.discountSource).toBe("seller");
  });

  it("an inactive or out-of-date catalogue discount makes the line the seller's", async () => {
    const off = (await insertDiscount({ discountType: "tk", discountValueByAmount: 20, isActive: false })).insertedId;
    const expired = (
      await insertDiscount({
        discountType: "tk",
        discountValueByAmount: 20,
        discountValidFrom: new Date(Date.now() - 10 * day),
        discountValidTo: new Date(Date.now() - 5 * day),
      })
    ).insertedId;
    const future = (
      await insertDiscount({
        discountType: "tk",
        discountValueByAmount: 20,
        discountValidFrom: new Date(Date.now() + 5 * day),
        discountValidTo: new Date(Date.now() + 10 * day),
      })
    ).insertedId;
    const ids = await Promise.all([off, expired, future].map(async (d) => (await insertProduct({ discount: d })).insertedId));
    const lines = await stamp(ids.map((productId) => ({ productId, discount: 20, discountType: "amount" })));
    expect(lines.map((l) => l.discountSource)).toEqual(["seller", "seller", "seller"]);
  });

  it("a discount with no value stored counts as 0 and never matches a positive line discount", async () => {
    const empty = (await insertDiscount({ discountType: "tk" })).insertedId;
    const emptyPct = (await insertDiscount({ discountType: "percentance" })).insertedId;
    const a = (await insertProduct({ discount: empty })).insertedId;
    const b = (await insertProduct({ discount: emptyPct })).insertedId;
    const lines = await stamp([
      { productId: a, discount: 5 },
      { productId: b, discount: 5, discountType: "percent" },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual(["seller", "seller"]);
  });

  it("a product with no catalogue discount, an unknown product, or a line with no ids is the seller's", async () => {
    const plain = (await insertProduct()).insertedId;
    const lines = await stamp([
      { productId: plain, discount: 5 },
      { productId: new mongoose.Types.ObjectId(), discount: 5 },
      { discount: 5 },
    ]);
    expect(lines.map((l) => l.discountSource)).toEqual(["seller", "seller", "seller"]);
  });

  it("keeps a previous stamp only while the discount and type are unchanged", async () => {
    // the catalogue now says 50 tk, but the line was first stamped catalogue at 40 tk
    const previous = [
      { productId: product, discount: 40, discountType: "amount", discountSource: "catalogue" },
      { productId: product, variantId: variant, discount: 7, discountSource: "seller" },
    ];
    const kept = await stamp(
      [
        { productId: product, discount: 40, discountType: "amount" },
        { productId: product, variantId: variant, discount: 7, discountType: "amount" },
      ],
      null,
      previous,
    );
    expect(kept.map((l) => l.discountSource)).toEqual(["catalogue", "seller"]);

    // value changed → re-decided; type changed → re-decided
    const redecided = await stamp(
      [
        { productId: product, discount: 50, discountType: "amount" },
        { productId: product, variantId: variant, discount: 7, discountType: "percent" },
      ],
      null,
      previous,
    );
    expect(redecided.map((l) => l.discountSource)).toEqual(["catalogue", "seller"]);

    const changedType = await stamp([{ productId: product, discount: 40, discountType: "percent" }], null, previous);
    expect(changedType[0].discountSource).toBe("seller");
  });

  it("previous lines with no stamp or no ids are not kept; all-kept lines skip the catalogue", async () => {
    const previous = [
      { productId: product, discount: 30, discountType: "amount" }, // saved before the field existed
      { discount: 30, discountSource: "catalogue" }, // no product or variant
    ];
    const [line] = await stamp([{ productId: product, discount: 30, discountType: "amount" }], null, previous);
    expect(line.discountSource).toBe("seller");

    const findSpy = jest.spyOn(Product, "find");
    const [still] = await stamp(
      [{ productId: product, discount: 30 }],
      undefined,
      [{ productId: product, discount: 30, discountSource: "catalogue" }],
    );
    expect(still.discountSource).toBe("catalogue");
    expect(findSpy).not.toHaveBeenCalled();
    findSpy.mockRestore();
  });

  it("reads inside the given session", async () => {
    const session = await mongoose.startSession();
    try {
      const [line] = await stamp([{ productId: product, variantId: variant, discount: 10, discountType: "percent" }], session);
      expect(line.discountSource).toBe("catalogue");
    } finally {
      await session.endSession();
    }
  });

  it("never reads another tenant's catalogue", async () => {
    const [line] = await runForTenant(new mongoose.Types.ObjectId(), () =>
      stampDiscountSource([{ productId: product, discount: 50, discountType: "amount" }]),
    );
    expect(line.discountSource).toBe("seller");
  });
});
