// Sprint 3 Task 6: the courier for a booking (D2) and the booking-staff reads
// GET /shipments/couriers and GET /shipments/couriers/:provider/stores. Pathao is mocked with nock.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");
const { resolveProvider } = require("../../src/service/couriers/courierChoice");

useLogScan();

const HOST = "https://pathao.couriers.example";
const SLUG = "couriershop";
const PATHAO = { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS };
const STEADFAST = { enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey };

describe("courier choice and booking-staff courier reads (Task 6)", () => {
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
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    tenant = await tenantFactory.create({ slug: SLUG });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  // The rollout flag lives in the steadfast section (D4), whether or not Steadfast is enabled
  const connect = async ({ steadfast = false, pathao = false } = {}) => {
    await settings.updateSection(tenant._id, "steadfast", steadfast ? { ...STEADFAST, courierV2: true } : { courierV2: true });
    if (pathao) await settings.updateSection(tenant._id, "pathao", { ...PATHAO, ...(pathao === true ? {} : pathao) });
    settings.clearSettingsCache();
  };
  const as = (user = owner) => api(ctx.server, { token: tokenFor(user), tenant: SLUG });
  const inT = (fn) => runForTenant(tenant._id, fn);
  const bodyText = (res) => JSON.stringify(res.body);
  const noSecrets = (res) => {
    const text = bodyText(res);
    for (const s of [TEST_CREDS.clientSecret, TEST_CREDS.password, TEST_KEYS.secretKey, TEST_KEYS.apiKey, loadFixture("token").body.access_token]) {
      expect(text).not.toContain(s);
    }
  };

  describe("GET /shipments/couriers", () => {
    it("Steadfast only: one item, the default, without booking defaults", async () => {
      await connect({ steadfast: true });
      const res = await as().get("/shipments/couriers").expect(200);
      expect(res.body.data.items).toEqual([
        expect.objectContaining({ provider: "steadfast", label: "Steadfast", isDefault: true, defaults: null }),
      ]);
      expect(res.body.data.items[0].capabilities.invoiceLookup).toBe(true);
      noSecrets(res);
    });

    it("both enabled: Steadfast is the default; Pathao carries its store, environment and defaults", async () => {
      await connect({ steadfast: true, pathao: { defaultWeightKg: 1.5 } });
      const { items } = (await as().get("/shipments/couriers").expect(200)).body.data;
      expect(items.map((i) => [i.provider, i.isDefault])).toEqual([["pathao", false], ["steadfast", true]]);
      const pathao = items.find((i) => i.provider === "pathao");
      expect(pathao).toMatchObject({
        label: "Pathao",
        environment: "sandbox",
        defaults: { storeId: "130820", weightKg: 1.5, itemType: "parcel", deliverySpeed: "normal" },
      });
      expect(pathao.defaults).not.toHaveProperty("itemQuantity");
      expect(pathao.capabilities).toMatchObject({ stores: true, locations: true, invoiceLookup: false });
    });

    it("Pathao only: Pathao is the default", async () => {
      await connect({ pathao: true });
      const res = await as().get("/shipments/couriers").expect(200);
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.data.items[0]).toMatchObject({ provider: "pathao", isDefault: true });
      noSecrets(res);
    });

    it("a disabled Pathao is not listed; none connected gives an empty list", async () => {
      await connect({ pathao: { enabled: false } });
      expect((await as().get("/shipments/couriers").expect(200)).body.data.items).toEqual([]);
    });

    it("needs courier-delivery:view", async () => {
      await connect({ steadfast: true });
      const viewer = await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } });
      await as(viewer).get("/shipments/couriers").expect(200);
      const nobody = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
      await as(nobody).get("/shipments/couriers").expect(403);
    });
  });

  describe("resolveProvider (D2)", () => {
    it("the requested courier when enabled; Steadfast when none is asked for", async () => {
      await connect({ steadfast: true, pathao: true });
      expect(await inT(() => resolveProvider("pathao"))).toBe("pathao");
      expect(await inT(() => resolveProvider())).toBe("steadfast");
    });

    it("Pathao only: no request books Pathao", async () => {
      await connect({ pathao: true });
      expect(await inT(() => resolveProvider())).toBe("pathao");
    });

    it("Pathao disabled: asking for it is 422 COURIER_NOT_CONFIGURED", async () => {
      await connect({ steadfast: true, pathao: { enabled: false } });
      await expect(inT(() => resolveProvider("pathao"))).rejects.toMatchObject({ statusCode: 422, code: "COURIER_NOT_CONFIGURED" });
    });

    it("an unknown courier is 422 COURIER_NOT_CONFIGURED", async () => {
      await connect({ steadfast: true });
      await expect(inT(() => resolveProvider("dhl"))).rejects.toMatchObject({ statusCode: 422, code: "COURIER_NOT_CONFIGURED" });
    });

    it("no courier connected: 422 COURIER_NOT_CONFIGURED", async () => {
      await connect();
      await expect(inT(() => resolveProvider())).rejects.toMatchObject({ statusCode: 422, code: "COURIER_NOT_CONFIGURED" });
    });
  });

  describe("GET /shipments/couriers/:provider/stores", () => {
    const mockToken = () => nock(HOST).post(/issue-token/).optionally().reply(200, { ...loadFixture("token").body });
    const mockStores = () => nock(HOST).get(/\/stores/).reply(200, loadFixture("stores").body);

    it("a user with only courier-delivery:add gets the list; two requests make one upstream call", async () => {
      await connect({ steadfast: true, pathao: true });
      const staff = await createUserIn(tenant, { grants: { "courier-delivery": ["add"] } });
      mockToken();
      const upstream = mockStores();
      const first = await as(staff).get("/shipments/couriers/pathao/stores").expect(200);
      const second = await as(staff).get("/shipments/couriers/pathao/stores").expect(200);
      expect(upstream.isDone()).toBe(true);
      expect(first.body.data.stores[0]).toMatchObject({ storeId: 130820, active: true });
      expect(second.body.data.cachedAt).toBe(first.body.data.cachedAt);
      noSecrets(first);
    });

    it("Steadfast has no stores: 422 ACTION_NOT_SUPPORTED", async () => {
      await connect({ steadfast: true });
      const res = await as().get("/shipments/couriers/steadfast/stores").expect(422);
      expect(res.body.code).toBe("ACTION_NOT_SUPPORTED");
    });

    it("Pathao switched off: 422 COURIER_NOT_CONFIGURED before any upstream call", async () => {
      await connect({ steadfast: true, pathao: { enabled: false } });
      const res = await as().get("/shipments/couriers/pathao/stores").expect(422);
      expect(res.body.code).toBe("COURIER_NOT_CONFIGURED");
    });

    it("a malformed courier name is 400; a user without courier-delivery:add is 403", async () => {
      await connect({ steadfast: true, pathao: true });
      await as().get("/shipments/couriers/DHL!/stores").expect(400);
      const viewer = await createUserIn(tenant, { grants: { "courier-delivery": ["view"], "courier-merchant": ["view"] } });
      await as(viewer).get("/shipments/couriers/pathao/stores").expect(403);
    });
  });
});
