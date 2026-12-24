const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setPlatformEnv, createPlatformUser, buildPlatformApp } = require("../helpers/platform");
const { setSettingsEnv } = require("../helpers/settings");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const Tenant = require("../../src/models/platform/tenant.model");
const PlatformAuditLog = require("../../src/models/platform/platformAuditLog.model");
const service = require("../../src/settings/settings.service");
const { closeAppRedis } = require("../helpers/redis");

describe("platform tenant settings API", () => {
  let app;
  let tenant;
  let adminAuth;
  let supportAuth;

  beforeAll(async () => {
    setPlatformEnv();
    setSettingsEnv();
    await connectTestDb();
    app = buildPlatformApp();
    service.setSettingsPublisher(async () => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  beforeEach(async () => {
    service.clearSettingsCache();
    tenant = await Tenant.create({ name: "Pizza Shop", slug: "pizzashop", status: "active" });
    adminAuth = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "superadmin" }))}` };
    supportAuth = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "support" }))}` };
  });
  afterEach(clearTestDb);
  afterAll(async () => {
    jest.restoreAllMocks();
    // The platform routes load the queues, which open the app's Redis clients
    await closeAppRedis();
    await disconnectTestDb();
  });

  const url = (suffix = "") => `/api/v1/platform/tenants/${tenant._id}/settings${suffix}`;

  it.each([
    ["general", { invoicePrefix: "PZS", orderHotline: "01711000000" }],
    ["sms", { enabled: true, apiUrl: "http://bulksmsbd.net/api/smsapi", apiKey: "sms-key-123456", senderId: "8809617" }],
    ["email", { mode: "smtp", smtpHost: "smtp.gmail.com", smtpUser: "shop@example.com", smtpPassword: "smtp-pass-123" }],
    ["payment/sslcommerz", { enabled: true, storeId: "pizza66f0test", storePassword: "pizza66f0test@ssl" }],
    ["couriers/pathao", { enabled: true, baseUrl: "https://api-hermes.pathao.com", clientId: "cid", clientSecret: "csecret-123", username: "u@example.com", password: "pathao-pass", storeId: "123" }],
    ["couriers/steadfast", { enabled: true, baseUrl: "https://portal.packzy.com/api/v1", apiKey: "sf-key", secretKey: "sf-secret-1" }],
    ["cloudinary", { enabled: true, cloudName: "pizza-cdn", apiKey: "123456789012345", apiSecret: "cloud-secret-1" }],
  ])("PATCH %s assigns the section and never echoes secrets", async (path, body) => {
    const res = await request(app).patch(url(`/${path}`)).set(adminAuth).send(body).expect(200);

    for (const value of Object.values(body)) {
      if (typeof value === "string" && /pass|secret|key|gsk_/i.test(value)) {
        expect(JSON.stringify(res.body)).not.toContain(value);
      }
    }
    expect(res.body.data.version).toBe(1);
  });

  it("GET returns every section masked", async () => {
    await request(app).patch(url("/sms")).set(adminAuth)
      .send({ enabled: true, apiUrl: "http://bulksmsbd.net/api/smsapi", apiKey: "sms-key-123456", senderId: "8809617" });

    const res = await request(app).get(url()).set(supportAuth).expect(200);

    expect(res.body.data.settings.sms.apiKey).toMatchObject({ isSet: true, last4: "3456" });
    expect(res.body.data.features.sms).toBe(true);
    expect(res.body.data.version).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain("sms-key-123456");
  });

  it("keeps the SMS provider and its URLs fixed", async () => {
    // Sending the value it already has is fine: the form may send the whole section
    await request(app).patch(url("/sms")).set(adminAuth)
      .send({ provider: "bulksmsbd", apiUrl: "http://bulksmsbd.net/api/smsapi", balanceUrl: "http://bulksmsbd.net/api/getBalanceApi" })
      .expect(200);

    for (const patch of [{ apiUrl: "http://evil.test/send" }, { balanceUrl: "http://evil.test/balance" }]) {
      const res = await request(app).patch(url("/sms")).set(adminAuth).send(patch).expect(400);
      expect(res.body.message).toMatch(/cannot be changed/);
    }

    const schema = await request(app).get("/api/v1/platform/settings/schema").set(supportAuth).expect(200);
    const sms = schema.body.data.find((section) => section.key === "sms");
    const readOnly = sms.fields.filter((field) => field.readOnly).map((field) => field.name);
    expect(readOnly).toEqual(["provider", "apiUrl", "balanceUrl"]);
  });

  it("audits changed field names only", async () => {
    await request(app).patch(url("/sms")).set(adminAuth)
      .send({ enabled: true, apiUrl: "http://bulksmsbd.net/api/smsapi", apiKey: "sms-key-123456", senderId: "8809617" });

    const audit = await PlatformAuditLog.findOne({ action: "TENANT_SETTINGS_UPDATED" }).lean();
    expect(audit.tenantId.toString()).toBe(tenant._id.toString());
    expect(audit.changes.sort()).toEqual(["sms.apiKey", "sms.enabled", "sms.senderId"]);
    expect(JSON.stringify(audit)).not.toContain("sms-key-123456");
  });

  it("validates input, rejects support users and unknown tenants", async () => {
    await request(app).patch(url("/sms")).set(adminAuth).send({ enabled: true }).expect(400);
    await request(app).patch(url("/general")).set(supportAuth).send({ invoicePrefix: "PZS" }).expect(403);
    await request(app).patch(`/api/v1/platform/tenants/${"a".repeat(24)}/settings/general`).set(adminAuth).send({ invoicePrefix: "PZS" }).expect(404);
    await request(app).patch(url("/unknown")).set(adminAuth).send({}).expect(404);
  });

  it("GET /webhooks returns the tenant's callback URLs", async () => {
    const res = await request(app).get(url("/webhooks")).set(supportAuth).expect(200);
    expect(res.body.data.pathao).toBe(`https://api.example.test/api/v1/hooks/pathao/${tenant.webhookKey}`);
  });

  it("R7: a platform key change updates keyHash, a key another store uses is 409, clearing the key clears it", async () => {
    const TenantSettings = require("../../src/models/platform/tenantSettings.model");
    const { keyFingerprint } = require("../../src/service/couriers/courierPauseStore");
    const other = await Tenant.create({ name: "Other", slug: "othershop", status: "active" });
    const hashOf = async (t) => (await TenantSettings.findOne({ tenantId: t._id }).lean())?.data?.steadfast?.keyHash;
    const patch = (t, body) => request(app).patch(`/api/v1/platform/tenants/${t._id}/settings/couriers/steadfast`).set(adminAuth).send(body);

    await patch(tenant, { apiKey: "plat-key-0000001", secretKey: "plat-secret-01" }).expect(200);
    expect(await hashOf(tenant)).toBe(keyFingerprint("plat-key-0000001"));
    await patch(tenant, { apiKey: "plat-key-0000002" }).expect(200);
    expect(await hashOf(tenant)).toBe(keyFingerprint("plat-key-0000002"));

    const clash = await patch(other, { apiKey: "plat-key-0000002", secretKey: "plat-secret-02" });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("COURIER_KEY_IN_USE");
    expect(JSON.stringify(clash.body)).not.toContain("pizzashop");
    expect(await hashOf(other)).toBeUndefined();

    await patch(tenant, { apiKey: null, enabled: false }).expect(200);
    expect(await hashOf(tenant)).toBeUndefined();
    await patch(other, { apiKey: "plat-key-0000002", secretKey: "plat-secret-02" }).expect(200);
  });
});
