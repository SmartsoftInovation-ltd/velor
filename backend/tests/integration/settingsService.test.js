const IORedis = require("ioredis");
const mongoose = require("mongoose");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setSettingsEnv } = require("../helpers/settings");
const TenantSettings = require("../../src/models/platform/tenantSettings.model");
const service = require("../../src/settings/settings.service");
const { waitFor } = require("../helpers/waitFor");
const { TEST_CREDS, TEST_WEBHOOK } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const T = new mongoose.Types.ObjectId();
const OTHER = new mongoose.Types.ObjectId();

describe("settings.service", () => {
  const published = [];

  beforeAll(async () => {
    setSettingsEnv();
    await connectTestDb();
    await TenantSettings.init();
  });
  beforeEach(() => {
    service.clearSettingsCache();
    published.length = 0;
    service.setSettingsPublisher(async (message) => published.push(message));
  });
  afterEach(clearTestDb);
  afterAll(async () => {
    await service.stopSettingsInvalidationListener();
    await disconnectTestDb();
  });

  describe("defaults", () => {
    it("returns defaults for a tenant without settings", async () => {
      const settings = await service.getSettings(T);
      expect(settings.general).toMatchObject({ invoicePrefix: "INV", currency: "BDT", timezone: "Asia/Dhaka" });
      expect(settings.sms).toMatchObject({
        enabled: false,
        provider: "bulksmsbd",
        apiUrl: "http://bulksmsbd.net/api/smsapi",
      });
      expect(settings.email.mode).toBe("smtp");
      expect(settings.cloudinary.enabled).toBe(false);
    });
  });

  describe("updateSection", () => {
    const smsPatch = {
      enabled: true,
      apiUrl: "http://bulksmsbd.net/api/smsapi",
      apiKey: "pizzashop-real-api-key",
      senderId: "8809617000000",
    };

    it("stores secrets in plain text, returns a masked section and reports changed field names", async () => {
      const result = await service.updateSection(T, "sms", smsPatch);

      expect(result.version).toBe(1);
      // apiUrl is not listed: the patch sets it to the value it already had by default.
      expect(result.changes.sort()).toEqual(["sms.apiKey", "sms.enabled", "sms.senderId"]);
      expect(result.section.apiKey).toEqual({ isSet: true, last4: "-key", updatedAt: expect.any(Date) });
      expect(JSON.stringify(result)).not.toContain("pizzashop-real-api-key");

      const raw = await TenantSettings.findOne({ tenantId: T }).lean();
      expect(raw.data.sms.apiKey).toMatchObject({ value: "pizzashop-real-api-key", last4: "-key" });

      const settings = await service.getSettings(T);
      expect(settings.sms.apiKey).toBe("pizzashop-real-api-key");
    });

    it("keeps an omitted secret, replaces a provided one and clears it with null", async () => {
      await service.updateSection(T, "sms", smsPatch);

      const keep = await service.updateSection(T, "sms", { senderId: "8809617111111" });
      expect(keep.changes).toEqual(["sms.senderId"]);
      expect((await service.getSettings(T)).sms.apiKey).toBe("pizzashop-real-api-key");

      await service.updateSection(T, "sms", { apiKey: "new-api-key-value" });
      expect((await service.getSettings(T)).sms.apiKey).toBe("new-api-key-value");

      await service.updateSection(T, "sms", { enabled: false });
      const cleared = await service.updateSection(T, "sms", { apiKey: null });
      expect(cleared.section.apiKey.isSet).toBe(false);
      expect((await service.getSettings(T)).sms.apiKey).toBeNull();
    });

    it("does not count unchanged values as changes", async () => {
      await service.updateSection(T, "general", { invoicePrefix: "PZS" });
      const again = await service.updateSection(T, "general", { invoicePrefix: "pzs" });
      expect(again.changes).toEqual([]);
    });

    it("rejects enabling a section without its required fields", async () => {
      await expect(service.updateSection(T, "sms", { enabled: true })).rejects.toMatchObject({
        statusCode: 400,
        message: expect.stringMatching(/apiKey.*senderId/),
      });
      await expect(service.updateSection(T, "email", { mode: "smtp" })).rejects.toMatchObject({ statusCode: 400 });
    });

    it("validates field formats and rejects unknown fields and sections", async () => {
      await expect(service.updateSection(T, "general", { invoicePrefix: "TOO-LONG-PREFIX" })).rejects.toMatchObject({ statusCode: 400 });
      await expect(service.updateSection(T, "general", { orderHotline: "12345" })).rejects.toMatchObject({ statusCode: 400 });
      await expect(service.updateSection(T, "sms", { password: "x" })).rejects.toMatchObject({ statusCode: 400 });
      await expect(service.updateSection(T, "nope", {})).rejects.toMatchObject({ statusCode: 404 });
    });

    it("restricts which fields may be written when allowedFields is given", async () => {
      await expect(
        service.updateSection(T, "general", { invoicePrefix: "PZS" }, { allowedFields: ["orderHotline", "facebookUrl"] }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        service.updateSection(T, "general", { orderHotline: "01711000000" }, { allowedFields: ["orderHotline", "facebookUrl"] }),
      ).resolves.toMatchObject({ changes: ["general.orderHotline"] });
    });

    it("keeps tenants separate", async () => {
      await service.updateSection(T, "general", { invoicePrefix: "PZS" });
      expect((await service.getSettings(OTHER)).general.invoicePrefix).toBe("INV");
    });

    it("publishes an invalidation for the tenant", async () => {
      await service.updateSection(T, "general", { invoicePrefix: "PZS" });
      expect(published).toEqual([JSON.stringify({ tenantId: T.toString(), version: 1 })]);
    });
  });

  describe("masked views and features", () => {
    beforeEach(async () => {
      await service.updateSection(T, "sms", {
        enabled: true,
        apiUrl: "http://bulksmsbd.net/api/smsapi",
        apiKey: "pizzashop-real-api-key",
        senderId: "8809617000000",
      });
      await service.updateSection(T, "cloudinary", { enabled: true, cloudName: "pizza-cdn", apiKey: "123456789", apiSecret: "cloud-secret-value" });
    });

    it("getMaskedSettings never includes plaintext secrets; owner view hides secret metadata", async () => {
      const platformView = await service.getMaskedSettings(T);
      expect(platformView.sms.apiKey).toMatchObject({ isSet: true, last4: "-key" });

      const ownerView = await service.getMaskedSettings(T, { ownerView: true });
      expect(ownerView.sms.apiKey).toEqual({ isSet: true });
      expect(JSON.stringify(ownerView)).not.toMatch(/pizzashop-real-api-key|cloud-secret-value/);
    });

    // A store's email must come from the store: the platform mailbox is not an
    // option, so HOST_MAIL/HOST_APP_PASSWORD can never make email "configured".
    it("email counts as configured only from the store's own SMTP, never the platform mailbox", async () => {
      Object.assign(process.env, { HOST_MAIL: "platform@mail.test", HOST_APP_PASSWORD: "pass" });
      expect((await service.getFeatures(T)).email).toBe(false);

      await service.updateSection(T, "email", {
        mode: "smtp", smtpHost: "smtp.pizza.test", smtpUser: "shop@pizza.test", smtpPassword: "smtp-pass",
      });
      expect((await service.getFeatures(T)).email).toBe(true);

      await service.updateSection(T, "email", { mode: "disabled" });
      expect((await service.getFeatures(T)).email).toBe(false);
    });

    it("getFeatures reports which integrations are configured", async () => {
      expect(await service.getFeatures(T)).toEqual({
        sms: true,
        email: false,
        sslcommerz: false,
        couriers: { pathao: false, steadfast: false },
        cloudinary: true,
        courierV2: false,
        courierEnabled: true,
      });
    });
  });

  describe("pathao section v2", () => {
    const ready = { ...TEST_CREDS, storeId: "148890" };

    it("resolves the v2 defaults", async () => {
      const { pathao } = await service.getSettings(T);
      expect(pathao).toMatchObject({
        enabled: false,
        environment: "live",
        clientId: "",
        clientSecret: null,
        username: "",
        password: null,
        storeId: "",
        webhookSecret: null,
        webhookIntegrationSecret: null,
        defaultWeightKg: 0.5,
        defaultItemType: "parcel",
        defaultDeliverySpeed: "normal",
        goLiveReturnEvents: false,
        goLiveTestPressed: false,
        bulkMode: "single",
      });
    });

    it("marks the owner-editable and credential fields", () => {
      const { fields } = service.SECTIONS.pathao;
      const owner = Object.keys(fields).filter((name) => fields[name].ownerEditable).sort();
      expect(owner).toEqual([
        "clientId", "clientSecret", "defaultDeliverySpeed", "defaultItemType", "defaultWeightKg", "enabled", "environment",
        "goLiveReturnEvents", "goLiveTestPressed", "password", "storeId", "username", "webhookIntegrationSecret", "webhookSecret",
      ]);
      const credential = Object.keys(fields).filter((name) => fields[name].credential).sort();
      expect(credential).toEqual(["clientId", "clientSecret", "environment", "password", "username"]);
      expect(fields).not.toHaveProperty("baseUrl");
      expect(fields.password.hideLast4).toBe(true);
      expect(service.SECTIONS.steadfast.fields.apiKey.credential).toBe(true);
      expect(service.SECTIONS.steadfast.fields.secretKey.credential).toBe(true);
    });

    it("enables with every required field and no baseUrl", async () => {
      const result = await service.updateSection(T, "pathao", { enabled: true, ...ready });
      expect(result.changes).toContain("pathao.enabled");
      expect((await service.getFeatures(T)).couriers.pathao).toBe(true);
    });

    it("masks password without last4 in both views while clientSecret keeps it", async () => {
      await service.updateSection(T, "pathao", { enabled: true, ...ready });
      const platform = (await service.getMaskedSettings(T)).pathao;
      expect(platform.password).toEqual({ isSet: true, updatedAt: expect.any(Date) });
      expect(platform.clientSecret).toEqual({ isSet: true, last4: TEST_CREDS.clientSecret.slice(-4), updatedAt: expect.any(Date) });
      const owner = (await service.getMaskedSettings(T, { ownerView: true })).pathao;
      expect(owner.password).toEqual({ isSet: true, updatedAt: expect.any(Date) });
      expect(owner.password).not.toHaveProperty("last4");
      const saved = await service.updateSection(T, "pathao", { password: "pw-test-1111" });
      expect(saved.section.password).not.toHaveProperty("last4");
      expect(JSON.stringify([platform, owner, saved])).not.toContain(TEST_CREDS.password);
    });

    it("refuses a baseUrl patch (PTH-012) and the schema no longer lists it", async () => {
      await expect(service.updateSection(T, "pathao", { baseUrl: "https://x.example" })).rejects.toMatchObject({ statusCode: 400 });
      const { describeSections } = require("../../src/settings/schema");
      expect(describeSections(["pathao"])[0].fields.map((f) => f.name)).not.toContain("baseUrl");
    });

    it("keeps a raw stored baseUrl through an unrelated patch", async () => {
      await service.updateSection(T, "pathao", { storeId: "1" });
      await TenantSettings.updateOne({ tenantId: T }, { $set: { "data.pathao.baseUrl": "https://legacy.example" } });
      service.invalidateSettingsCache(T);
      await service.updateSection(T, "pathao", { storeId: "2" });
      const raw = await TenantSettings.findOne({ tenantId: T }).lean();
      expect(raw.data.pathao.baseUrl).toBe("https://legacy.example");
      expect(raw.data.pathao.storeId).toBe("2");
    });

    it("accepts a 36-character integration secret and refuses 35", async () => {
      await expect(service.updateSection(T, "pathao", { webhookIntegrationSecret: TEST_WEBHOOK.integration.slice(1) }))
        .rejects.toMatchObject({ statusCode: 400 });
      const saved = await service.updateSection(T, "pathao", { webhookIntegrationSecret: TEST_WEBHOOK.integration });
      expect(saved.changes).toEqual(["pathao.webhookIntegrationSecret"]);
      expect((await service.getSettings(T)).pathao.webhookIntegrationSecret).toBe(TEST_WEBHOOK.integration);
    });

    it.each([
      [{ defaultWeightKg: 0.4 }],
      [{ defaultWeightKg: 10.5 }],
      [{ environment: "staging" }],
      [{ storeId: "12a" }],
      [{ username: "not-an-email" }],
      [{ defaultItemType: "box" }],
      [{ defaultDeliverySpeed: "express" }],
    ])("refuses %j", async (patch) => {
      await expect(service.updateSection(T, "pathao", patch)).rejects.toMatchObject({ statusCode: 400 });
    });

    it("saves the booking defaults and checklist ticks", async () => {
      const result = await service.updateSection(T, "pathao", {
        environment: "sandbox", defaultWeightKg: 10, defaultItemType: "document", defaultDeliverySpeed: "on_demand",
        goLiveReturnEvents: true, goLiveTestPressed: true, bulkMode: "endpoint",
      });
      expect(result.section).toMatchObject({
        environment: "sandbox", defaultWeightKg: 10, defaultItemType: "document", defaultDeliverySpeed: "on_demand",
        goLiveReturnEvents: true, goLiveTestPressed: true, bulkMode: "endpoint",
      });
    });
  });

  describe("cache", () => {
    it("serves from cache until invalidated", async () => {
      await service.updateSection(T, "general", { invoicePrefix: "PZS" });
      await service.getSettings(T);

      await TenantSettings.updateOne({ tenantId: T }, { $set: { "data.general.invoicePrefix": "RAW" } });
      expect((await service.getSettings(T)).general.invoicePrefix).toBe("PZS");

      service.invalidateSettingsCache(T);
      expect((await service.getSettings(T)).general.invoicePrefix).toBe("RAW");
    });

    it("an invalidation message from another process evicts the cached tenant", async () => {
      await service.updateSection(T, "general", { invoicePrefix: "PZS" });
      await service.startSettingsInvalidationListener(process.env.REDIS_URL || "redis://127.0.0.1:6379");
      await service.getSettings(T);
      await TenantSettings.updateOne({ tenantId: T }, { $set: { "data.general.invoicePrefix": "RAW" } });

      const otherProcess = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379");
      await otherProcess.publish(service.INVALIDATION_CHANNEL, JSON.stringify({ tenantId: T.toString(), version: 2 }));
      await otherProcess.quit();

      await waitFor(async () => expect((await service.getSettings(T)).general.invoicePrefix).toBe("RAW"));
    });
  });

  describe("webhook URLs", () => {
    it("fall back to the domain the request came in on when API_PUBLIC_URL is not set", () => {
      const saved = process.env.API_PUBLIC_URL;
      delete process.env.API_PUBLIC_URL;
      try {
        expect(service.getWebhookUrls({ webhookKey: "K" }, "https://api.live-store.com").pathao)
          .toBe("https://api.live-store.com/api/v1/hooks/pathao/K");
      } finally {
        process.env.API_PUBLIC_URL = saved;
      }
    });

    it("API_PUBLIC_URL wins over the request domain", () => {
      expect(service.getWebhookUrls({ webhookKey: "K" }, "http://localhost:3000").pathao)
        .toBe("https://api.example.test/api/v1/hooks/pathao/K");
    });

    it("builds per-tenant callback URLs from API_PUBLIC_URL and the webhook key", () => {
      expect(service.getWebhookUrls({ webhookKey: "KEY123" })).toEqual({
        sslcommerz: {
          success: "https://api.example.test/api/v1/hooks/sslcommerz/KEY123/success",
          fail: "https://api.example.test/api/v1/hooks/sslcommerz/KEY123/fail",
          cancel: "https://api.example.test/api/v1/hooks/sslcommerz/KEY123/cancel",
          ipn: "https://api.example.test/api/v1/hooks/sslcommerz/KEY123/ipn",
        },
        pathao: "https://api.example.test/api/v1/hooks/pathao/KEY123",
        steadfast: "https://api.example.test/api/v1/hooks/steadfast/KEY123",
      });
    });
  });
});
