// The Steadfast client builds its own instance with axios.create, so only get/post are faked
jest.mock("axios", () => Object.assign(jest.requireActual("axios"), { get: jest.fn(), post: jest.fn() }));
jest.mock("nodemailer", () => ({ createTransport: jest.fn() }));
jest.mock("sslcommerz-lts", () => jest.fn());
jest.mock("cloudinary", () => ({ v2: { api: { ping: jest.fn() }, uploader: {}, url: jest.fn(), config: jest.fn() } }));

const axios = require("axios");
const nock = require("nock");
const nodemailer = require("nodemailer");
const SSLCommerzPayment = require("sslcommerz-lts");
const cloudinary = require("cloudinary").v2;
const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setPlatformEnv, createPlatformUser, buildPlatformApp } = require("../helpers/platform");
const { setSettingsEnv } = require("../helpers/settings");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const Tenant = require("../../src/models/platform/tenant.model");
const service = require("../../src/settings/settings.service");
const { runSettingsTest } = require("../../src/settings/testers");
const { TEST_BASE_URL } = require("../fixtures/steadfast");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { flushRedis, closeRedis, closeAppRedis } = require("../helpers/redis");
const { useLogScan } = require("../helpers/pathaoLogScan");
const PathaoAuth = require("../../src/service/couriers/PathaoAuth");

useLogScan();

