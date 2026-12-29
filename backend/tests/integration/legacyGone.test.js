const fs = require("fs");
const path = require("path");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const Merchant = require("../../src/models/marchant.model");
const { resolveMerchant } = require("../../src/controller/courier.controller");
const { runAsPlatform, runForTenant } = require("../../src/tenancy/context");

const GONE_MESSAGE = "This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.";
const ID = "64b0f0f0f0f0f0f0f0f0f0f0";

// The nine removed routes, by their real methods and paths
const NINE = [
  ["POST", "/courier/steadfast-create-order"],
  ["POST", "/courier/steadfast-bulk-create-orders"],
  ["POST", "/merchant/create-merchant"],
  ["GET", "/merchant/get-all-merchants"],
  ["GET", `/merchant/get-merchant/${ID}`],
  ["PUT", `/merchant/update-merchant/${ID}`],
  ["DELETE", `/merchant/delete-merchant/${ID}`],
  ["POST", "/courier-return/create-courier-return"],
  ["GET", "/courier-return/get-all-courier-returns"],
];

describe("legacy courier routes answer 410 for one release", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let token;

  beforeEach(async () => {
    tenant = await tenantFactory.create({ slug: "goneshop" });
    token = tokenFor(await createUserIn(tenant, { owner: true }));
  });

  const call = (client, method, url) => client.request(method, url).send({});

  it.each(NINE)("1. %s %s: 410 LEGACY_RETIRED with and without a token", async (method, url) => {
    for (const client of [api(ctx.server, { tenant: tenant.slug }), api(ctx.server, { token, tenant: tenant.slug }), api(ctx.server)]) {
      const res = await call(client, method, url);
      expect(res.status).toBe(410);
      expect(res.body).toMatchObject({ statusCode: 410, code: "LEGACY_RETIRED", message: GONE_MESSAGE });
    }
  });

  it("2. Pathao create-order is still routed (not 410)", async () => {
    const res = await call(api(ctx.server, { token, tenant: tenant.slug }), "POST", "/courier/pathao-create-order");
    expect(res.status).not.toBe(410);
    expect(res.status).not.toBe(404);
  });

  it("3. a flag-off store's Steadfast webhook is a 404", async () => {
    const { webhookKey } = tenant;
    const res = await api(ctx.server).post(`/hooks/steadfast/${webhookKey}`).set("content-type", "application/json").send({});
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: "error", message: "Not found" });
  });

  // courierLegacyProxy and COURIER_LEGACY_PROXY stay: they now serve the legacy Pathao routes only
  it("5. no legacy Steadfast, Merchant CRUD or legacy return code remains in src or .env.sample", () => {
    const root = path.resolve(__dirname, "../..");
    const pattern = "SteadFastCourier|marchant\\.controller|merchant\\.api|curierReturn|COURIER_LEGACY_RETIRED|proxySteadfast";
    const hits = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (new RegExp(pattern).test(fs.readFileSync(full, "utf8"))) hits.push(path.relative(root, full));
      }
    };
    walk(path.join(root, "src"));
    if (new RegExp(pattern).test(fs.readFileSync(path.join(root, ".env.sample"), "utf8"))) hits.push(".env.sample");
    expect(hits).toEqual([]);
  });

  it("6. the Merchant model still loads and resolveMerchant falls back to it (no tenant context)", async () => {
    const doc = await runForTenant(tenant._id, () => Merchant.create({
      merchantID: "test-pathao-client", merchantSecret: "test-pathao-secret",
      baseURL: "https://api-hermes.pathao.com", serviceProvider: "pathao", store_id: 1,
    }));
    const found = await runAsPlatform(() => resolveMerchant("pathao", doc._id));
    expect(String(found._id)).toBe(String(doc._id));
  });
});
