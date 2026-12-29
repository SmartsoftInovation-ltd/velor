// Pathao Sprint 02 Task 18: the Pathao settings, store list and location routes leak no secret
// (response bodies, headers, audit rows, logs) and stay inside the caller's own store (keys, settings,
// x-tenant). Every Pathao host is mocked (nock); nothing reaches the network.
const nock = require("nock");
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { setPlatformEnv, createPlatformUser } = require("../helpers/platform");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const { eventually } = require("../helpers/wait");
const { auditQueue } = require("../../src/queues/audit.queue");
const { cache } = require("../../src/config/redis.config");
const { credHash } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const { TEST_CREDS, TEST_WEBHOOK, loadFixture } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.security.example";
const SAVE = { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS, webhookSecret: TEST_WEBHOOK.secret, webhookIntegrationSecret: TEST_WEBHOOK.integration };
const TOKEN = loadFixture("token").body;
const TEST_STATUS = 200;
const STORES_STATUS = 502;
const UNKNOWN_STATUS = 404;
const SECRETS = [TEST_CREDS.clientSecret, TEST_CREDS.password, TEST_WEBHOOK.secret, TEST_WEBHOOK.integration, TOKEN.access_token, TOKEN.refresh_token];

describe("Pathao settings, stores and locations: no secret leaks, no store crosses", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;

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
    A = await tenantFactory.create({ slug: "pathsec-a" });
    B = await tenantFactory.create({ slug: "pathsec-b" });
    ownerA = await createUserIn(A, { owner: true });
    ownerB = await createUserIn(B, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = (user, slug) => api(ctx.server, { token: tokenFor(user), tenant: slug });
  const asA = () => as(ownerA, "pathsec-a");
  const asB = () => as(ownerB, "pathsec-b");
  const mockUpstream = () => {
    nock(HOST).post(/issue-token/).optionally().times(5).reply(200, { ...TOKEN });
    nock(HOST).get(/\/stores/).optionally().times(5).reply(200, loadFixture("stores").body);
    nock(HOST).get(/\/city-list$/).optionally().times(5).reply(200, loadFixture("cities").body);
    nock(HOST).get(/\/cities\/\d+\/zone-list$/).optionally().times(5).reply(200, loadFixture("zones").body);
    nock(HOST).get(/\/zones\/\d+\/area-list$/).optionally().times(5).reply(200, loadFixture("areas").body);
  };
  const platformAuth = async () => {
    setPlatformEnv();
    return { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser())}` };
  };
  const wholeAnswer = (res) => JSON.stringify(res.body) + JSON.stringify(res.headers) + (res.text || "");
  const expectClean = (res) => {
    const text = wholeAnswer(res);
    SECRETS.forEach((secret) => expect(text).not.toContain(secret));
  };
  const tokenKey = (tenant, over = {}) =>
    `t:${tenant._id}:courier:pathao:token:${credHash({ tenantId: tenant._id, environment: "sandbox", credentials: { ...TEST_CREDS, ...over } })}`;
  const seedToken = (tenant) => cache.set(tokenKey(tenant), JSON.stringify({ accessToken: "seeded", expiresAt: Date.now() + 3600000 }), "PX", 3600000);

  describe("no secret in any answer", () => {
    it("settings GET, PATCH, POST test, stores, cities, zones and areas", async () => {
      mockUpstream();
      expectClean(await asA().get("/courier/settings/pathao").expect(200));
      expectClean(await asA().patch("/courier/settings/pathao").send(SAVE).expect(200));
      expectClean(await asA().get("/courier/settings/pathao").expect(200));
      expectClean(await asA().post("/courier/settings/pathao/test").expect(200));
      expectClean(await asA().get("/courier/settings/pathao/stores").expect(200));
      expectClean(await asA().get("/courier-locations/pathao/cities").expect(200));
      expectClean(await asA().get("/courier-locations/pathao/cities/1/zones").expect(200));
      expectClean(await asA().get("/courier-locations/pathao/zones/1/areas").expect(200));
    });

    it("error answers (bad login, not configured, unknown courier) carry no secret either", async () => {
      expectClean(await asA().get("/courier/settings/pathao/stores").expect(422));
      expectClean(await asA().get("/courier-locations/pathao/cities").expect(422));
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      const first = nock(HOST).post(/issue-token/).reply(401, { message: "Unauthorized", type: "error", code: 401 });
      const testRes = await asA().post("/courier/settings/pathao/test");
      expect(testRes.status).toBe(TEST_STATUS);
      expect(first.isDone()).toBe(true);
      expectClean(testRes);
      // the 401 paused these credentials: a save that changes the secret and back clears the pause so
      // the second login really reaches upstream and its echoing reply is consumed
      await asA().patch("/courier/settings/pathao").send({ clientSecret: "csecret-changed-2222" }).expect(200);
      await asA().patch("/courier/settings/pathao").send({ clientSecret: TEST_CREDS.clientSecret }).expect(200);
      const second = nock(HOST).post(/issue-token/).reply(401, { message: `bad ${TEST_CREDS.password} ${TEST_CREDS.clientSecret}`, type: "error", code: 401 });
      const storesRes = await asA().get("/courier/settings/pathao/stores");
      expect(storesRes.status).toBe(STORES_STATUS);
      expect(second.isDone()).toBe(true);
      expectClean(storesRes);
      const unknown = await asA().get("/courier/settings/nope/stores");
      expect(unknown.status).toBe(UNKNOWN_STATUS);
      expectClean(unknown);
    });

    it("the platform tenant settings read, the save and the connection test", async () => {
      const headers = await platformAuth();
      const base = `/api/v1/platform/tenants/${A._id}/settings`;
      const send = (method, url, body) => {
        let req = request(ctx.server)[method](url).set(headers);
        if (body) req = req.send(body);
        return req;
      };
      expectClean(await send("patch", `${base}/couriers/pathao`, SAVE).expect(200));
      expectClean(await send("get", base).expect(200));
      const probe = nock(HOST).post(/issue-token/).reply(200, { ...TOKEN });
      const probeStores = nock(HOST).get(/\/stores/).reply(200, loadFixture("stores").body);
      const res = await send("post", `${base}/couriers/pathao/test`);
      expect(res.status).toBe(200);
      expect(probe.isDone()).toBe(true);
      expect(probeStores.isDone()).toBe(true);
      expectClean(res);
    });
  });

  describe("tenant A's token with tenant B's x-tenant header", () => {
    it.each([
      ["get", "/courier/settings/pathao", null],
      ["patch", "/courier/settings/pathao", SAVE],
      ["post", "/courier/settings/pathao/test", null],
      ["get", "/courier/settings/pathao/stores", null],
      ["get", "/courier-locations/pathao/cities", null],
      ["get", "/courier-locations/pathao/cities/1/zones", null],
      ["get", "/courier-locations/pathao/zones/1/areas", null],
    ])("%s %s is refused with 401 and changes nothing", async (method, url, body) => {
      await asB().patch("/courier/settings/pathao").send({ ...SAVE, clientId: "b-client-id" }).expect(200);
      let req = api(ctx.server, { token: tokenFor(ownerA), tenant: "pathsec-b" })[method](url);
      if (body) req = req.send(body);
      const res = await req;
      expect(res.status).toBe(401);
      expectClean(res);
      expect((await asB().get("/courier/settings/pathao").expect(200)).body.data.values.clientId).toBe("b-client-id");
      expect((await asA().get("/courier/settings/pathao").expect(200)).body.data.values.clientId).toBeFalsy();
    });
  });

  describe("one store never reads or changes another's data", () => {
    it("B never reads A's settings", async () => {
      await asA().patch("/courier/settings/pathao").send({ ...SAVE, clientId: "only-a-client" }).expect(200);
      const b = (await asB().get("/courier/settings/pathao").expect(200)).body.data;
      expect(b.connected).toBe(false);
      expect(JSON.stringify(b)).not.toContain("only-a-client");
      expect(b.values.password).toEqual({ isSet: false, updatedAt: null });
    });

    it("B never reads A's store list: B has no credentials and gets 422, A's cache keys stay A's", async () => {
      mockUpstream();
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await asA().get("/courier/settings/pathao/stores").expect(200);
      const keysA = await cache.keys(`t:${A._id}:courier:pathao:stores:*`);
      expect(keysA).toHaveLength(1);
      expect(await cache.keys(`t:${B._id}:courier:pathao:stores:*`)).toHaveLength(0);
      const res = await asB().get("/courier/settings/pathao/stores").expect(422);
      expect(res.body.code).toBe("COURIER_NOT_CONFIGURED");
      expect(await cache.keys(`t:${B._id}:courier:pathao:stores:*`)).toHaveLength(0);
      expect(JSON.stringify(res.body)).not.toContain("Test Store");
    });

    it("B with the same credentials but another upstream reply gets B's own stores, A's cache untouched", async () => {
      const otherStores = JSON.parse(JSON.stringify(loadFixture("stores").body));
      otherStores.data.data[0].store_name = "Tenant B Store";
      nock(HOST).post(/issue-token/).optionally().times(5).reply(200, { ...TOKEN });
      const storesA = nock(HOST).get(/\/stores/).reply(200, loadFixture("stores").body);
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await asB().patch("/courier/settings/pathao").send(SAVE).expect(200);
      const a = await asA().get("/courier/settings/pathao/stores").expect(200);
      expect(storesA.isDone()).toBe(true);
      expect(JSON.stringify(a.body)).toContain("Test Store");
      const keysA = await cache.keys(`t:${A._id}:courier:pathao:stores:*`);
      expect(keysA).toHaveLength(1);
      const cachedA = await cache.get(keysA[0]);
      const storesB = nock(HOST).get(/\/stores/).reply(200, otherStores);
      const b = await asB().get("/courier/settings/pathao/stores").expect(200);
      expect(storesB.isDone()).toBe(true);
      expect(JSON.stringify(b.body)).toContain("Tenant B Store");
      expect(JSON.stringify(b.body)).not.toContain("Test Store");
      const keysB = await cache.keys(`t:${B._id}:courier:pathao:stores:*`);
      expect(keysB).toHaveLength(1);
      expect(keysB[0]).not.toBe(keysA[0]);
      expect(await cache.keys(`t:${A._id}:courier:pathao:stores:*`)).toEqual(keysA);
      expect(await cache.get(keysA[0])).toBe(cachedA);
      expect(cachedA).not.toContain("Tenant B Store");
    });

    it("B with A's sandbox credentials never sends A's cached token: it issues its own", async () => {
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await asB().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await cache.set(tokenKey(A), JSON.stringify({ accessToken: "a-only-token-fixture", expiresAt: Date.now() + 3600000 }), "PX", 3600000);
      const seen = [];
      const issued = nock(HOST).post(/issue-token/).reply(200, { ...TOKEN });
      nock(HOST).get(/\/stores/).reply(function () {
        seen.push(this.req.headers.authorization);
        return [200, loadFixture("stores").body];
      });
      await asB().get("/courier/settings/pathao/stores").expect(200);
      expect(issued.isDone()).toBe(true);
      expect(seen).toEqual([`Bearer ${TOKEN.access_token}`]);
      expect(seen.join()).not.toContain("a-only-token-fixture");
      expect(await cache.exists(tokenKey(B))).toBe(1);
      expect(await cache.exists(tokenKey(A))).toBe(1);
      expect(JSON.parse(await cache.get(tokenKey(A))).accessToken).toBe("a-only-token-fixture");
    });

    it("every key a request writes sits under its own tenant's t:<id>: prefix, the shared location cache or the per-account rate-limit hash", async () => {
      mockUpstream();
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await asA().post("/courier/settings/pathao/test").expect(200);
      await asA().get("/courier/settings/pathao/stores").expect(200);
      await asA().get("/courier-locations/pathao/cities").expect(200);
      const own = await cache.keys(`t:${A._id}:courier:pathao:*`);
      expect(own.length).toBeGreaterThan(0);
      expect(await cache.keys(`t:${B._id}:*`)).toHaveLength(0);
      const all = await cache.keys("*courier:pathao*");
      expect(all.filter((k) => !(k.startsWith(`t:${A._id}:`) || k.startsWith("p:courier:pathao:loc:") || /^p:courier:pathao:rl:[0-9a-f]{16}(:fg)?$/.test(k)))).toEqual([]);
    });

    it("B's own token key is not read by A and A's credential reset never deletes B's keys", async () => {
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await asB().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await seedToken(A);
      await seedToken(B);
      expect(await cache.exists(tokenKey(A))).toBe(1);
      expect(await cache.exists(tokenKey(B))).toBe(1);
      await asA().patch("/courier/settings/pathao").send({ clientSecret: "csecret-changed-1111" }).expect(200);
      expect(await cache.exists(tokenKey(A))).toBe(0);
      expect(await cache.exists(tokenKey(B))).toBe(1);
      await asA().patch("/courier/settings/pathao").send({ environment: "live" }).expect(200);
      expect(await cache.exists(tokenKey(B))).toBe(1);
    });

    it("A's save never changes B's settings", async () => {
      await asB().patch("/courier/settings/pathao").send({ ...SAVE, clientId: "b-client" }).expect(200);
      await asA().patch("/courier/settings/pathao").send({ ...SAVE, clientId: "a-client" }).expect(200);
      expect((await asB().get("/courier/settings/pathao").expect(200)).body.data.values.clientId).toBe("b-client");
    });
  });

  describe("audit rows", () => {
    it("hold field names only, never a value", async () => {
      await asA().patch("/courier/settings/pathao").send(SAVE).expect(200);
      await eventually(async () => {
        const jobs = (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
          .filter((j) => j.data.entity?.type === "courier-settings");
        expect(jobs.length).toBeGreaterThan(0);
        const text = JSON.stringify(jobs.map((j) => j.data));
        SECRETS.forEach((secret) => expect(text).not.toContain(secret));
        expect(text).not.toContain(TEST_CREDS.clientId);
        expect(text).toContain("pathao.clientSecret");
      });
    });
  });
});