describe("POST /platform/tenants/:id/settings/:section/test", () => {
  let app;
  let tenant;
  let auth;

  beforeAll(async () => {
    setPlatformEnv();
    setSettingsEnv();
    await connectTestDb();
    service.setSettingsPublisher(async () => {});
    app = buildPlatformApp();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(PathaoAuth.prototype, "issueToken");
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    service.clearSettingsCache();
    tenant = await Tenant.create({ name: "Pizza", slug: "pizzashop", status: "active" });
    auth = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "superadmin" }))}` };
  });
  afterEach(clearTestDb);
  afterAll(async () => {
    jest.restoreAllMocks();
    await disconnectTestDb();
  });

  const test = (path) => request(app).post(`/api/v1/platform/tenants/${tenant._id}/settings/${path}/test`).set(auth);

  it("reports missing fields without calling the provider", async () => {
    const res = await test("sms").expect(200);
    expect(res.body.data).toEqual({ ok: false, error: "Missing apiKey, senderId" });
    expect(axios.get).not.toHaveBeenCalled();
  });

  it("sms: checks the balance with the tenant key", async () => {
    await service.updateSection(tenant._id, "sms", { enabled: true, apiUrl: "http://sms.test/send", balanceUrl: "http://sms.test/balance", apiKey: "k-123", senderId: "880" }, { allowReadOnly: true });
    axios.get.mockResolvedValue({ data: { balance: 10 } });

    const res = await test("sms").expect(200);
    expect(res.body.data).toEqual({ ok: true, detail: { balance: 10 } });
    expect(axios.get).toHaveBeenCalledWith("http://sms.test/balance", { params: { api_key: "k-123" } });
  });

  it("email: verifies the SMTP connection", async () => {
    await service.updateSection(tenant._id, "email", { mode: "smtp", smtpHost: "smtp.test", smtpUser: "u@test.dev", smtpPassword: "pw" });
    const verify = jest.fn().mockResolvedValue(true);
    nodemailer.createTransport.mockReturnValue({ verify });

    const res = await test("email").expect(200);
    expect(res.body.data.ok).toBe(true);
    expect(nodemailer.createTransport).toHaveBeenCalledWith({ host: "smtp.test", port: 587, secure: false, auth: { user: "u@test.dev", pass: "pw" } });
  });

  it("sslcommerz: opens a sandbox-or-live session with the tenant store", async () => {
    await service.updateSection(tenant._id, "sslcommerz", { enabled: true, storeId: "store1", storePassword: "pass1" });
    SSLCommerzPayment.mockImplementation(() => ({ init: jest.fn().mockResolvedValue({ status: "SUCCESS", GatewayPageURL: "https://gw" }) }));

    const res = await test("payment/sslcommerz").expect(200);
    expect(res.body.data.ok).toBe(true);
    expect(SSLCommerzPayment).toHaveBeenCalledWith("store1", "pass1", false);
  });

  describe("pathao (through the provider)", () => {
    const SANDBOX = "https://courier-api-sandbox.pathao.com";
    const LIVE = "https://api-hermes.pathao.com";
    const TOKEN_PATH = /issue-token/;
    // undefined leaves the field unset
    const save = (extra = {}) =>
      service.updateSection(
        tenant._id,
        "pathao",
        Object.fromEntries(
          Object.entries({ enabled: true, environment: "sandbox", ...TEST_CREDS, storeId: "130820", ...extra }).filter(([, v]) => v !== undefined),
        ),
      );
    const tokenOk = (host) => nock(host).post(TOKEN_PATH).reply(loadFixture("token").httpStatus, loadFixture("token").body);
    const storesOk = (host) => nock(host).get(/\/stores/).query(true).reply(200, loadFixture("stores").body);

    beforeAll(() => {
      nock.disableNetConnect();
      nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    });
    beforeEach(async () => {
      nock.cleanAll();
      await flushRedis();
    });
    afterAll(async () => {
      nock.cleanAll();
      await closeRedis();
      await closeAppRedis();
    });

    it("ok: token and the saved store, no store list or token in the answer", async () => {
      await save();
      const token = tokenOk(SANDBOX);
      const stores = storesOk(SANDBOX);

      const res = await test("couriers/pathao").expect(200);
      expect(res.body.data).toEqual({ ok: true, detail: { tokenIssued: true, storeFound: true, storeActive: true, storeCount: 1 } });
      expect(token.isDone() && stores.isDone()).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain(loadFixture("token").body.access_token);
      expect(PathaoAuth.prototype.issueToken).not.toHaveBeenCalled();
    });

    it("a live store with no baseUrl is tested against the live host, not the sandbox", async () => {
      await save({ environment: "live" });
      const sandbox = nock(SANDBOX).post(TOKEN_PATH).reply(200, loadFixture("token").body);
      const token = tokenOk(LIVE);
      const stores = storesOk(LIVE);

      const res = await test("couriers/pathao").expect(200);
      expect(res.body.data.ok).toBe(true);
      expect(token.isDone() && stores.isDone()).toBe(true);
      expect(sandbox.isDone()).toBe(false);
    });

    it("rejected credentials: AUTH_FAILED, the message holds no secret", async () => {
      await save();
      nock(SANDBOX).post(TOKEN_PATH).times(2).reply(401, { message: `bad ${TEST_CREDS.password} ${TEST_CREDS.clientSecret}` });

      const res = await test("couriers/pathao").expect(200);
      expect(res.body.data.ok).toBe(false);
      expect(res.body.data.reason).toBe("AUTH_FAILED");
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(TEST_CREDS.password);
      expect(text).not.toContain(TEST_CREDS.clientSecret);
    });

    it("a store that is not on the account: STORE_MISSING", async () => {
      await save({ storeId: "999" });
      tokenOk(SANDBOX);
      storesOk(SANDBOX);

      const res = await test("couriers/pathao").expect(200);
      expect(res.body.data).toMatchObject({ ok: false, reason: "STORE_MISSING" });
    });

    it("no store picked yet: NO_STORE, not 'Missing storeId'", async () => {
      await save({ enabled: undefined, storeId: undefined });
      tokenOk(SANDBOX);
      storesOk(SANDBOX);

      const res = await test("couriers/pathao").expect(200);
      expect(res.body.data).toMatchObject({ ok: false, reason: "NO_STORE" });
      expect(res.body.data.error).not.toMatch(/Missing/);
    });

    // Called directly: the platform route has no account-event listener
    const run = async (onAccountEvent) =>
      runSettingsTest("pathao", (await service.getSettings(tenant._id)).pathao, { tenantId: tenant._id, onAccountEvent });
    const storesReply = (status, body) => nock(SANDBOX).get(/\/stores/).query(true).times(5).reply(status, body);

    it("403 on the stores call: RESTRICTED, and the restricted account event", async () => {
      await save();
      tokenOk(SANDBOX);
      storesReply(403, { message: "forbidden" });
      const onAccountEvent = jest.fn();

      const result = await run(onAccountEvent);
      expect(result).toMatchObject({ ok: false, reason: "RESTRICTED" });
      expect(onAccountEvent).toHaveBeenCalledWith({ type: "restricted" });
    });

    it("both grants 401: the auth_failed account event", async () => {
      await save();
      nock(SANDBOX).post(TOKEN_PATH).times(2).reply(401, { message: "bad" });
      const onAccountEvent = jest.fn();

      const result = await run(onAccountEvent);
      expect(result).toMatchObject({ ok: false, reason: "AUTH_FAILED" });
      expect(onAccountEvent).toHaveBeenCalledWith({ type: "auth_failed" });
    });

    it("429 from Pathao: RATE_LIMITED", async () => {
      await save();
      tokenOk(SANDBOX);
      storesReply(429, { message: "slow down" });

      const result = await run(jest.fn());
      expect(result).toMatchObject({ ok: false, reason: "RATE_LIMITED" });
    });

    it("a store that exists but is not active: STORE_INACTIVE", async () => {
      await save();
      tokenOk(SANDBOX);
      const body = loadFixture("stores").body;
      body.data.data[0].is_active = 0;
      nock(SANDBOX).get(/\/stores/).query(true).reply(200, body);

      const result = await run(jest.fn());
      expect(result).toMatchObject({ ok: false, reason: "STORE_INACTIVE" });
    });

    it("a missing password stops before any HTTP", async () => {
      await save({ enabled: undefined, password: undefined });
      const res = await test("couriers/pathao").expect(200);
      expect(res.body.data).toEqual({ ok: false, error: "Missing password" });
    });
  });

  it("steadfast: reads the balance with the tenant keys", async () => {
    await service.updateSection(tenant._id, "steadfast", { enabled: true, baseUrl: TEST_BASE_URL, apiKey: "ak", secretKey: "sk" });
    const call = nock(new URL(TEST_BASE_URL).origin, { reqheaders: { "Api-Key": "ak", "Secret-Key": "sk" } })
      .get("/api/v1/get_balance")
      .reply(200, { status: 200, current_balance: 5 });

    const res = await test("couriers/steadfast").expect(200);
    expect(res.body.data).toEqual({ ok: true, detail: { current_balance: 5 } });
    expect(call.isDone()).toBe(true);
  });

  it("cloudinary: pings with the tenant credentials", async () => {
    await service.updateSection(tenant._id, "cloudinary", { enabled: true, cloudName: "cdn", apiKey: "1", apiSecret: "s" });
    cloudinary.api.ping.mockResolvedValue({ status: "ok" });

    const res = await test("cloudinary").expect(200);
    expect(res.body.data.ok).toBe(true);
    expect(cloudinary.api.ping).toHaveBeenCalledWith({ cloud_name: "cdn", api_key: "1", api_secret: "s" });
  });

  it("cloudinary: reports the provider's reason when the credentials are rejected", async () => {
    await service.updateSection(tenant._id, "cloudinary", { enabled: true, cloudName: "cdn", apiKey: "1", apiSecret: "wrong-secret" });
    cloudinary.api.ping.mockRejectedValue({ error: { message: "api_secret mismatch", http_code: 401 } });

    const res = await test("cloudinary").expect(200);
    expect(res.body.data).toEqual({ ok: false, error: "api_secret mismatch" });
  });

  it("has no test for general settings", async () => {
    await test("general").expect(404);
  });
});
