const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const settings = require("../../src/settings/settings.service");

const TENANT_PATHAO = "https://pathao.tenant.example";
const SANDBOX_PATHAO = "https://courier-api-sandbox.pathao.com";

// Courier calls go to the store's configured courier account; every upstream
// HTTP call is mocked with nock, nothing reaches the network.
describe("courier routes (/courier)", () => {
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
    // useIntegrationApp resets process.env before each test, so the override is set here
    process.env.PATHAO_LIVE_BASE_URL = TENANT_PATHAO;
    tenant = await tenantFactory.create({ slug: "couriershop" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" });

  describe("Pathao city / zone / area lookups", () => {
    beforeEach(async () => {
      await settings.updateSection(tenant._id, "pathao", {
        enabled: true, environment: "live", clientId: "client-1", clientSecret: "dummy-secret", username: "u@shop.test", password: "dummy-pass", storeId: "77",
      });
      settings.clearSettingsCache();
    });

    // BUG-004: CityZone ignores the store's settings and always calls Pathao's
    // sandbox with credentials written into the source
    it("calls the store's own Pathao account, not the sandbox [BUG-004]", async () => {
      const tenantCall = nock(TENANT_PATHAO).post(/issue-token/, (body) => body.client_id === "client-1").reply(200, { access_token: "t", refresh_token: "r", expires_in: 3600 })
        .get(/city-list/).reply(200, { data: { data: [{ city_id: 1, city_name: "Dhaka" }] } });
      const sandbox = nock(SANDBOX_PATHAO).post(/issue-token/).reply(200, { access_token: "t", expires_in: 3600 }).get(/city-list/).reply(200, {});
      await as().get("/courier/cities").expect(200);
      expect(sandbox.isDone()).toBe(false);
      expect(tenantCall.isDone()).toBe(true);
    });

    it("an upstream 404 for an unknown city is a client error, not a 500 [BUG-004]", async () => {
      nock(SANDBOX_PATHAO).post(/issue-token/).reply(200, { access_token: "t", expires_in: 3600 }).get(/zone-list/).reply(404, { message: "not found" });
      nock(TENANT_PATHAO).post(/issue-token/).reply(200, { access_token: "t", expires_in: 3600 }).get(/zone-list/).reply(404, { message: "not found" });
      const res = await as().get("/courier/zone/999999");
      expect(res.status).toBeLessThan(500);
    });
  });
});
