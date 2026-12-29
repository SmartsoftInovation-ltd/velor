const mongoose = require("mongoose");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");
const { setSettingsEnv } = require("../helpers/settings");
const { runMigrations, runCutover, MIGRATIONS, OPT_IN_MIGRATIONS } = require("../../src/migrations/runner");
const { auditTenancy } = require("../../src/migrations/audit");
const { runForTenant } = require("../../src/tenancy/context");
const Tenant = require("../../src/models/platform/tenant.model");
const service = require("../../src/settings/settings.service");
const Product = require("../../src/models/product.model");
const User = require("../../src/models/user.model");
const Counter = require("../../src/models/counter.model");
const Merchant = require("../../src/models/marchant.model");
const Role = require("../../src/models/role.model");
const Category = require("../../src/models/category.model");

const LEGACY_ENV = {
  INVOICE_PREFIX: "VLR",
  ORDER_HOT_LINE_NUMBER: "01700000000",
  FACEBOOK_URL: "https://facebook.com/velor",
  FRONTEND_URL: "https://velor.test",
  BULK_SMS_URL: "http://bulksmsbd.net/api/smsapi",
  BULK_SMS_API_KEY: "velor-sms-key",
  BULK_SMS_SENDER_ID: "8809617",
  SSLC_STORE_ID: "velorstore",
  SSLC_STORE_PASSWORD: "velorpass",
  HOST_MAIL: "velor@mail.test",
  HOST_APP_PASSWORD: "mail-pass",
  MAIL_FROM_NAME: "Velor",
  WEBHOOK_SECRET: "velor-pathao-webhook",
  STEADFAST_API_KEY: "velor-steadfast-webhook",
  CLOUD_NAME: "velor-cloud",
  CLOUDINARY_API_KEY: "123456",
  CLOUDINARY_API_SECRET: "velor-cloud-secret",
};

