const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { STAFF_ENV, loadApp, createTenantWithStaff } = require("../helpers/tenantApp");
const { setSettingsEnv } = require("../helpers/settings");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const service = require("../../src/settings/settings.service");
const TenantDomain = require("../../src/models/platform/tenantDomain.model");
const User = require("../../src/models/user.model");
const { runForTenant } = require("../../src/tenancy/context");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");

/**
 * The announcement bar is written by the seller in Website Settings and read
 * by the storefront from the store's general settings. Each store has its own.
 */
describe("announcement bar", () => {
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

    velor = await createTenantWithStaff({ slug: "velor", email: "staff@velor.test", password: "Velor-Pass1" });
    pizza = await createTenantWithStaff({ slug: "pizzashop", email: "staff@pizza.test", password: "Pizza-Pass1" });
    await TenantDomain.create({ tenantId: velor.tenant._id, host: "velor.com", status: "active" });
    await TenantDomain.create({ tenantId: pizza.tenant._id, host: "pizzashop.com", status: "active" });
  });

  afterEach(async () => {
    await clearTestDb();
    invalidateTenantCache();
  });

  afterAll(async () => {
    process.env = { ...envBackup };
    jest.restoreAllMocks();
    await app.close();
    await disconnectTestDb();
  });

  const staffOf = async (store, slug) => {
    const user = await runForTenant(store.tenant._id, () => User.findById(store.user._id).populate("roles"));
    return { Authorization: `Bearer ${user.generateJwtAccessToken()}`, "x-tenant": slug };
  };
  const save = async (store, slug, body) =>
    request(app.server).put("/api/v1/siteinformation/announcement").set(await staffOf(store, slug)).send(body);
  const shown = async (headers) => (await request(app.server).get("/api/v1/shop/store").set(headers).expect(200)).body.data;

  it("is off and empty until the store writes one", async () => {
    const read = await request(app.server).get("/api/v1/siteinformation/announcement").set(await staffOf(velor, "velor")).expect(200);
    expect(read.body.data).toEqual({ enabled: false, text: "" });
    expect(await shown(VELOR)).toMatchObject({ announcementEnabled: "off", announcementText: "" });
  });

  it("shows on the storefront what the dashboard saved", async () => {
    const res = await save(velor, "velor", { enabled: true, text: "  Free delivery   over 2000 taka " });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ enabled: true, text: "Free delivery over 2000 taka" });
    expect(await shown(VELOR)).toMatchObject({ announcementEnabled: "on", announcementText: "Free delivery over 2000 taka" });

    await save(velor, "velor", { enabled: false, text: "Free delivery over 2000 taka" });
    expect(await shown(VELOR)).toMatchObject({ announcementEnabled: "off" });
  });

  it("keeps each store's bar to itself", async () => {
    await save(velor, "velor", { enabled: true, text: "Velor sale" });
    expect(await shown(PIZZA)).toMatchObject({ announcementEnabled: "off", announcementText: "" });
  });

  it("refuses turning it on with no text, text over 120 characters, or a bad body", async () => {
    expect((await save(velor, "velor", { enabled: true, text: "   " })).status).toBe(400);
    expect((await save(velor, "velor", { enabled: true, text: "x".repeat(121) })).status).toBe(400);
    expect((await save(velor, "velor", { enabled: "yes", text: "Hi" })).status).toBe(400);
  });

  it("needs a signed-in user", async () => {
    await request(app.server).put("/api/v1/siteinformation/announcement").set({ "x-tenant": "velor" }).send({ enabled: false, text: "" }).expect(401);
  });
});
