const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { STAFF_ENV, loadApp, createTenantWithStaff } = require("../helpers/tenantApp");
const { setSettingsEnv } = require("../helpers/settings");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const service = require("../../src/settings/settings.service");
const TenantDomain = require("../../src/models/platform/tenantDomain.model");
const { runForTenant } = require("../../src/tenancy/context");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");
const NewsletterSubscriber = require("../../src/models/newsletterSubscriber.model");

/**
 * The storefront footer's Subscribe box. The store comes from the domain, an
 * address is kept once per store, and one store's list never shows another's.
 */
describe("newsletter subscribe", () => {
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
    await runForTenant(velor.tenant._id, () => NewsletterSubscriber.init());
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

  const subscribe = (headers, body) => request(app.server).post("/api/v1/shop/subscribe").set(headers).send(body);
  const emailsOf = (store) => runForTenant(store.tenant._id, () => NewsletterSubscriber.find().lean()).then((rows) => rows.map((r) => r.email));

  it("saves the address for the store whose domain it was sent on", async () => {
    const res = await subscribe(VELOR, { email: " Rahim@Gmail.com ", tenantId: String(pizza.tenant._id) }).expect(201);
    expect(res.body.message).toBe("Subscribed");
    expect(res.body.data).toEqual({ alreadySubscribed: false });

    expect(await emailsOf(velor)).toEqual(["rahim@gmail.com"]);
    expect(await emailsOf(pizza)).toEqual([]);
  });

  it("answers Already subscribed for the same address, in any case, without a second row", async () => {
    await subscribe(VELOR, { email: "rahim@gmail.com" }).expect(201);
    const again = await subscribe(VELOR, { email: "RAHIM@gmail.com" }).expect(200);
    expect(again.body.message).toBe("Already subscribed");
    expect(again.body.data).toEqual({ alreadySubscribed: true });
    expect(await emailsOf(velor)).toHaveLength(1);
  });

  it("keeps each store's list separate", async () => {
    await subscribe(VELOR, { email: "rahim@gmail.com" }).expect(201);
    await subscribe(PIZZA, { email: "rahim@gmail.com" }).expect(201);
    expect(await emailsOf(velor)).toEqual(["rahim@gmail.com"]);
    expect(await emailsOf(pizza)).toEqual(["rahim@gmail.com"]);
  });

  it("refuses a missing, malformed or over-long email", async () => {
    await subscribe(VELOR, {}).expect(400);
    await subscribe(VELOR, { email: "not-an-email" }).expect(400);
    await subscribe(VELOR, { email: ["a@b.co"] }).expect(400);
    await subscribe(VELOR, { email: `${"x".repeat(250)}@b.co` }).expect(400);
    expect(await emailsOf(velor)).toEqual([]);
  });

  it("caps attempts per address", async () => {
    for (let i = 0; i < 5; i += 1) await subscribe(VELOR, { email: "rahim@gmail.com" });
    await subscribe(VELOR, { email: "rahim@gmail.com" }).expect(429);
    await subscribe(VELOR, { email: "karim@gmail.com" }).expect(201);
  });

  it("needs a known store domain", async () => {
    await subscribe({ "x-tenant-host": "unknown.example" }, { email: "rahim@gmail.com" }).expect(404);
  });
});