describe("Velor migration", () => {
  const envBackup = { ...process.env };
  let velor;
  const raw = (Model) => Model.collection;

  beforeAll(async () => {
    Object.assign(process.env, LEGACY_ENV);
    setSettingsEnv();
    await connectTestDb();
    service.setSettingsPublisher(async () => {});
    jest.spyOn(console, "log").mockImplementation(() => {});

    velor = await Tenant.create({ name: "Velor", slug: "velor", status: "active" });

    // Legacy single-tenant data: no tenantId, global unique indexes
    await raw(Product).createIndex({ slug: 1 }, { unique: true });
    await raw(Counter).createIndex({ key: 1 }, { unique: true });
    await raw(User).createIndex({ email: 1 }, { unique: true });
    await raw(Product).insertMany([
      { name: "Shirt", slug: "shirt", thumbnail: { url: "u", publicId: "p1" }, image: [{ url: "u2", publicId: "p2" }, { url: "", publicId: "" }] },
      { name: "Pant", slug: "pant", thumbnail: { url: "", publicId: "" } },
    ]);
    await raw(User).insertMany([
      { name: "Owner", email: "owner@velor.test", password: "x" },
      { name: "Staff", email: "staff@velor.test", password: "x" },
    ]);
    await raw(Counter).insertOne({ key: "SALES_INVOICE", seq: 41 });
    await raw(Category).insertMany([
      { name: "Newer", slug: "newer", createdAt: new Date("2026-02-01") },
      { name: "Older", slug: "older", createdAt: new Date("2026-01-01") },
    ]);
    const { insertedIds } = await raw(Role).insertMany([
      { name: "superAdmin", slug: "superadmin", isActive: true, permissions: [] },
      { name: "manager", slug: "manager", isActive: true, permissions: [] },
    ]);
    await raw(User).updateOne({ email: "owner@velor.test" }, { $set: { roles: [insertedIds[0]] } });
    await raw(Merchant).insertMany([
      { merchantID: "pathao-client", merchantSecret: "pathao-secret", baseURL: "https://api-hermes.pathao.com", serviceProvider: "pathao", store_id: 148890 },
      { merchantID: "sf-api-key", merchantSecret: "sf-secret-key", baseURL: "https://portal.packzy.com/api/v1", serviceProvider: "steadfast" },
    ]);
  });

  afterAll(async () => {
    process.env = { ...envBackup };
    jest.restoreAllMocks();
    await disconnectTestDb();
  });

  it("refuses an unknown tenant", async () => {
    await expect(runMigrations({ tenantSlug: "nope" })).rejects.toThrow(/tenant "nope" not found/i);
  });

  // findOne({ slug: undefined }) matches the first tenant (final review I2)
  it("refuses a missing or empty tenantSlug and an empty only, and runs nothing", async () => {
    const findOne = jest.spyOn(Tenant, "findOne");
    await expect(runMigrations({})).rejects.toThrow(/tenantSlug/);
    await expect(runMigrations({ tenantSlug: undefined })).rejects.toThrow(/tenantSlug/);
    await expect(runMigrations({ tenantSlug: "" })).rejects.toThrow(/tenantSlug/);
    await expect(runMigrations({ tenantSlug: "velor", only: "" })).rejects.toThrow(/only/);
    expect(findOne).not.toHaveBeenCalled();
    findOne.mockRestore();
  });

  describe("first run", () => {
    let report;
    beforeAll(async () => {
      report = await runMigrations({ tenantSlug: "velor" });
    });

    it("applies every migration in order", () => {
      expect(report.map((r) => [r.name, r.status])).toEqual([
        ["001-import-env-settings", "applied"],
        ["002-backfill-tenant-id", "applied"],
        ["003-create-tenant-indexes", "applied"],
        ["004-backfill-cloud-name", "applied"],
        ["005-owner-role", "applied"],
        ["006-drop-global-role-indexes", "applied"],
        ["007-backfill-category-serial", "applied"],
        ["008-backfill-sale-purchase-price", "applied"],
        ["009-backfill-sale-created-by", "applied"],
        ["010-decrypt-settings-secrets", "applied"],
        ["011-mark-system-transaction-categories", "applied"],
        ["012-sales-return-unique-invoice", "applied"],
        ["013-audit-job-id-index", "applied"],
        ["014-phase2-indexes", "applied"],
        ["015-backfill-search-words", "applied"],
        ["016-backfill-invoice-serial", "applied"],
        ["017-split-module-permissions", "applied"],
        ["018-optional-user-email", "applied"],
        ["019-user-account-type", "applied"],
        ["020-dashboard-sale-profit-option", "applied"],
        ["021-courier-indexes", "applied"],
        ["022-backfill-steadfast-shipments", "applied"],
        ["023-courier-permission-grants", "applied"],
        ["025-repair-legacy-shipments", "applied"],
        ["026-pathao-settings-v2", "applied"],
        ["027-pathao-shipment-indexes", "applied"],
        ["028-backfill-pathao-shipments", "applied"],
      ]);
    });

    // T7: 028 is the last migration; 024 (the legacy-field removal) is opt-in and never in the list (Task 12)
    it("lists 028 last and never 024", () => {
      const names = MIGRATIONS.map((m) => m.name);
      expect(names.slice(-3)).toEqual(["026-pathao-settings-v2", "027-pathao-shipment-indexes", "028-backfill-pathao-shipments"]);
      expect(names.some((n) => n.startsWith("024-"))).toBe(false);
    });

    // BUG-P2-004 / P2-011: the product searches match name words through an index
    it("gives existing products the words of their name for the indexed search", async () => {
      const products = await raw(Product).find({}, { sort: { name: 1 } }).toArray();
      expect(products.map((p) => p.searchWords)).toEqual([["pant"], ["shirt"]]);
    });

    it("gives existing categories CAT serials in creation order", async () => {
      const serials = await raw(Category).find({}, { sort: { createdAt: 1 } }).toArray();
      expect(serials.map((c) => c.categorySerialId)).toEqual(["CAT-VLR-01", "CAT-VLR-02"]);
    });

    it("imports env values and merchants into Velor's settings", async () => {
      service.clearSettingsCache();
      const s = await service.getSettings(velor._id);

      expect(s.general).toMatchObject({ invoicePrefix: "VLR", orderHotline: "01700000000", facebookUrl: "https://facebook.com/velor", storefrontUrl: "https://velor.test" });
      expect(s.sms).toMatchObject({ enabled: true, apiKey: "velor-sms-key", senderId: "8809617" });
      expect(s.sslcommerz).toMatchObject({ enabled: true, storeId: "velorstore", storePassword: "velorpass", isLive: false });
      // The legacy .env mailbox is imported as this store's own SMTP sender:
      // there is no "platform" mode, a store always sends its own email.
      expect(s.email).toMatchObject({ mode: "smtp", smtpHost: "smtp.gmail.com", fromName: "Velor" });
      expect(s.cloudinary).toMatchObject({ enabled: true, cloudName: "velor-cloud", apiSecret: "velor-cloud-secret" });
      expect(s.steadfast).toMatchObject({ enabled: true, apiKey: "sf-api-key", secretKey: "sf-secret-key", webhookToken: "velor-steadfast-webhook" });
      // Pathao needs the merchant login, which legacy data does not have: imported but left disabled
      expect(s.pathao).toMatchObject({ enabled: false, environment: "live", clientId: "pathao-client", clientSecret: "pathao-secret", storeId: "148890", webhookSecret: "velor-pathao-webhook" });
    });

    it("stamps Velor's tenantId on every legacy document", async () => {
      for (const Model of [Product, User, Counter, Merchant]) {
        expect(await raw(Model).countDocuments({ tenantId: { $exists: false } })).toBe(0);
        expect(await raw(Model).countDocuments({ tenantId: velor._id })).toBeGreaterThan(0);
      }
    });

    it("keeps counter values so invoice numbers continue", async () => {
      const counter = await runForTenant(velor._id, () => Counter.findOne({ key: "SALES_INVOICE" }).lean());
      expect(counter.seq).toBe(41);
    });

    it("builds per-tenant indexes while leaving the old global ones for cutover", async () => {
      const names = (await raw(Product).indexes()).map((i) => i.key);
      expect(names).toEqual(expect.arrayContaining([{ tenantId: 1, slug: 1 }, { slug: 1 }]));
    });

    it("records the Cloudinary account on existing images", async () => {
      const shirt = await raw(Product).findOne({ slug: "shirt" });
      expect(shirt.thumbnail.cloudName).toBe("velor-cloud");
      expect(shirt.image[0].cloudName).toBe("velor-cloud");
      expect(shirt.image[1].cloudName).toBeUndefined();
      const pant = await raw(Product).findOne({ slug: "pant" });
      expect(pant.thumbnail.cloudName).toBeUndefined();
    });

    it("turns the legacy superadmin role into the store owner role and records the owner", async () => {
      const owner = await runForTenant(velor._id, () => Role.findOne({ slug: "owner" }).lean());
      expect(owner).toMatchObject({ name: "owner" });
      expect(await raw(Role).countDocuments({ slug: "superadmin" })).toBe(0);

      const ownerUser = await raw(User).findOne({ email: "owner@velor.test" });
      expect((await Tenant.findById(velor._id)).ownerUserId.toString()).toBe(ownerUser._id.toString());

      const slugs = (await runForTenant(velor._id, () => Role.find().lean())).map((r) => r.slug).sort();
      // Existing roles are kept; only the owner role is guaranteed
      expect(slugs).toEqual(["manager", "owner"]);
    });

    it("is idempotent: a second run skips everything", async () => {
      const again = await runMigrations({ tenantSlug: "velor" });
      expect(again.every((r) => r.status === "skipped")).toBe(true);
    });
  });

  // Read-only: tells an operator whether a live database is safe for strict mode
  // Task 12: 024 purges secrets irreversibly, so only an explicit, confirmed --only run applies it
  describe("opt-in migration 024", () => {
    const NAME = "024-purge-merchant-secrets";
    const records = () => mongoose.connection.collection("migrations");
    const steadfast = () => raw(Merchant).findOne({ serviceProvider: "steadfast" });

    it("is opt-in only and the default run neither applied nor recorded it", async () => {
      expect(OPT_IN_MIGRATIONS.map((m) => m.name)).toEqual([NAME]);
      expect(MIGRATIONS.map((m) => m.name)).not.toContain(NAME);
      expect(await records().findOne({ name: NAME })).toBeNull();
      expect((await steadfast()).merchantSecret).toBe("sf-secret-key");
    });

    it("refuses without --confirm-irreversible and purges nothing", async () => {
      await expect(runMigrations({ tenantSlug: "velor", only: NAME })).rejects.toThrow(
        "024-purge-merchant-secrets is irreversible: add --confirm-irreversible after a backup",
      );
      expect((await steadfast()).merchantSecret).toBe("sf-secret-key");
      expect(await records().findOne({ name: NAME })).toBeNull();
    });

    it("runs only that migration when confirmed, and records it", async () => {
      const report = await runMigrations({ tenantSlug: "velor", only: NAME, confirmIrreversible: true });
      expect(report.map((r) => [r.name, r.status])).toEqual([[NAME, "applied"]]);
      expect(await records().findOne({ name: NAME })).not.toBeNull();
      expect(await steadfast()).not.toHaveProperty("merchantSecret");
    });

    it("rejects an unknown name", async () => {
      await expect(runMigrations({ tenantSlug: "velor", only: "999-nope" })).rejects.toThrow(/unknown migration/i);
    });

    it("only: a regular migration needs no confirmation", async () => {
      const report = await runMigrations({ tenantSlug: "velor", only: "023-courier-permission-grants" });
      expect(report.map((r) => [r.name, r.status])).toEqual([["023-courier-permission-grants", "skipped"]]);
    });
  });

  describe("audit", () => {
    it("reports documents without a tenant and the global unique indexes still in place", async () => {
      await raw(Product).insertOne({ name: "Stray", slug: "stray" });

      const report = await auditTenancy();

      expect(report.ready).toBe(false);
      expect(report.untenanted).toContainEqual({ collection: "products", documents: 1 });
      expect(report.globalUniqueIndexes).toContainEqual(
        expect.objectContaining({ collection: "products", index: "slug_1" }),
      );

      await raw(Product).deleteOne({ slug: "stray" });
    });

    it("writes nothing: the indexes it reported are still there afterwards", async () => {
      const before = (await raw(Product).indexes()).map((i) => i.name).sort();
      await auditTenancy();
      expect((await raw(Product).indexes()).map((i) => i.name).sort()).toEqual(before);
    });
  });

  describe("cutover", () => {
    it("refuses while documents without tenantId remain", async () => {
      await raw(Product).insertOne({ name: "Stray", slug: "stray" });
      await expect(runCutover()).rejects.toThrow(/products.*without tenantId/i);
      await raw(Product).deleteOne({ slug: "stray" });
    });

    it("drops global unique indexes and keeps per-tenant ones", async () => {
      const result = await runCutover();

      expect(result.dropped).toEqual(expect.arrayContaining(["products.slug_1", "counters.key_1", "users.email_1"]));
      const productKeys = (await raw(Product).indexes()).map((i) => i.key);
      expect(productKeys).toEqual(expect.arrayContaining([{ _id: 1 }, { tenantId: 1, slug: 1 }]));
      expect(productKeys).not.toContainEqual({ slug: 1 });
    });

    it("the audit calls the database ready once cutover has run", async () => {
      const report = await auditTenancy();
      expect(report.missingIndexes).toEqual([]);
      expect(report).toMatchObject({ untenanted: [], globalUniqueIndexes: [], ready: true });
    });
  });
});
