const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");

const MISSING_ID = "64b0f0f0f0f0f0f0f0f0f0f0";
const GONE_MESSAGE = "This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.";

// After the legacy removal: the nine legacy Steadfast / Merchant / courier-return routes are 410
// placeholders for every store, with no switch left (COURIER_LEGACY_RETIRED is gone). The legacy
// Pathao routes stay: deprecated (Deprecation + Link on every answer, even a 401), never retired.
describe("legacy courier retirement (Steadfast 410, Pathao deprecated)", () => {
  const ctx = useIntegrationApp();
  let owner;

  beforeEach(async () => {
    const tenant = await tenantFactory.create({ slug: "oldshop" });
    owner = await createUserIn(tenant, { owner: true });
  });

  const asOwner = () => api(ctx.server, { token: tokenFor(owner), tenant: "oldshop" });
  const successor = (path) => `<${process.env.BASE_URL || "/api/v1"}${path}>; rel="successor-version"`;
  const expectDeprecated = (res, path) => {
    expect(res.headers.deprecation).toBe("true");
    expect(res.headers.link).toBe(successor(path));
  };

  // Every row has three entries: with two, it.each would hand the test `done` as the body
  const NINE = [
    ["post", "/courier/steadfast-create-order", { orderId: MISSING_ID }],
    ["post", "/courier/steadfast-bulk-create-orders", { orderIds: [MISSING_ID] }],
    ["post", "/merchant/create-merchant", { name: "M" }],
    ["get", "/merchant/get-all-merchants", undefined],
    ["get", `/merchant/get-merchant/${MISSING_ID}`, undefined],
    ["put", `/merchant/update-merchant/${MISSING_ID}`, { name: "M2" }],
    ["delete", `/merchant/delete-merchant/${MISSING_ID}`, undefined],
    ["post", "/courier-return/create-courier-return", { orderId: MISSING_ID }],
    ["get", "/courier-return/get-all-courier-returns", undefined],
  ];

  it.each(NINE)("%s %s: 410 LEGACY_RETIRED, whatever COURIER_LEGACY_RETIRED says", async (method, path, body) => {
    const saved = process.env.COURIER_LEGACY_RETIRED;
    try {
      for (const value of [undefined, "false", "true"]) {
        if (value === undefined) delete process.env.COURIER_LEGACY_RETIRED;
        else process.env.COURIER_LEGACY_RETIRED = value;
        const r = asOwner()[method](path);
        const res = await (body === undefined ? r : r.send(body));
        expect(res.status).toBe(410);
        expect(res.body).toMatchObject({ statusCode: 410, code: "LEGACY_RETIRED", message: GONE_MESSAGE });
      }
    } finally {
      if (saved === undefined) delete process.env.COURIER_LEGACY_RETIRED;
      else process.env.COURIER_LEGACY_RETIRED = saved;
    }
  });

  it("legacy Pathao routes are not retired and name their successor, also on a 401", async () => {
    const res = await asOwner().post("/courier/pathao-create-order").send({});
    expect(res.status).not.toBe(410);
    expect(res.status).not.toBe(404);
    expectDeprecated(res, "/shipments");

    const noToken = await request(ctx.server).post("/api/v1/courier/pathao-bulk-create-orders").set("x-tenant", "oldshop").send({});
    expect(noToken.status).toBe(401);
    expectDeprecated(noToken, "/shipments/bulk");

    const cities = await request(ctx.server).get("/api/v1/courier/cities").set("x-tenant", "oldshop");
    expect(cities.status).toBe(401);
    expectDeprecated(cities, "/courier-locations/pathao/cities");
  });
});
