const mongoose = require("mongoose");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { setSettingsEnv } = require("../helpers/settings");
const { runForTenant, runAsPlatform } = require("../../src/tenancy/context");
const service = require("../../src/settings/settings.service");
const config = require("../../src/integrations/config");
const { providerCtx, assertCanBook } = require("../../src/service/couriers/shipment.service");
const { TEST_CREDS } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const T = new mongoose.Types.ObjectId();

describe("integrations/config", () => {
  const envBackup = { ...process.env };

  beforeAll(async () => {
    await connectTestDb();
    service.setSettingsPublisher(async () => {});
  });
  beforeEach(() => {
    process.env = { ...envBackup };
    setSettingsEnv();
    service.clearSettingsCache();
  });
  afterEach(clearTestDb);
  afterAll(async () => {
    process.env = { ...envBackup };
    await disconnectTestDb();
  });

  const inTenant = (fn) => runForTenant(T, fn);

  describe("without a tenant context", () => {
    // Every store integration is per-store. Reading .env here would let one store
    // spend the platform's SMS credit, send from its address or bill its payment
    // account, so there is no fallback at all.
    it.each([
      ["getGeneralConfig"],
      ["getInvoicePrefix"],
      ["getSmsConfig"],
      ["getMailConfig"],
      ["getSslCommerzConfig"],
      ["getCloudinaryConfig"],
    ])("%s refuses to fall back to env", async (getter) => {
      Object.assign(process.env, {
        INVOICE_PREFIX: "VLR", BULK_SMS_URL: "http://sms.test", BULK_SMS_API_KEY: "envkey", BULK_SMS_SENDER_ID: "880",
        HOST_MAIL: "platform@velor.test", HOST_APP_PASSWORD: "app-pass",
        SSLC_STORE_ID: "envstore", SSLC_STORE_PASSWORD: "envpass", BACKEND_URL: "https://api.velor.test/api/v1",
        CLOUD_NAME: "envcloud", CLOUDINARY_API_KEY: "111", CLOUDINARY_API_SECRET: "envsecret",
      });

      await expect(config[getter]()).rejects.toMatchObject({ name: "TenancyError" });
    });
  });

  describe("platform context", () => {
    const asPlatform = (fn) => runAsPlatform(fn);

    // The platform console has no store to read from: its own SMS and email — and
    // only those two — come from .env.
    it("reads SMS and email from env, and nothing else", async () => {
      Object.assign(process.env, {
        BULK_SMS_URL: "http://sms.test", BULK_SMS_API_KEY: "envkey", BULK_SMS_SENDER_ID: "880",
        HOST_MAIL: "platform@velor.test", HOST_APP_PASSWORD: "app-pass", MAIL_FROM_NAME: "Velor",
        SSLC_STORE_ID: "envstore", CLOUD_NAME: "envcloud", INVOICE_PREFIX: "VLR",
      });

      await expect(asPlatform(() => config.getSmsConfig())).resolves.toMatchObject({
        apiUrl: "http://sms.test", apiKey: "envkey", senderId: "880",
      });
      await expect(asPlatform(() => config.getMailConfig())).resolves.toEqual({
        transport: { service: "gmail", auth: { user: "platform@velor.test", pass: "app-pass" } },
        from: "Velor <platform@velor.test>",
      });

      for (const getter of ["getGeneralConfig", "getInvoicePrefix", "getSslCommerzConfig", "getCloudinaryConfig"]) {
        await expect(asPlatform(() => config[getter]())).rejects.toMatchObject({ name: "TenancyError" });
      }
    });

    it("getMailConfig is null when the platform mail account is unset", async () => {
      delete process.env.HOST_MAIL;
      delete process.env.HOST_APP_PASSWORD;
      await expect(asPlatform(() => config.getMailConfig())).resolves.toBeNull();
    });
  });

  describe("inside a tenant context", () => {
    it("uses the tenant's settings, not env", async () => {
      process.env.BULK_SMS_API_KEY = "envkey";
      await service.updateSection(T, "general", { invoicePrefix: "PZS", orderHotline: "01711000000", storefrontUrl: "https://pizza.test" });
      await service.updateSection(T, "sms", { enabled: true, apiUrl: "http://sms.pizza", apiKey: "pizza-sms-key", senderId: "8801" }, { allowReadOnly: true });
      await service.updateSection(T, "cloudinary", { enabled: true, cloudName: "pizza-cdn", apiKey: "222", apiSecret: "pizza-secret" });
      await service.updateSection(T, "sslcommerz", { enabled: true, isLive: false, storeId: "pizzastore", storePassword: "pizzapass" });

      await inTenant(async () => {
        await expect(config.getInvoicePrefix()).resolves.toBe("PZS");
        await expect(config.getGeneralConfig()).resolves.toMatchObject({ orderHotline: "01711000000", storefrontUrl: "https://pizza.test" });
        await expect(config.getSmsConfig()).resolves.toMatchObject({ apiUrl: "http://sms.pizza", apiKey: "pizza-sms-key", senderId: "8801" }, { allowReadOnly: true });
        await expect(config.getCloudinaryConfig()).resolves.toEqual({ cloud_name: "pizza-cdn", api_key: "222", api_secret: "pizza-secret" });
      });
    });

    it("builds SSLCommerz callback URLs with the tenant webhook key", async () => {
      const Tenant = require("../../src/models/platform/tenant.model");
      const tenant = await Tenant.create({ _id: T, name: "Pizza", slug: "pizzashop", status: "active" });
      await service.updateSection(T, "sslcommerz", { enabled: true, storeId: "s", storePassword: "p" });

      const ssl = await inTenant(() => config.getSslCommerzConfig());
      expect(ssl).toMatchObject({ storeId: "s", storePassword: "p", isLive: false });
      expect(ssl.callbackUrls.ipn).toBe(`https://api.example.test/api/v1/hooks/sslcommerz/${tenant.webhookKey}/ipn`);
    });

    it.each([
      ["getSmsConfig", "SMS_NOT_CONFIGURED"],
      ["getSslCommerzConfig", "SSLCOMMERZ_NOT_CONFIGURED"],
      ["getCloudinaryConfig", "CLOUDINARY_NOT_CONFIGURED"],
    ])("%s throws 422 %s when the tenant has not configured it", async (getter, code) => {
      process.env.BULK_SMS_API_KEY = "envkey";
      process.env.CLOUD_NAME = "envcloud";
      await expect(inTenant(() => config[getter]())).rejects.toMatchObject({ statusCode: 422, code });
    });

    describe("getCourierConfig('pathao') base URL comes from the environment setting", () => {
      const creds = { enabled: true, clientId: "cid", clientSecret: "csec", username: "u@x.com", password: "pw", storeId: "77" };
      afterEach(() => { delete process.env.PATHAO_SANDBOX_BASE_URL; delete process.env.PATHAO_LIVE_BASE_URL; service.clearSettingsCache(); });
      const urlFor = async () => { service.clearSettingsCache(); return inTenant(() => config.getCourierConfig("pathao")).then((c) => c.baseURL); };

      it("sandbox environment gives the sandbox URL", async () => {
        await service.updateSection(T, "pathao", { ...creds, environment: "sandbox" });
        expect(await urlFor()).toBe("https://courier-api-sandbox.pathao.com");
      });
      it("a live store with no baseUrl gets the live URL", async () => {
        await service.updateSection(T, "pathao", { ...creds, environment: "live" });
        expect(await urlFor()).toBe("https://api-hermes.pathao.com");
      });
      it("the platform override wins", async () => {
        process.env.PATHAO_SANDBOX_BASE_URL = "https://sandbox.override.test/";
        await service.updateSection(T, "pathao", { ...creds, environment: "sandbox" });
        expect(await urlFor()).toBe("https://sandbox.override.test");
      });
    });

    it("getCourierConfig returns a merchant-shaped config per provider", async () => {
      await service.updateSection(T, "pathao", {
        enabled: true, environment: "live", clientId: "cid", clientSecret: "csec",
        username: "u@x.com", password: "pw", storeId: "77", webhookSecret: "whsec",
      });
      await service.updateSection(T, "steadfast", { enabled: true, baseUrl: "https://portal.packzy.com/api/v1", apiKey: "sfkey", secretKey: "sfsec", webhookToken: "sftok" });

      await inTenant(async () => {
        await expect(config.getCourierConfig("pathao")).resolves.toMatchObject({
          merchantID: "cid", merchantSecret: "csec", baseURL: "https://api-hermes.pathao.com", store_id: "77",
          username: "u@x.com", password: "pw", webhookSecret: "whsec", tenantId: T,
        });
        await expect(config.getCourierConfig("steadfast")).resolves.toMatchObject({
          merchantID: "sfkey", merchantSecret: "sfsec", baseURL: "https://portal.packzy.com/api/v1", webhookToken: "sftok",
        });
      });
      service.clearSettingsCache();
      await service.updateSection(T, "steadfast", { enabled: false });
      await expect(inTenant(() => config.getCourierConfig("steadfast"))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED" });
    });

    describe("getCourierContext", () => {
      const SF = { enabled: true, baseUrl: "https://portal.packzy.com/api/v1", apiKey: "sfkey", secretKey: "sfsec" };

      it("returns the native shape with the default options", async () => {
        await service.updateSection(T, "steadfast", SF);
        const tenantId = await inTenant(async () => require("../../src/tenancy/context").getTenantId());
        await expect(inTenant(() => config.getCourierContext("steadfast"))).resolves.toEqual({
          tenantId, provider: "steadfast", baseUrl: "https://portal.packzy.com/api/v1",
          credentials: { apiKey: "sfkey", secretKey: "sfsec" },
          options: { courierV2: false, bookingEnabled: true, defaultNote: null, defaultDeliveryType: "home", bookableFrom: "confirmed", autoUpdateOrderStatus: false },
        });
      });

      it("reflects every platform-set option and never leaks a secret into options", async () => {
        await service.updateSection(T, "steadfast", SF);
        await service.updateSection(T, "steadfast", {
          courierV2: true, bookingEnabled: false, defaultNote: "Fragile", defaultDeliveryType: "hub", bookableFrom: "packaging",
        }, { allowReadOnly: true });
        const ctx = await inTenant(() => config.getCourierContext("steadfast"));
        expect(ctx.options).toEqual({
          courierV2: true, bookingEnabled: false, defaultNote: "Fragile", defaultDeliveryType: "hub", bookableFrom: "packaging", autoUpdateOrderStatus: false,
        });
        expect(JSON.stringify(ctx.options)).not.toMatch(/sfkey|sfsec/);
      });

      it("rejects when disabled, outside a tenant, or for an unknown provider", async () => {
        await service.updateSection(T, "steadfast", { ...SF, enabled: false });
        await expect(inTenant(() => config.getCourierContext("steadfast"))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED", statusCode: 422 });
        await expect(config.getCourierContext("steadfast")).rejects.toMatchObject({ name: "TenancyError" });
        await expect(inTenant(() => config.getCourierContext("dhl"))).rejects.toMatchObject({ code: "COURIER_UNKNOWN_PROVIDER", statusCode: 422 });
      });

      it("steadfast: courierContextFrom deep-equals the getCourierContext shape", async () => {
        await service.updateSection(T, "steadfast", SF);
        const ctx = await inTenant(() => config.getCourierContext("steadfast"));
        const values = await service.getSettings(T);
        expect(config.courierContextFrom("steadfast", T, values)).toEqual(ctx);
        expect(Object.keys(ctx).sort()).toEqual(["baseUrl", "credentials", "options", "provider", "tenantId"]);
      });

      it("pathao: builds the ctx for a sandbox store", async () => {
        await service.updateSection(T, "pathao", { enabled: true, environment: "sandbox", storeId: "149001", ...TEST_CREDS });
        const ctx = await inTenant(() => config.getCourierContext("pathao"));
        expect(ctx).toEqual({
          tenantId: T, provider: "pathao", environment: "sandbox",
          baseUrl: "https://courier-api-sandbox.pathao.com",
          credentials: { clientId: TEST_CREDS.clientId, clientSecret: TEST_CREDS.clientSecret, username: TEST_CREDS.username, password: TEST_CREDS.password },
          storeId: "149001",
          options: {
            defaultWeightKg: 0.5, defaultItemType: "parcel", defaultDeliverySpeed: "normal", bulkMode: "single",
            // store-wide booking options, read from the steadfast section (D3)
            bookingEnabled: true, courierV2: false, defaultNote: null, bookableFrom: "confirmed", autoUpdateOrderStatus: false,
          },
        });
        expect(JSON.stringify(ctx.options)).not.toContain(TEST_CREDS.clientSecret);
        expect(JSON.stringify(ctx.options)).not.toContain(TEST_CREDS.password);
        // No store picked yet (test/stores routes work without one): storeId is null, not ""
        expect(config.courierContextFrom("pathao", T, { pathao: { environment: "sandbox", storeId: "" } }).storeId).toBeNull();
      });

      it("pathao: live store carries the live host and its storeId; pure builder matches", async () => {
        await service.updateSection(T, "pathao", { enabled: true, environment: "live", storeId: "130820", ...TEST_CREDS });
        const ctx = await inTenant(() => config.getCourierContext("pathao"));
        expect(ctx).toMatchObject({ environment: "live", baseUrl: "https://api-hermes.pathao.com", storeId: "130820" });
        expect(config.courierContextFrom("pathao", T, await service.getSettings(T))).toEqual(ctx);
      });

      it("pathao: unconfigured store is refused with 422 COURIER_NOT_CONFIGURED", async () => {
        await expect(inTenant(() => config.getCourierContext("pathao"))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED", statusCode: 422 });
        await service.updateSection(T, "pathao", { enabled: false, environment: "sandbox", storeId: "149001", ...TEST_CREDS });
        service.clearSettingsCache();
        await expect(inTenant(() => config.getCourierContext("pathao"))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED", statusCode: 422 });
      });

      it("pathao: carries the store's bookableFrom, defaultNote, courierV2 and autoUpdateOrderStatus from the steadfast section", async () => {
        await service.updateSection(T, "steadfast", { courierV2: true, defaultNote: "Fragile", bookableFrom: "packaging", autoUpdateOrderStatus: true }, { allowReadOnly: true });
        await service.updateSection(T, "pathao", { enabled: true, environment: "sandbox", storeId: "149001", ...TEST_CREDS });
        const ctx = await inTenant(() => config.getCourierContext("pathao"));
        expect(ctx.options).toMatchObject({ bookableFrom: "packaging", defaultNote: "Fragile", courierV2: true, autoUpdateOrderStatus: true, bookingEnabled: true });
        expect(JSON.stringify(ctx.options)).not.toContain(TEST_CREDS.clientSecret);
      });

      it("pathao: no steadfast section → bookableFrom confirmed, defaultNote null, flags off", () => {
        const ctx = config.courierContextFrom("pathao", T, { pathao: { environment: "sandbox", storeId: "1" } });
        expect(ctx.options).toMatchObject({ bookableFrom: "confirmed", defaultNote: null, courierV2: false, autoUpdateOrderStatus: false, bookingEnabled: true });
        const odd = config.courierContextFrom("pathao", T, { pathao: { environment: "live" }, steadfast: { courierV2: "yes", autoUpdateOrderStatus: 1, defaultNote: "" } });
        expect(odd.options).toMatchObject({ courierV2: false, autoUpdateOrderStatus: false, defaultNote: null });
      });

      it("pathao: COURIER_PATHAO_ENABLED=false → bookingEnabled false", () => {
        process.env.COURIER_PATHAO_ENABLED = "false";
        expect(config.courierContextFrom("pathao", T, { pathao: { environment: "live" } }).options.bookingEnabled).toBe(false);
        process.env.COURIER_PATHAO_ENABLED = "true";
        expect(config.courierContextFrom("pathao", T, { pathao: { environment: "live" } }).options.bookingEnabled).toBe(true);
      });

      it("steadfast ctx keeps its previous shape (no Pathao keys)", () => {
        const values = { steadfast: { ...SF, courierV2: true, bookingEnabled: false, defaultNote: "N", defaultDeliveryType: "hub", bookableFrom: "packaging", autoUpdateOrderStatus: true } };
        expect(config.courierContextFrom("steadfast", T, values)).toEqual({
          tenantId: T, provider: "steadfast", baseUrl: SF.baseUrl,
          credentials: { apiKey: "sfkey", secretKey: "sfsec" },
          options: { courierV2: true, bookingEnabled: false, defaultNote: "N", defaultDeliveryType: "hub", bookableFrom: "packaging", autoUpdateOrderStatus: true },
        });
      });

      it("COURIER_STEADFAST_ENABLED=false switches Steadfast off and not Pathao; COURIER_PATHAO_ENABLED=false only Pathao", async () => {
        const sf = config.courierContextFrom("steadfast", T, { steadfast: SF });
        const pathao = () => config.courierContextFrom("pathao", T, { pathao: { environment: "sandbox" } });
        process.env.COURIER_STEADFAST_ENABLED = "false";
        await expect(inTenant(() => assertCanBook(sf))).rejects.toMatchObject({ code: "COURIER_DISABLED", statusCode: 503 });
        await expect(inTenant(() => assertCanBook(pathao()))).resolves.toBeUndefined();
        delete process.env.COURIER_STEADFAST_ENABLED;
        process.env.COURIER_PATHAO_ENABLED = "false";
        await expect(inTenant(() => assertCanBook(pathao()))).rejects.toMatchObject({ code: "COURIER_DISABLED" });
        await expect(inTenant(() => assertCanBook(sf))).resolves.toBeUndefined();
        // the env switch alone is enough, even with a ctx built before it was set
        const built = (() => { delete process.env.COURIER_PATHAO_ENABLED; return pathao(); })();
        process.env.COURIER_PATHAO_ENABLED = "false";
        await expect(inTenant(() => assertCanBook(built))).rejects.toMatchObject({ code: "COURIER_DISABLED" });
      });

      it("courierContextFrom: unknown provider is 422 COURIER_UNKNOWN_PROVIDER", () => {
        expect(() => config.courierContextFrom("dhl", T, {})).toThrow(expect.objectContaining({ code: "COURIER_UNKNOWN_PROVIDER", statusCode: 422 }));
      });

      it("providerCtx passes environment and storeId through", () => {
        const base = { tenantId: T, provider: "pathao", baseUrl: "https://api-hermes.pathao.com", credentials: { clientId: "c" } };
        const pctx = providerCtx({ ...base, environment: "live", storeId: "130820" }, "s1");
        expect(pctx).toMatchObject({ tenantId: T, baseUrl: base.baseUrl, credentials: base.credentials, environment: "live", storeId: "130820", shipmentId: "s1" });
      });

      it("refuses a bad defaultNote or delivery type", async () => {
        await expect(service.updateSection(T, "steadfast", { defaultNote: "x".repeat(201) }, { allowReadOnly: true })).rejects.toMatchObject({ statusCode: 400 });
        await expect(service.updateSection(T, "steadfast", { defaultNote: "a\nb" }, { allowReadOnly: true })).rejects.toMatchObject({ statusCode: 400 });
        await expect(service.updateSection(T, "steadfast", { defaultDeliveryType: "express" }, { allowReadOnly: true })).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("getMailConfig: sends through the store's own SMTP, falls back to the SMTP user as sender, disabled throws", async () => {
      await service.updateSection(T, "email", {
        mode: "smtp", fromName: "Pizza Shop", smtpHost: "smtp.pizza.test", smtpPort: 465,
        smtpSecure: true, smtpUser: "shop@pizza.test", smtpPassword: "smtp-pass", fromEmail: "orders@pizza.test",
      });
      await expect(inTenant(() => config.getMailConfig())).resolves.toEqual({
        transport: { host: "smtp.pizza.test", port: 465, secure: true, auth: { user: "shop@pizza.test", pass: "smtp-pass" } },
        from: "Pizza Shop <orders@pizza.test>",
      });

      // No sender address: the SMTP user is the From, so replies still reach the store
      await service.updateSection(T, "email", { fromEmail: null });
      await expect(inTenant(() => config.getMailConfig())).resolves.toMatchObject({
        from: "Pizza Shop <shop@pizza.test>",
      });

      await service.updateSection(T, "email", { mode: "disabled" });
      await expect(inTenant(() => config.getMailConfig())).rejects.toMatchObject({ code: "EMAIL_NOT_CONFIGURED" });
    });
  });
});
