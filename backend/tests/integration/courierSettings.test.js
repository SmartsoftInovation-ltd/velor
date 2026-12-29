const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const settings = require("../../src/settings/settings.service");
const { eventually } = require("../helpers/wait");
const { runForTenant } = require("../../src/tenancy/context");
const Order = require("../../src/models/order.model");
const { auditQueue } = require("../../src/queues/audit.queue");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { steadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");
const { useLogScan } = require("../helpers/pathaoLogScan");

const STEADFAST = "https://portal.packzy.com";

// The seller connects their own Steadfast account from Courier Settings:
// API key and secret key saved as typed, never sent back, tested against
// Steadfast's balance call. Nothing reaches the network (nock).
describe("courier settings (/courier/settings/:courier)", () => {
  useLogScan();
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
    tenant = await tenantFactory.create({ slug: "couriershop" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = (user = owner, slug = "couriershop") => api(ctx.server, { token: tokenFor(user), tenant: slug });
  const SELLER_FIELDS = ["enabled", "apiKey", "secretKey", "defaultNote", "defaultDeliveryType", "bookableFrom", "autoUpdateOrderStatus"];
  const KEYS = { enabled: true, apiKey: "seller-api-key-0001", secretKey: "seller-secret-0002" };

  it("starts not connected, with only the seller's fields in the form", async () => {
    const res = await as().get("/courier/settings/steadfast").expect(200);
    expect(res.body.data.connected).toBe(false);
    expect(res.body.data.schema.fields.map((f) => f.name)).toEqual(SELLER_FIELDS);
    expect(res.body.data.values).toEqual({
      enabled: false,
      apiKey: { isSet: false, last4: "", updatedAt: null },
      secretKey: { isSet: false, last4: "", updatedAt: null },
      defaultNote: "",
      defaultDeliveryType: "home",
      bookableFrom: "confirmed",
      autoUpdateOrderStatus: false,
    });
  });

  it("saves the keys as typed, connects the store and never returns them", async () => {
    const res = await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    expect(res.body.data.connected).toBe(true);
    expect(res.body.data.values.apiKey).toMatchObject({ isSet: true, last4: "0001" });
    expect(JSON.stringify(res.body)).not.toContain("seller-api-key-0001");
    expect(JSON.stringify(res.body)).not.toContain("seller-secret-0002");

    const stored = await settings.getSettings(tenant._id);
    expect(stored.steadfast).toMatchObject({ ...KEYS, baseUrl: "https://portal.packzy.com/api/v1" });
  });

  it("refuses the fields that stay with the platform", async () => {
    await as().patch("/courier/settings/steadfast").send({ baseUrl: "https://evil.example/api" }).expect(403);
    await as().patch("/courier/settings/steadfast").send({ webhookToken: "mine" }).expect(403);
    // The safety switch, the rollout flag and the status sync stay platform-only
    await as().patch("/courier/settings/steadfast").send({ courierV2: true }).expect(403);
    await as().patch("/courier/settings/steadfast").send({ bookingEnabled: false }).expect(403);
  });

  it("cannot be turned on without both keys", async () => {
    await as().patch("/courier/settings/steadfast").send({ enabled: true, apiKey: "only-one-key" }).expect(400);
  });

  it("tests the saved keys against Steadfast's balance call", async () => {
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    const call = nock(STEADFAST, { reqheaders: { "Api-Key": KEYS.apiKey, "Secret-Key": KEYS.secretKey } })
      .get("/api/v1/get_balance")
      .reply(200, { status: 200, current_balance: 1250 });

    const res = await as().post("/courier/settings/steadfast/test").expect(200);
    expect(res.body.data).toEqual({ ok: true, detail: { current_balance: 1250 } });
    expect(call.isDone()).toBe(true);
  });

  it.each([
    [401, "rejected the API key or secret key"],
    [403, "KYC"],
    [429, "Wait 60 minutes"],
  ])("explains a Steadfast %i instead of inviting a retry", async (status, text) => {
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    nock(STEADFAST).get("/api/v1/get_balance").reply(status, { message: "nope" });

    const res = await as().post("/courier/settings/steadfast/test").expect(200);
    expect(res.body.data.ok).toBe(false);
    expect(res.body.data.error).toContain(text);
    expect(JSON.stringify(res.body)).not.toContain(KEYS.secretKey);
  });

  it("says what is missing when no keys are saved, without calling Steadfast", async () => {
    const res = await as().post("/courier/settings/steadfast/test").expect(200);
    expect(res.body.data).toEqual({ ok: false, error: "Missing apiKey, secretKey" });
  });

  it("stops repeated tests before Steadfast locks the key", async () => {
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    nock(STEADFAST).get("/api/v1/get_balance").times(5).reply(401, {});
    for (let i = 0; i < 5; i += 1) await as().post("/courier/settings/steadfast/test").expect(200);
    await as().post("/courier/settings/steadfast/test").expect(429);
  });

  it("keeps each store's keys to itself", async () => {
    const other = await tenantFactory.create({ slug: "othershop" });
    const otherOwner = await createUserIn(other, { owner: true });
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);

    const res = await as(otherOwner, "othershop").get("/courier/settings/steadfast").expect(200);
    expect(res.body.data.connected).toBe(false);
    expect(res.body.data.values.apiKey.isSet).toBe(false);
  });

  it("needs the courier-merchant permission", async () => {
    const viewer = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
    await as(viewer).get("/courier/settings/steadfast").expect(200);
    await as(viewer).patch("/courier/settings/steadfast").send(KEYS).expect(403);
    await as(viewer).post("/courier/settings/steadfast/test").expect(403);

    const stranger = await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } });
    await as(stranger).get("/courier/settings/steadfast").expect(403);
  });

  it("404s an unknown courier", async () => {
    await as().get("/courier/settings/redx").expect(404);
  });
  describe("health, capabilities and the key pause (S1 to S3)", () => {
    const FRESH_HEALTH = {
      authStatus: "unknown",
      lastSuccessAt: null,
      lastWebhookAt: null,
      lastSignedWebhookAt: null,
      // P4: the last failed webhook (code, fixed message, time), null when healthy
      lastWebhookError: null,
      pausedUntil: null,
      pauseReason: null,
      providerSuspended: null,
      alerts: [],
      tokenExpiresAt: null,
    };
    const save = () => as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    const view = async (user = owner, slug = "couriershop") => (await as(user, slug).get("/courier/settings/steadfast").expect(200)).body.data;
    const runTest = () => as().post("/courier/settings/steadfast/test").expect(200);
    const consoleText = [];
    let spies;
    beforeEach(() => {
      consoleText.length = 0;
      spies = ["log", "warn", "error", "info"].map((m) => jest.spyOn(console, m).mockImplementation((...a) => consoleText.push(a.map(String).join(" "))));
    });
    afterEach(() => spies.forEach((spy) => spy.mockRestore()));
    const expectNoKeys = (body) => {
      const everything = JSON.stringify(body) + consoleText.join("\n");
      expect(everything).not.toContain(KEYS.apiKey);
      expect(everything).not.toContain(KEYS.secretKey);
    };

    it("S1 adds health, capabilities and the editable list without touching the old keys", async () => {
      const data = await view();
      expect(data.health).toEqual(FRESH_HEALTH);
      expect(data.capabilities).toEqual(steadfastProvider.capabilities());
      expect(data.editable).toEqual(SELLER_FIELDS);
      expect(data.connected).toBe(false);
      expect(data.schema.fields.map((f) => f.name)).toEqual(SELLER_FIELDS);
    });

    it("a failing credential forget (pause clear) still saves: 200, audit written, no secret logged", async () => {
      const spy = jest.spyOn(steadfastProvider, "forgetCredentials").mockRejectedValue(new Error(`clearKeyPause down ${KEYS.apiKey}`));
      const warn = jest.spyOn(console, "error").mockImplementation(() => {});
      try {
        await save();
        expect(spy).toHaveBeenCalled();
        expect(warn.mock.calls.flat().join(" ")).toContain("[Courier:steadfast] forget credentials ERR");
        expect(warn.mock.calls.flat().join(" ")).not.toContain(KEYS.apiKey);
        await eventually(async () => {
          const jobs = (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
            .filter((j) => j.data.entity?.type === "courier-settings");
          expect(jobs).toHaveLength(1);
        });
      } finally {
        spy.mockRestore();
        warn.mockRestore();
      }
    });

    it("a balance reply without current_balance still tests ok, with a null balance", async () => {
      await save();
      nock(STEADFAST).get("/api/v1/get_balance").reply(200, { status: 200 });
      const res = await runTest();
      expect(res.body.data).toEqual({ ok: true, detail: { current_balance: null } });
    });

    it("a successful test marks the connection ok", async () => {
      await save();
      nock(STEADFAST).get("/api/v1/get_balance").reply(200, { status: 200, current_balance: 1250 });
      const res = await runTest();
      expect(res.body.data).toEqual({ ok: true, detail: { current_balance: 1250 } });
      const { health } = await view();
      expect(health.authStatus).toBe("ok");
      expect(health.lastSuccessAt).toEqual(expect.any(String));
      expectNoKeys(res.body);
    });

    it("a 401 fails the connection, and new keys reset it", async () => {
      await save();
      nock(STEADFAST).get("/api/v1/get_balance").reply(401, { message: "nope" });
      const res = await runTest();
      expect(res.body.data).toMatchObject({ ok: false, reason: "AUTH_FAILED" });
      expect(res.body.data.error).toContain("rejected the API key or secret key");
      const { health } = await view();
      expect(health).toMatchObject({ authStatus: "failed", pauseReason: "auth" });

      const patched = await as().patch("/courier/settings/steadfast").send({ apiKey: "seller-api-key-0099" }).expect(200);
      expect(patched.body.data.health.authStatus).toBe("unknown");
      expect((await view()).health).toEqual(FRESH_HEALTH);
      expectNoKeys(res.body);
    });

    it("a 403 marks the account restricted", async () => {
      await save();
      nock(STEADFAST).get("/api/v1/get_balance").reply(403, { message: "kyc" });
      const res = await runTest();
      expect(res.body.data).toMatchObject({ ok: false, reason: "RESTRICTED" });
      expect((await view()).health.authStatus).toBe("restricted");
    });

    it("a locked-out key is never sent to Steadfast again", async () => {
      await save();
      nock(STEADFAST).get("/api/v1/get_balance").reply(429, {});
      const first = await runTest();
      expect(first.body.data).toMatchObject({ ok: false, reason: "RATE_LIMITED" });
      const minutes = (new Date(first.body.data.retryAt).getTime() - Date.now()) / 60000;
      expect(minutes).toBeGreaterThan(58);
      expect(minutes).toBeLessThanOrEqual(60);

      // No interceptor now: a request would fail as an unmatched call
      const second = await runTest();
      expect(second.body.data).toMatchObject({ ok: false, reason: "RATE_LIMITED" });
      expect(nock.pendingMocks()).toEqual([]);

      const { health } = await view();
      expect(health.pauseReason).toBe("lockout");
      expect(health.pausedUntil).toBe(first.body.data.retryAt);
      expectNoKeys([first.body, second.body]);
    });

    it("shows a provider suspension and still tests, because reads continue", async () => {
      await save();
      const message = "Parcel booking is temporarily suspended.";
      await createPauseStore().setProviderSuspension("steadfast", { message, at: new Date() });
      expect((await view()).health.providerSuspended).toBe(message);

      nock(STEADFAST).get("/api/v1/get_balance").reply(200, { status: 200, current_balance: 7 });
      const res = await runTest();
      expect(res.body.data).toEqual({ ok: true, detail: { current_balance: 7 } });
    });

    it("keeps one store's failed keys out of another store's health", async () => {
      const other = await tenantFactory.create({ slug: "othershop" });
      const otherOwner = await createUserIn(other, { owner: true });
      await save();
      nock(STEADFAST).get("/api/v1/get_balance").reply(401, {});
      await runTest();
      expect((await view()).health.authStatus).toBe("failed");
      expect((await view(otherOwner, "othershop")).health).toEqual(FRESH_HEALTH);
    });
  });

  describe("booking defaults the seller edits (FR-CM-6)", () => {
    const DEFAULTS = { defaultNote: "Handle with care", defaultDeliveryType: "hub", bookableFrom: "packaging" };
    const patch = (body, user = owner) => as(user).patch("/courier/settings/steadfast").send(body);
    const connectV2 = async () => {
      await patch(KEYS).expect(200);
      await settings.updateSection(tenant._id, "steadfast", { courierV2: true });
      settings.clearSettingsCache();
    };
    const newOrder = (over = {}) => runForTenant(tenant._id, () => Order.create({
      items: [{ name: "T-Shirt", quantity: 1 }],
      totalAmount: 1000,
      finalAmount: 1000,
      paymentMethod: "cod",
      orderStatus: "Confirmed",
      invoiceId: `SL-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
      shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209", note: "Call first" },
      ...over,
    }));

    it("saves the three defaults and the next preview and ready list follow them", async () => {
      await connectV2();
      const confirmed = await newOrder();
      const packaging = await newOrder({ orderStatus: "Packaging" });

      const res = await patch(DEFAULTS).expect(200);
      expect(res.body.data.values).toMatchObject(DEFAULTS);

      const preview = await as().post("/shipments/preview").send({ orderId: String(packaging._id) }).expect(200);
      expect(preview.body.data.payload.delivery_type).toBe(1);
      expect(preview.body.data.payload.note.startsWith("Handle with care")).toBe(true);

      const ready = await as().get("/shipments/ready").expect(200);
      expect(ready.body.data.items.map((i) => i.orderId)).toEqual([String(packaging._id)]);
      expect(ready.body.data.items.map((i) => i.orderId)).not.toContain(String(confirmed._id));
    });

    it("audits the names of the changed fields and never their values", async () => {
      await patch(DEFAULTS).expect(200);
      await eventually(async () => {
        const jobs = (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
          .filter((j) => j.data.entity?.type === "courier-settings");
        expect(jobs).toHaveLength(1);
        expect(jobs[0].data.changes).toHaveLength(1);
        expect([...jobs[0].data.changes[0].after].sort()).toEqual(
          ["steadfast.bookableFrom", "steadfast.defaultDeliveryType", "steadfast.defaultNote"],
        );
        expect(JSON.stringify(jobs[0].data)).not.toContain("Handle with care");
      });
    });

    it("rejects a multi-line or over-long note and an unknown earliest status with 400", async () => {
      await patch({ defaultNote: "a\nb" }).expect(400);
      await patch({ defaultNote: "x".repeat(201) }).expect(400);
      await patch({ bookableFrom: "pending" }).expect(400);
      await patch({ defaultDeliveryType: "air" }).expect(400);
    });

    it("keeps the platform-only fields refused with 403", async () => {
      for (const body of [{ courierV2: true }, { bookingEnabled: false }, { baseUrl: "https://x" }]) {
        const res = await patch(body).expect(403);
        expect(res.body.message).toContain("Not allowed to change");
      }
      const stored = (await settings.getSettings(tenant._id)).steadfast;
      expect(stored).toMatchObject({ courierV2: false, bookingEnabled: true });
    });

    it("needs edit permission, which a non-owner with it has", async () => {
      const viewer = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
      await patch(DEFAULTS, viewer).expect(403);
      const editor = await createUserIn(tenant, { grants: { "courier-merchant": ["view", "edit"] } });
      await patch(DEFAULTS, editor).expect(200);
      expect((await settings.getSettings(tenant._id)).steadfast).toMatchObject(DEFAULTS);
    });
  });

  describe("session features (GET /auth/getme)", () => {
    const features = async (user, slug) => (await as(user, slug).get("/auth/getme").expect(200)).body.data.features;

    it("says whether the store is on courierV2, per store", async () => {
      const other = await tenantFactory.create({ slug: "othershop" });
      const otherOwner = await createUserIn(other, { owner: true });
      expect((await features(owner, "couriershop")).courierV2).toBe(false);

      await settings.updateSection(tenant._id, "steadfast", { courierV2: true });
      settings.clearSettingsCache();
      expect((await features(owner, "couriershop")).courierV2).toBe(true);
      expect((await features(otherOwner, "othershop")).courierV2).toBe(false);
    });
  });
  describe("one Steadfast key per store (R7)", () => {
    const TenantSettings = require("../../src/models/platform/tenantSettings.model");
    const { keyFingerprint } = require("../../src/service/couriers/courierPauseStore");
    const K = "shared-api-key-777777";
    let other;
    let otherOwner;
    let spies;
    const logged = [];

    beforeEach(async () => {
      other = await tenantFactory.create({ slug: "othershop" });
      otherOwner = await createUserIn(other, { owner: true });
      logged.length = 0;
      spies = ["log", "warn", "error", "info"].map((m) => jest.spyOn(console, m).mockImplementation((...a) => logged.push(a.map(String).join(" "))));
    });
    afterEach(() => spies.forEach((s) => s.mockRestore()));

    const storedHash = async (t) => (await TenantSettings.findOne({ tenantId: t._id }).lean())?.data?.steadfast?.keyHash;
    const saveB = (body) => as(otherOwner, "othershop").patch("/courier/settings/steadfast").send(body);

    it("9. stores the key's hash on save, never shows or accepts it, and refuses the same key in another store", async () => {
      const first = await as().patch("/courier/settings/steadfast").send({ ...KEYS, apiKey: K }).expect(200);
      expect(await storedHash(tenant)).toBe(keyFingerprint(K));
      expect(JSON.stringify(first.body)).not.toContain(keyFingerprint(K));
      expect(Object.keys(first.body.data.values)).not.toContain("keyHash");
      expect(Object.keys((await settings.getMaskedSettings(tenant._id)).steadfast)).not.toContain("keyHash");
      await as().patch("/courier/settings/steadfast").send({ keyHash: "forged" }).expect(403);

      const clash = await saveB({ enabled: true, apiKey: K, secretKey: "other-secret-0009" });
      expect(clash.status).toBe(409);
      expect(clash.body.code).toBe("COURIER_KEY_IN_USE");
      expect(clash.body.message).toBe("These Steadfast keys are already connected to another store.");
      const clashText = JSON.stringify(clash.body);
      expect(clashText).not.toContain("couriershop");
      expect(clashText).not.toContain(String(tenant._id));
      expect(clashText).not.toContain(K);
      expect(clashText).not.toContain(keyFingerprint(K));
      // B's settings are unchanged
      expect((await settings.getSettings(other._id)).steadfast).toMatchObject({ enabled: false, apiKey: null, secretKey: null });
      expect(await storedHash(other)).toBeUndefined();

      await saveB({ enabled: true, apiKey: "another-key-8888888", secretKey: "other-secret-0009" }).expect(200);
      expect(await storedHash(other)).toBe(keyFingerprint("another-key-8888888"));
      // A re-saving its own key is not a clash
      await as().patch("/courier/settings/steadfast").send({ apiKey: K }).expect(200);

      expect(logged.join("\n")).not.toContain(K);
      expect(logged.join("\n")).not.toContain(keyFingerprint(K));
    });

    it("a store saved before R7 gets its hash the next time it saves the key, and clearing the key clears it", async () => {
      await as().patch("/courier/settings/steadfast").send({ ...KEYS, apiKey: K }).expect(200);
      await TenantSettings.updateOne({ tenantId: tenant._id }, { $unset: { "data.steadfast.keyHash": "" } });
      settings.clearSettingsCache();
      expect(await storedHash(tenant)).toBeUndefined();
      await as().patch("/courier/settings/steadfast").send({ apiKey: K }).expect(200);
      expect(await storedHash(tenant)).toBe(keyFingerprint(K));
      await as().patch("/courier/settings/steadfast").send({ enabled: false, apiKey: null }).expect(200);
      expect(await storedHash(tenant)).toBeUndefined();
    });

    it("a successful connection test stamps the hash of a key saved earlier", async () => {
      await as().patch("/courier/settings/steadfast").send({ ...KEYS, apiKey: K }).expect(200);
      await TenantSettings.updateOne({ tenantId: tenant._id }, { $unset: { "data.steadfast.keyHash": "" } });
      settings.clearSettingsCache();
      nock(STEADFAST).get("/api/v1/get_balance").reply(200, { status: 200, current_balance: 10 });
      await as().post("/courier/settings/steadfast/test").send({}).expect(200);
      expect(await storedHash(tenant)).toBe(keyFingerprint(K));
    });

    it("T4-8. the webhook token rotation time is internal: a platform PATCH with it is 400 and changes nothing; S4 still sets it", async () => {
      const { setPlatformEnv, createPlatformUser } = require("../helpers/platform");
      const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
      setPlatformEnv();
      const platformAuth = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "superadmin" }))}` };
      await settings.updateSection(tenant._id, "steadfast", { ...KEYS, courierV2: true, webhookToken: "test-webhook-token" });
      await as().post("/courier/settings/steadfast/webhook-token").expect(200);
      const stamped = (await settings.getInternalValues(tenant._id, "steadfast")).webhookTokenRotatedAt;
      expect(Date.now() - Date.parse(stamped)).toBeLessThan(60000);

      const res = await api(ctx.server).patch(`/api/v1/platform/tenants/${tenant._id}/settings/couriers/steadfast`)
        .set(platformAuth).send({ webhookTokenRotatedAt: "2020-01-01T00:00:00.000Z" });
      expect(res.status).toBe(400);
      settings.clearSettingsCache();
      expect((await settings.getInternalValues(tenant._id, "steadfast")).webhookTokenRotatedAt).toBe(stamped);
      expect(await TenantSettings.findOne({ tenantId: tenant._id }).lean()).toMatchObject({ data: { steadfast: { webhookTokenRotatedAt: stamped } } });
      // a seller PATCH is refused as before
      await as().patch("/courier/settings/steadfast").send({ webhookTokenRotatedAt: "2020-01-01T00:00:00.000Z" }).expect(403);
    });

    it("T7-6. two stores saving the same new key at once: at most one keeps it; a refused store keeps its previous settings", async () => {
      const prevA = { enabled: true, apiKey: "prev-key-a-000001", secretKey: "prev-secret-a-01" };
      const prevB = { enabled: true, apiKey: "prev-key-b-000002", secretKey: "prev-secret-b-02" };
      for (let round = 0; round < 10; round += 1) {
        await as().patch("/courier/settings/steadfast").send(prevA).expect(200);
        await saveB(prevB).expect(200);
        settings.clearSettingsCache();
        const key = `race-key-${round}-0000000`;
        const [ra, rb] = await Promise.all([
          as().patch("/courier/settings/steadfast").send({ apiKey: key }),
          saveB({ apiKey: key }),
        ]);
        const statuses = [ra.status, rb.status];
        expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
        expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(1);
        settings.clearSettingsCache();
        for (const [res, t, prev] of [[ra, tenant, prevA], [rb, other, prevB]]) {
          if (res.status !== 409) continue;
          expect(res.body.code).toBe("COURIER_KEY_IN_USE");
          expect((await settings.getSettings(t._id)).steadfast).toMatchObject(prev);
          expect(await storedHash(t)).toBe(keyFingerprint(prev.apiKey));
        }
        const holders = await TenantSettings.countDocuments({ "data.steadfast.keyHash": keyFingerprint(key) });
        expect(holders).toBeLessThanOrEqual(1);
      }
      expect(logged.join("\n")).not.toContain("race-key-");
    });

    it("T7-6b. the re-check after the write restores the previous values when another store took the key in between", async () => {
      await as().patch("/courier/settings/steadfast").send({ ...KEYS, apiKey: "own-key-before-01" }).expect(200);
      const before = await TenantSettings.findOne({ tenantId: tenant._id }).lean();
      // Another store writes the hash between this store's pre-check and its write
      const real = TenantSettings.exists.bind(TenantSettings);
      let calls = 0;
      const spy = jest.spyOn(TenantSettings, "exists").mockImplementation(async (filter) => {
        calls += 1;
        if (calls === 1) {
          await TenantSettings.updateOne({ tenantId: other._id }, { $set: { "data.steadfast.keyHash": keyFingerprint(K) } }, { upsert: true });
          return null;
        }
        return real(filter);
      });
      const res = await as().patch("/courier/settings/steadfast").send({ apiKey: K });
      spy.mockRestore();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("COURIER_KEY_IN_USE");
      settings.clearSettingsCache();
      const after = await TenantSettings.findOne({ tenantId: tenant._id }).lean();
      expect(after.data.steadfast).toEqual(before.data.steadfast);
      expect((await settings.getSettings(tenant._id)).steadfast.apiKey).toBe("own-key-before-01");
      expect(JSON.stringify(res.body)).not.toContain(K);
    });

    it("audits field names only", async () => {
      await as().patch("/courier/settings/steadfast").send({ ...KEYS, apiKey: K }).expect(200);
      await eventually(async () => {
        const jobs = (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
          .filter((j) => j.data.entity?.type === "courier-settings");
        expect(jobs.length).toBeGreaterThan(0);
        const text = JSON.stringify(jobs.map((j) => j.data));
        expect(text).not.toContain(K);
        expect(text).not.toContain(keyFingerprint(K));
        expect(text).not.toContain("keyHash");
      });
    });
  });
});
