// Courier Settings serves Pathao (PS1-PS3): the seller's form, save with token reset, the
// connection test with token expiry, the 409 for a live account in use, and provider-scoped logs.
// Every Pathao host is mocked (nock); nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const settings = require("../../src/settings/settings.service");
const { eventually } = require("../helpers/wait");
const { runForTenant } = require("../../src/tenancy/context");
const { auditQueue } = require("../../src/queues/audit.queue");
const { cache } = require("../../src/config/redis.config");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { credHash, pauseScope } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const { TEST_CREDS, TEST_WEBHOOK, loadFixture } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.settings.example";
const FIELDS = [
  "enabled", "environment", "clientId", "clientSecret", "username", "password", "storeId", "webhookSecret",
  "webhookIntegrationSecret", "defaultWeightKg", "defaultItemType", "defaultDeliverySpeed", "goLiveReturnEvents", "goLiveTestPressed",
];
const SAVE = { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS };
const SECRETS = [TEST_CREDS.clientSecret, TEST_CREDS.password, TEST_WEBHOOK.secret, TEST_WEBHOOK.integration];

describe("Courier Settings serves Pathao (/courier/settings/pathao)", () => {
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
    tenant = await tenantFactory.create({ slug: "pathaosettings" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = (user = owner, slug = "pathaosettings") => api(ctx.server, { token: tokenFor(user), tenant: slug });
  const view = async () => (await as().get("/courier/settings/pathao").expect(200)).body.data;
  const save = (body) => as().patch("/courier/settings/pathao").send(body);
  const tokenBody = () => ({ ...loadFixture("token").body });
  const mockConnection = () => {
    nock(HOST).post(/issue-token/).optionally().reply(200, tokenBody());
    nock(HOST).get(/\/stores/).optionally().reply(200, loadFixture("stores").body);
  };
  const ctxFor = (over = {}) => ({
    tenantId: tenant._id,
    environment: "sandbox",
    credentials: { ...TEST_CREDS, ...over },
  });
  const tokenKeyFor = (c) => `t:${tenant._id}:courier:pathao:token:${credHash(c)}`;
  const seedToken = (c) => cache.set(tokenKeyFor(c), JSON.stringify({ accessToken: "seeded", expiresAt: Date.now() + 3600000 }), "PX", 3600000);
  const seedPause = (c) => createPauseStore().setKeyPause("pathao", pauseScope(c), { reason: "auth", until: Date.now() + 3600000 });
  const pauseOf = (c) => createPauseStore().getKeyPause("pathao", pauseScope(c));

  it("GET lists the seller's Pathao fields in order, nothing is set and the webhook URL is the store's", async () => {
    const data = await view();
    expect(data.schema.fields.map((f) => f.name)).toEqual(FIELDS);
    expect(data.values.password).toEqual({ isSet: false, updatedAt: null });
    expect(data.connected).toBe(false);
    const { webhookKey } = await require("../../src/models/platform/tenant.model").findById(tenant._id).select("webhookKey").lean();
    expect(data.webhookUrl.endsWith(`/hooks/pathao/${webhookKey}`)).toBe(true);
    expect(data.health.tokenExpiresAt).toBeNull();
  });

  it("PATCH saves the account, returns the client id in full and never a secret", async () => {
    const res = await save({ ...SAVE, webhookSecret: TEST_WEBHOOK.secret, webhookIntegrationSecret: TEST_WEBHOOK.integration }).expect(200);
    expect(res.body.data.connected).toBe(true);
    expect(res.body.data.values.clientId).toBe(TEST_CREDS.clientId);
    expect(res.body.data.values.password).toMatchObject({ isSet: true });
    expect(res.body.data.values.password.last4).toBeUndefined();
    const text = JSON.stringify(res.body) + JSON.stringify((await as().get("/courier/settings/pathao").expect(200)).body);
    SECRETS.forEach((secret) => expect(text).not.toContain(secret));
  });

  it("PATCH bulkMode (platform only) is 403", async () => {
    await save({ bulkMode: "endpoint" }).expect(403);
  });

  it("changing clientSecret deletes the old token key and the scoped pause", async () => {
    await save(SAVE).expect(200);
    await seedToken(ctxFor());
    await seedPause(ctxFor());
    expect(await cache.exists(tokenKeyFor(ctxFor()))).toBe(1);
    expect(await pauseOf(ctxFor())).toBeTruthy();

    await save({ clientSecret: "csecret-changed-1111" }).expect(200);
    expect(await cache.exists(tokenKeyFor(ctxFor()))).toBe(0);
    expect(await pauseOf(ctxFor())).toBeFalsy();
  });

  it("changing defaultWeightKg keeps the token and the pause", async () => {
    await save(SAVE).expect(200);
    await seedToken(ctxFor());
    await seedPause(ctxFor());
    await save({ defaultWeightKg: 2 }).expect(200);
    expect(await cache.exists(tokenKeyFor(ctxFor()))).toBe(1);
    expect(await pauseOf(ctxFor())).toBeTruthy();
  });

  it("changing the environment deletes the old environment's token key", async () => {
    await save(SAVE).expect(200);
    await seedToken(ctxFor());
    await save({ environment: "live" }).expect(200);
    expect(await cache.exists(tokenKeyFor(ctxFor()))).toBe(0);
  });

  it("a second store with the same live account is refused with 409 COURIER_ACCOUNT_IN_USE", async () => {
    await save({ ...SAVE, environment: "live" }).expect(200);
    const other = await tenantFactory.create({ slug: "pathaoother" });
    const otherOwner = await createUserIn(other, { owner: true });
    const res = await as(otherOwner, "pathaoother").patch("/courier/settings/pathao").send({ ...SAVE, environment: "live" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("COURIER_ACCOUNT_IN_USE");
    SECRETS.forEach((secret) => expect(JSON.stringify(res.body)).not.toContain(secret));
  });

  it("a good test shows authStatus ok and when the token expires", async () => {
    await save(SAVE).expect(200);
    mockConnection();
    const res = await as().post("/courier/settings/pathao/test").expect(200);
    expect(res.body.data.ok).toBe(true);
    SECRETS.forEach((secret) => expect(JSON.stringify(res.body)).not.toContain(secret));
    const { health } = await view();
    expect(health.authStatus).toBe("ok");
    expect(Number.isNaN(Date.parse(health.tokenExpiresAt))).toBe(false);
  });

  it("a 401 on the test shows authStatus failed", async () => {
    await save(SAVE).expect(200);
    nock(HOST).post(/issue-token/).reply(401, { message: "Unauthorized", type: "error", code: 401 });
    const res = await as().post("/courier/settings/pathao/test").expect(200);
    expect(res.body.data.ok).toBe(false);
    // The account event is reported without blocking the answer (reportAccount): wait for its write
    await eventually(async () => expect((await view()).health.authStatus).toBe("failed"));
  });

  it("webhook-token is refused for Pathao (no such field) with 422 ACTION_NOT_SUPPORTED", async () => {
    await settings.updateSection(tenant._id, "steadfast", { enabled: true, apiKey: "seller-api-key-0001", secretKey: "seller-secret-0002", courierV2: true, webhookToken: "test-webhook-token" });
    const res = await as().post("/courier/settings/pathao/webhook-token");
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("ACTION_NOT_SUPPORTED");
  });

  it("logs return only the Pathao rows", async () => {
    await settings.updateSection(tenant._id, "steadfast", { courierV2: true });
    await runForTenant(tenant._id, async () => {
      await CourierApiLog.create({ provider: "pathao", operation: "list_stores", ok: true });
      await CourierApiLog.create({ provider: "steadfast", operation: "get_balance", ok: true });
    });
    const res = await as().get("/courier/settings/pathao/logs").expect(200);
    expect(res.body.data.items.map((i) => i.operation)).toEqual(["list_stores"]);
  });

  it("audits the names of the changed fields only", async () => {
    await save(SAVE).expect(200);
    await eventually(async () => {
      const jobs = (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
        .filter((j) => j.data.entity?.type === "courier-settings");
      expect(jobs.length).toBeGreaterThan(0);
      const text = JSON.stringify(jobs.map((j) => j.data));
      SECRETS.forEach((secret) => expect(text).not.toContain(secret));
      expect(text).toContain("pathao.clientSecret");
    });
  });
});
