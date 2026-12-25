const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const Merchant = require("../../src/models/marchant.model");
const migration = require("../../src/migrations/024-purge-merchant-secrets");
const { resolveMerchant } = require("../../src/controller/courier.controller");
const settings = require("../../src/settings/settings.service");
const { runForTenant, runAsPlatform } = require("../../src/tenancy/context");

const NOW = new Date("2026-06-01T00:00:00Z");

describe("migration 024-purge-merchant-secrets", () => {
  useIntegrationApp();
  let A;
  let B;
  let sfA;
  let pathaoA;
  let sfB;
  const inT = (t, fn) => runForTenant(t._id, fn);
  const rawDoc = (t, id) => Merchant.collection.findOne({ _id: id, tenantId: t._id });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "purgea" });
    B = await tenantFactory.create({ slug: "purgeb" });
    sfA = await inT(A, () => Merchant.create({
      merchantID: "test-api-key", merchantSecret: "test-secret-key", webhookSecret: "test-webhook-token",
      baseURL: "https://portal.packzy.com/api/v1", serviceProvider: "steadfast",
      access_token: "test-access", refresh_token: "test-refresh", token_expiry: NOW,
    }));
    pathaoA = await inT(A, () => Merchant.create({
      merchantID: "test-pathao-client", merchantSecret: "test-pathao-secret",
      baseURL: "https://api-hermes.pathao.com", serviceProvider: "pathao", store_id: 1,
    }));
    sfB = await inT(B, () => Merchant.create({
      merchantID: "test-api-key-b", merchantSecret: "test-secret-key-b",
      baseURL: "https://portal.packzy.com/api/v1", serviceProvider: "Steadfast",
    }));
  });

  it("1. purges the Steadfast document, keeps its identity, leaves Pathao byte-identical", async () => {
    const pathaoBefore = await rawDoc(A, pathaoA._id);
    const result = await migration.up({ tenant: A, now: NOW });

    expect(result).toMatchObject({ matched: 1, purged: 1 });
    expect(result.down).toMatch(/Not reversible by design/);
    const sf = await rawDoc(A, sfA._id);
    expect(sf.merchantID).toBe(`purged-${sfA._id}`);
    for (const f of ["merchantSecret", "webhookSecret", "access_token", "refresh_token", "token_expiry"]) {
      expect(sf).not.toHaveProperty(f);
    }
    expect(sf).toMatchObject({ isActive: false, purgedAt: NOW, serviceProvider: "steadfast", baseURL: "https://portal.packzy.com/api/v1" });
    expect(await rawDoc(A, pathaoA._id)).toEqual(pathaoBefore);
  });

  it("2. re-run matches nothing; another tenant is untouched", async () => {
    await migration.up({ tenant: A, now: NOW });
    expect(await migration.up({ tenant: A, now: NOW })).toMatchObject({ matched: 0, purged: 0 });
    const b = await rawDoc(B, sfB._id);
    expect(b).toMatchObject({ merchantID: "test-api-key-b", merchantSecret: "test-secret-key-b" });
    expect(b).not.toHaveProperty("purgedAt");
  });

  it("3. no stored merchant document keeps the secret", async () => {
    await migration.up({ tenant: A, now: NOW });
    const left = await Merchant.collection.find({ tenantId: A._id }).toArray();
    expect(JSON.stringify(left)).not.toContain("test-secret-key");
    expect(JSON.stringify(left)).not.toContain("test-api-key");
    expect(JSON.stringify(left)).not.toContain("test-webhook-token");
  });

  it("5. Pathao still resolves after the purge", async () => {
    await migration.up({ tenant: A, now: NOW });
    // getCourierConfig only falls through to the Merchant document when there is no tenant
    // context (inside a tenant with no Pathao settings it throws COURIER_NOT_CONFIGURED)
    const found = await runAsPlatform(() => resolveMerchant("pathao", pathaoA._id));
    expect(String(found._id)).toBe(String(pathaoA._id));
    expect(found.merchantSecret).toBe("test-pathao-secret");
  });

  it("5b. in a tenant with Pathao settings, resolveMerchant still returns the settings config after the purge", async () => {
    await settings.updateSection(A._id, "pathao", {
      enabled: true, baseUrl: "https://pathao.tenant.example", clientId: "test-pathao-client", clientSecret: "test-pathao-secret",
      username: "u@shop.test", password: "test-pathao-pass", storeId: "77",
    });
    settings.clearSettingsCache();
    const before = await inT(A, () => resolveMerchant("pathao", pathaoA._id));
    await migration.up({ tenant: A, now: NOW });
    settings.clearSettingsCache();
    const after = await inT(A, () => resolveMerchant("pathao", pathaoA._id));
    expect(after).toMatchObject({ serviceProvider: "pathao", merchantID: "test-pathao-client", merchantSecret: "test-pathao-secret", baseURL: "https://pathao.tenant.example" });
    expect(after).toEqual(before);
  });

  it("refuses to run outside a tenant", async () => {
    await expect(migration.purge({ now: NOW })).rejects.toThrow(/inside a tenant/);
  });

  it("refuses to run outside a tenant when called with no arguments at all", async () => {
    await expect(migration.purge()).rejects.toThrow(/inside a tenant/);
  });

  it("is flagged irreversible and defaults now", async () => {
    expect(migration).toMatchObject({ name: "024-purge-merchant-secrets", irreversible: true });
    expect(await migration.up({ tenant: A })).toMatchObject({ purged: 1 });
  });
});
