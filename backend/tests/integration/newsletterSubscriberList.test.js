const request = require("supertest");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { STAFF_ENV, loadApp, createTenantWithStaff, ensurePermission } = require("../helpers/tenantApp");
const { setSettingsEnv } = require("../helpers/settings");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const service = require("../../src/settings/settings.service");
const User = require("../../src/models/user.model");
const { runForTenant } = require("../../src/tenancy/context");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");
const NewsletterSubscriber = require("../../src/models/newsletterSubscriber.model");

/**
 * Staff see their store's footer newsletter sign-ups under Website Settings.
 * The list never shows another store's addresses, and needs the
 * Website Settings ("site-information") permission.
 */
describe("newsletter subscriber list", () => {
  let app;
  let velor;
  let pizza;
  const envBackup = { ...process.env };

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

  const authOf = async (store, slug) => {
    const user = await runForTenant(store.tenant._id, () => User.findById(store.user._id).populate("roles"));
    return { Authorization: `Bearer ${user.generateJwtAccessToken()}`, "x-tenant": slug };
  };
  const seed = (store, emails) =>
    runForTenant(store.tenant._id, async () => {
      for (const [i, email] of emails.entries()) {
        await NewsletterSubscriber.create({ email, createdAt: new Date(Date.UTC(2026, 0, 1 + i)) });
      }
    });
  const list = (headers, query = "") => request(app.server).get(`/api/v1/newsletter-subscribers${query}`).set(headers);

  it("lists only the store's own subscribers, newest first", async () => {
    await seed(velor, ["old@example.com", "new@example.com"]);
    await seed(pizza, ["pizza@example.com"]);

    const res = await list(await authOf(velor, "velor")).expect(200);
    expect(res.body.data).toMatchObject({ total: 2, page: 1, totalPages: 1 });
    expect(res.body.data.items.map((s) => s.email)).toEqual(["new@example.com", "old@example.com"]);
  });

  it("pages 20 at a time", async () => {
    await seed(velor, Array.from({ length: 23 }, (_, i) => `user${i}@example.com`));
    const staff = await authOf(velor, "velor");

    const first = await list(staff).expect(200);
    expect(first.body.data).toMatchObject({ total: 23, totalPages: 2 });
    expect(first.body.data.items).toHaveLength(20);
    const second = await list(staff, "?page=2").expect(200);
    expect(second.body.data.items).toHaveLength(3);
  });

  it("searches part of the email, case-insensitively, with regex characters taken literally", async () => {
    await seed(velor, ["rahim@gmail.com", "karim@yahoo.com", "a.b@test.com", "axb@test.com"]);
    const staff = await authOf(velor, "velor");

    const gmail = await list(staff, "?search=GMAIL").expect(200);
    expect(gmail.body.data.items.map((s) => s.email)).toEqual(["rahim@gmail.com"]);
    const dot = await list(staff, `?search=${encodeURIComponent("a.b")}`).expect(200);
    expect(dot.body.data.items.map((s) => s.email)).toEqual(["a.b@test.com"]);
    const star = await list(staff, `?search=${encodeURIComponent(".*")}`).expect(200);
    expect(star.body.data.total).toBe(0);
  });

  it("deletes a subscriber of the store, never one of another store", async () => {
    await seed(velor, ["rahim@gmail.com"]);
    await seed(pizza, ["pizza@example.com"]);
    const staff = await authOf(velor, "velor");
    const mine = await runForTenant(velor.tenant._id, () => NewsletterSubscriber.findOne().lean());
    const theirs = await runForTenant(pizza.tenant._id, () => NewsletterSubscriber.findOne().lean());

    await request(app.server).delete(`/api/v1/newsletter-subscribers/${theirs._id}`).set(staff).expect(404);
    await request(app.server).delete("/api/v1/newsletter-subscribers/not-an-id").set(staff).expect(400);
    await request(app.server).delete(`/api/v1/newsletter-subscribers/${mine._id}`).set(staff).expect(200);

    expect(await runForTenant(velor.tenant._id, () => NewsletterSubscriber.countDocuments())).toBe(0);
    expect(await runForTenant(pizza.tenant._id, () => NewsletterSubscriber.countDocuments())).toBe(1);
  });

  it("needs a signed-in staff member", async () => {
    await list({ "x-tenant": "velor" }).expect(401);
  });

  it("needs Website Settings view to list and delete to remove", async () => {
    const permission = await ensurePermission("Site Information");
    const viewer = await createTenantWithStaff({
      slug: "viewer",
      roleSlug: "manager",
      email: "viewer@shop.test",
      password: "Viewer-Pass1",
      permissions: [{ permission: permission._id, actions: ["view"] }],
    });
    const blocked = await createTenantWithStaff({ slug: "blocked", roleSlug: "cashier", email: "cashier@shop.test", password: "Cashier-Pass1" });
    await seed(viewer, ["rahim@gmail.com"]);
    const row = await runForTenant(viewer.tenant._id, () => NewsletterSubscriber.findOne().lean());

    await list(await authOf(blocked, "blocked")).expect(403);
    const viewerAuth = await authOf(viewer, "viewer");
    await list(viewerAuth).expect(200);
    await request(app.server).delete(`/api/v1/newsletter-subscribers/${row._id}`).set(viewerAuth).expect(403);
  });
});
