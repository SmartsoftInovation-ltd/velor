// GET /courier/settings/:courier/stores (PS4): the store picker's list, cached per Pathao account
// for 10 minutes. Every Pathao host is mocked (nock); nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const settings = require("../../src/settings/settings.service");
const { cache } = require("../../src/config/redis.config");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.stores.example";
const SAVE = { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS };

describe("Courier store list (/courier/settings/:courier/stores)", () => {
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
    tenant = await tenantFactory.create({ slug: "pathaostores" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = (user = owner, slug = "pathaostores") => api(ctx.server, { token: tokenFor(user), tenant: slug });
  const save = (body, user = owner, slug = "pathaostores") => as(user, slug).patch("/courier/settings/pathao").send(body);
  const storesBody = (over = {}) => {
    const body = loadFixture("stores").body;
    body.data.data = [{ ...body.data.data[0], ...over }];
    return body;
  };
  const mockToken = () => nock(HOST).post(/issue-token/).optionally().reply(200, { ...loadFixture("token").body });
  const mockStores = (body = storesBody()) => nock(HOST).get(/\/stores/).reply(200, body);
  const stores = (user = owner, slug = "pathaostores", courier = "pathao") => as(user, slug).get(`/courier/settings/${courier}/stores`);

  it("two GETs make one stores call upstream and carry the same cachedAt", async () => {
    await save(SAVE).expect(200);
    mockToken();
    const upstream = mockStores();
    const first = (await stores().expect(200)).body.data;
    const second = (await stores().expect(200)).body.data;
    expect(upstream.isDone()).toBe(true);
    expect(nock.pendingMocks().filter((m) => /stores/.test(m))).toHaveLength(0);
    expect(first.stores).toEqual([
      { storeId: 130820, name: "Test Store", address: "House 1, Road 1, Test Area, Dhaka", active: true, cityId: 1, zoneId: 298, isDefault: true, isDefaultReturn: false },
    ]);
    expect(second.stores).toEqual(first.stores);
    expect(second.cachedAt).toBe(first.cachedAt);
  });

  it("keeps the list under t:<tenantId>:courier:pathao:stores:<hash> for at most 600 seconds", async () => {
    await save(SAVE).expect(200);
    mockToken();
    mockStores();
    await stores().expect(200);
    const keys = await cache.keys(`t:${tenant._id}:courier:pathao:stores:*`);
    expect(keys).toHaveLength(1);
    const ttl = await cache.ttl(keys[0]);
    expect(ttl).toBeGreaterThan(590);
    expect(ttl).toBeLessThanOrEqual(600);
  });

  it("returns an inactive store with active:false", async () => {
    await save(SAVE).expect(200);
    mockToken();
    mockStores(storesBody({ is_active: 0 }));
    const { stores: list } = (await stores().expect(200)).body.data;
    expect(list).toHaveLength(1);
    expect(list[0].active).toBe(false);
  });

  it("works while the courier is switched off", async () => {
    await save({ ...SAVE, enabled: false }).expect(200);
    mockToken();
    mockStores();
    expect((await stores().expect(200)).body.data.stores).toHaveLength(1);
  });

  it("Steadfast has no stores: 422 ACTION_NOT_SUPPORTED, an unknown courier 404", async () => {
    const res = await stores(owner, "pathaostores", "steadfast").expect(422);
    expect(res.body.code || res.body.errorCode || JSON.stringify(res.body)).toContain("ACTION_NOT_SUPPORTED");
    await stores(owner, "pathaostores", "nope").expect(404);
  });

  it("without saved credentials: 422 COURIER_NOT_CONFIGURED naming the four fields", async () => {
    const res = await stores().expect(422);
    expect(JSON.stringify(res.body)).toContain("COURIER_NOT_CONFIGURED");
    expect(res.body.message).toBe("Save the Pathao client ID, client secret, login email and password first.");
  });

  it("a user with only courier-merchant:view gets 200; a user without it gets 403", async () => {
    await save(SAVE).expect(200);
    mockToken();
    mockStores();
    const viewer = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
    await stores(viewer).expect(200);
    const nobody = await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } });
    await stores(nobody).expect(403);
  });

  it("two stores with the same sandbox credentials each ask Pathao and each see their own list", async () => {
    const other = await tenantFactory.create({ slug: "pathaostores-b" });
    const otherOwner = await createUserIn(other, { owner: true });
    await save(SAVE).expect(200);
    await save(SAVE, otherOwner, "pathaostores-b").expect(200);
    nock(HOST).post(/issue-token/).times(2).optionally().reply(200, { ...loadFixture("token").body });
    nock(HOST).get(/\/stores/).reply(200, storesBody({ store_id: 111, store_name: "Store of A" }));
    nock(HOST).get(/\/stores/).reply(200, storesBody({ store_id: 222, store_name: "Store of B" }));
    const a = (await stores().expect(200)).body.data.stores;
    const b = (await stores(otherOwner, "pathaostores-b").expect(200)).body.data.stores;
    expect(a[0].storeId).toBe(111);
    expect(b[0].storeId).toBe(222);
    expect((await stores().expect(200)).body.data.stores[0].storeId).toBe(111);
    expect((await stores(otherOwner, "pathaostores-b").expect(200)).body.data.stores[0].storeId).toBe(222);
  });

  it("the answer holds no token or secret", async () => {
    await save(SAVE).expect(200);
    mockToken();
    mockStores();
    const text = JSON.stringify((await stores().expect(200)).body);
    const token = loadFixture("token").body;
    [TEST_CREDS.clientSecret, TEST_CREDS.password, token.access_token, token.refresh_token].forEach((s) => expect(text).not.toContain(s));
  });

  it("a cache error falls back to a direct fetch with one fixed warning", async () => {
    await save(SAVE).expect(200);
    mockToken();
    mockStores();
    const spy = jest.spyOn(cache, "get").mockRejectedValue(new Error("redis down"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await stores().expect(200);
      expect(res.body.data.stores).toHaveLength(1);
      expect(warn.mock.calls.filter((c) => c[0] === "[Courier:stores] cache unavailable")).toHaveLength(1);
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
  });
});
