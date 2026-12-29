// Sprint 3 Task 12: POST /shipments/quote (PH1). Pathao's price plan, cached per store for an
// hour; the COD fee is worked out after the cache. Every Pathao host is mocked with nock.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { tenantKeys, testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.quote.example";
const PRICE = "/aladdin/api/v1/merchant/price-plan";
const BODY = { provider: "pathao", itemType: "parcel", deliverySpeed: "normal", weightKg: 0.5, cityId: 1, zoneId: 298 };

describe("POST /shipments/quote (Task 12)", () => {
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

  const setUp = async (slug) => {
    const t = await tenantFactory.create({ slug });
    const user = await createUserIn(t, { owner: true });
    await settings.updateSection(t._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(t._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    return { t, user, slug };
  };

  beforeEach(async () => {
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    ({ t: tenant, user: owner } = await setUp("pathaoquote"));
  });
  afterEach(() => {
    nock.cleanAll();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
  });

  const quote = (body, { user = owner, slug = "pathaoquote" } = {}) =>
    api(ctx.server, { token: tokenFor(user), tenant: slug }).post("/shipments/quote").send(body);
  const mockToken = () => nock(HOST).post(/issue-token/).optionally().reply(200, loadFixture("token").body);
  const mockPrice = (times = 1) => {
    const sent = [];
    const scope = nock(HOST).post(PRICE, (b) => { sent.push(b); return true; }).times(times).reply(200, loadFixture("price-plan").body);
    return { scope, sent };
  };

  it("answers the plan with codPercentage as a fraction and the COD fee for codAmount", async () => {
    mockToken();
    const { sent } = mockPrice();
    const res = await quote({ ...BODY, codAmount: 1250 }).expect(200);
    expect(res.body.data).toEqual({
      finalPrice: 80,
      price: 80,
      discount: 0,
      promoDiscount: 0,
      additionalCharge: 0,
      codPercentage: 0.01,
      codEnabled: true,
      planId: 69,
      codFeeEstimate: 12.5,
      cachedAt: expect.any(String),
    });
    expect(sent).toEqual([{ store_id: 130820, item_type: 2, delivery_type: 48, item_weight: 0.5, recipient_city: 1, recipient_zone: 298 }]);
  });

  it("a second call with another codAmount is served from the cache and recomputes the fee", async () => {
    mockToken();
    const { sent } = mockPrice(2);
    const first = await quote({ ...BODY, codAmount: 1250 }).expect(200);
    const second = await quote({ ...BODY, codAmount: 2000 }).expect(200);
    expect(sent).toHaveLength(1);
    expect(second.body.data.codFeeEstimate).toBe(20);
    expect(second.body.data.cachedAt).toBe(first.body.data.cachedAt);
  });

  it("keeps the quote under t:<tenant>:courier:pathao:quote:<32 hex> for at most an hour", async () => {
    mockToken();
    mockPrice();
    await quote(BODY).expect(200);
    const keys = await tenantKeys(tenant._id, "courier:pathao:quote:*");
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^t:${tenant._id}:courier:pathao:quote:[0-9a-f]{32}$`));
    const ttl = await testRedis().ttl(keys[0]);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(3600);
  });

  it("another zone asks Pathao again", async () => {
    mockToken();
    const { sent } = mockPrice(2);
    await quote(BODY).expect(200);
    await quote({ ...BODY, zoneId: 299 }).expect(200);
    expect(sent.map((b) => b.recipient_zone)).toEqual([298, 299]);
  });

  it("a missing zone is 422 COURIER_VALIDATION_FAILED with fields[destination.zoneId] and no request", async () => {
    const upstream = nock(HOST).post(/.*/).reply(200, {});
    const { zoneId: _z, ...noZone } = BODY; // eslint-disable-line no-unused-vars
    const res = await quote(noZone).expect(422);
    expect(res.body.code).toBe("COURIER_VALIDATION_FAILED");
    expect(res.body.data.fields["destination.zoneId"]).toEqual(expect.any(String));
    expect(upstream.isDone()).toBe(false);
  });

  it("Steadfast has no quote: 422 ACTION_NOT_SUPPORTED", async () => {
    const res = await quote({ ...BODY, provider: "steadfast" }).expect(422);
    expect(res.body.code).toBe("ACTION_NOT_SUPPORTED");
  });

  it("a paused account answers 503 COURIER_RATE_LIMITED without asking Pathao", async () => {
    await runForTenant(tenant._id, () => CourierIntegrationState.create({
      provider: "pathao", pausedUntil: new Date(Date.now() + 600000), pauseReason: "lockout",
    }));
    const upstream = nock(HOST).post(/.*/).reply(200, {});
    const res = await quote(BODY).expect(503);
    expect(res.body.code).toBe("COURIER_RATE_LIMITED");
    expect(upstream.isDone()).toBe(false);
  });

  it("Pathao 500 three times is 502 COURIER_UNAVAILABLE and nothing is cached", async () => {
    mockToken();
    nock(HOST).post(PRICE).times(3).reply(500, { message: "Server Error", type: "error", code: 500 });
    const res = await quote(BODY).expect(502);
    expect(res.body.code).toBe("COURIER_UNAVAILABLE");
    expect(await tenantKeys(tenant._id, "courier:pathao:quote:*")).toHaveLength(0);
  }, 15000);

  it("two stores with the same input each ask Pathao (the cache is per store)", async () => {
    const other = await setUp("pathaoquoteb");
    mockToken();
    mockToken();
    const { sent } = mockPrice(2);
    await quote(BODY).expect(200);
    await quote(BODY, { user: other.user, slug: other.slug }).expect(200);
    expect(sent).toHaveLength(2);
  });

  it("a cache fault falls back to Pathao with one fixed warning", async () => {
    const cacheUtil = require("../../src/utils/cache.util");
    const spy = jest.spyOn(cacheUtil, "getCache").mockRejectedValueOnce(new Error("redis down"));
    mockToken();
    const { sent } = mockPrice();
    const res = await quote({ ...BODY, codAmount: 100 }).expect(200);
    spy.mockRestore();
    expect(sent).toHaveLength(1);
    expect(res.body.data.codFeeEstimate).toBe(1);
    expect(console.warn).toHaveBeenCalledWith("[Courier:quote] cache unavailable");
  });

  it("weight above 10 kg is refused by the shape check (400)", async () => {
    await quote({ ...BODY, weightKg: 11 }).expect(400);
  });
});
