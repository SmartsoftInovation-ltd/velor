// GET /courier-locations/:provider/cities | cities/:cityId/zones | zones/:zoneId/areas (PL1-PL3).
// Every Pathao host is mocked (nock); nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const { cache } = require("../../src/config/redis.config");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.locations.example";
const SAVE = { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS };

describe("Courier location lookups (/courier-locations/:provider/...)", () => {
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
    resetRateLimitCounters();
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    const stale = await cache.keys("p:courier:pathao:loc:*");
    if (stale.length) await cache.del(...stale);
    tenant = await tenantFactory.create({ slug: "pathaoloc" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = (user = owner, slug = "pathaoloc") => api(ctx.server, { token: tokenFor(user), tenant: slug });
  const save = () => as().patch("/courier/settings/pathao").send(SAVE).expect(200);
  const mockToken = () => nock(HOST).post(/issue-token/).optionally().reply(200, { ...loadFixture("token").body });
  const get = (path, user = owner, slug = "pathaoloc") => as(user, slug).get(`/courier-locations/${path}`);

  it("lists cities as {id, name}", async () => {
    await save();
    mockToken();
    nock(HOST).get(/\/city-list$/).reply(200, loadFixture("cities").body);
    const res = await get("pathao/cities").expect(200);
    expect(res.body.data.items).toEqual([{ id: 1, name: "Dhaka" }]);
  });

  it("serves the second call from the cache without asking Pathao again", async () => {
    await save();
    mockToken();
    const upstream = nock(HOST).get(/\/city-list$/).once().reply(200, loadFixture("cities").body);
    await get("pathao/cities").expect(200);
    const second = await get("pathao/cities").expect(200);
    expect(upstream.isDone()).toBe(true);
    expect(second.body.data.items).toEqual([{ id: 1, name: "Dhaka" }]);
  });

  it("keeps the list under the platform key, with no tenant id in it", async () => {
    await save();
    mockToken();
    nock(HOST).get(/\/city-list$/).reply(200, loadFixture("cities").body);
    await get("pathao/cities").expect(200);
    const keys = await cache.keys("p:courier:pathao:loc:*");
    expect(keys).toEqual(["p:courier:pathao:loc:sandbox:cities"]);
    expect(keys[0]).not.toContain(String(tenant._id));
  });

  it("lists the zones of city 1", async () => {
    await save();
    mockToken();
    nock(HOST).get(/\/cities\/1\/zone-list$/).reply(200, loadFixture("zones").body);
    const res = await get("pathao/cities/1/zones").expect(200);
    expect(res.body.data.items.length).toBeGreaterThan(0);
    expect(res.body.data.items[0]).toEqual({ id: expect.any(Number), name: expect.any(String) });
  });

  it("keeps homeDelivery and pickup on areas", async () => {
    await save();
    mockToken();
    nock(HOST).get(/\/zones\/298\/area-list$/).reply(200, loadFixture("areas").body);
    const res = await get("pathao/zones/298/areas").expect(200);
    expect(res.body.data.items).toEqual([{ id: 37, name: "Bonolota", homeDelivery: true, pickup: true }]);
  });

  it.each(["abc", "0", "-1", "1.5", "01", "12345678901"])("rejects the id %s with 400 and no upstream request", async (id) => {
    await save();
    const upstream = nock(HOST).get(/.*/).reply(200, {});
    await get(`pathao/cities/${id}/zones`).expect(400);
    await get(`pathao/zones/${id}/areas`).expect(400);
    expect(upstream.isDone()).toBe(false);
  });

  it("Steadfast has no locations: 422 ACTION_NOT_SUPPORTED", async () => {
    const res = await get("steadfast/cities").expect(422);
    expect(res.body.code).toBe("ACTION_NOT_SUPPORTED");
  });

  it("an unknown provider is 422 COURIER_UNKNOWN_PROVIDER", async () => {
    const res = await get("dhl/cities").expect(422);
    expect(res.body.code).toBe("COURIER_UNKNOWN_PROVIDER");
  });

  it("an unconfigured store gets 422 COURIER_NOT_CONFIGURED before any upstream call", async () => {
    const upstream = nock(HOST).get(/.*/).reply(200, {});
    const res = await get("pathao/cities").expect(422);
    expect(res.body.code).toBe("COURIER_NOT_CONFIGURED");
    expect(upstream.isDone()).toBe(false);
  });

  it("a user with only courier-delivery:view gets 200; a user without it gets 403", async () => {
    await save();
    mockToken();
    nock(HOST).get(/\/city-list$/).reply(200, loadFixture("cities").body);
    const viewer = await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } });
    await get("pathao/cities", viewer).expect(200);
    const nobody = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
    await get("pathao/cities", nobody).expect(403);
  });
});
