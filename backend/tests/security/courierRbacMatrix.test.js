// Sprint 6 Task 17, cases 8-9: every courier route asks for exactly the permission the design
// names (security-design section 3, ADR-012), and a user holding that one permission (and no other)
// gets through while a user holding every other courier permission does not.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { setPlatformEnv, createPlatformUser } = require("../helpers/platform");
const { routeInventory } = require("../helpers/routeInventory");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const { courierQueue } = require("../../src/queues/courier.queue");
const { seedCanaryStore, routeSpecs, execute } = require("./canaries");

const ROUTE_SCOPE = /^\/api\/v1\/(courier|shipments|courier-finance|hooks\/steadfast|platform\/tenants\/:tenantId\/(courier|settings))/;

const D = "courier-delivery";
const R = "courier-return";
const M = "courier-merchant";

// "METHOD fullPath" -> [slug, action] for a store staff route, "platform" or "webhook" for the rest.
// Written out by hand on purpose: a route whose permission changes must change this table too.
const EXPECTED = {
  // Pathao (unchanged since before Sprint 1)
  "POST /api/v1/courier/pathao-create-order": [D, "add"],
  "POST /api/v1/courier/pathao-bulk-create-orders": [D, "add"],
  "GET /api/v1/courier/order-shortinfo/:id": [D, "view"],
  "GET /api/v1/courier/cities": [D, "view"],
  "GET /api/v1/courier/zone/:cityId": [D, "view"],
  "GET /api/v1/courier/areas/:zoneId": [D, "view"],
  // S1-S5: the seller's connection, owned by courier-merchant
  "GET /api/v1/courier/settings/:courier": [M, "view"],
  "PATCH /api/v1/courier/settings/:courier": [M, "edit"],
  "POST /api/v1/courier/settings/:courier/test": [M, "edit"],
  "GET /api/v1/courier/settings/:courier/stores": [M, "view"],
  "POST /api/v1/courier/settings/:courier/webhook-token": [M, "edit"],
  "GET /api/v1/courier/settings/:courier/logs": [M, "view"],
  // F1-F4: money, read with courier-delivery
  "GET /api/v1/courier-finance/steadfast/balance": [D, "view"],
  "GET /api/v1/courier-finance/steadfast/payouts": [D, "view"],
  "GET /api/v1/courier-finance/steadfast/payouts/:paymentId": [D, "view"],
  "GET /api/v1/courier-finance/cod-report": [D, "view"],
  "GET /api/v1/courier-locations/:provider/cities": [D, "view"],
  "GET /api/v1/courier-locations/:provider/cities/:cityId/zones": [D, "view"],
  "GET /api/v1/courier-locations/:provider/zones/:zoneId/areas": [D, "view"],
  // H1-H19
  "GET /api/v1/shipments/ready": [D, "view"],
  "POST /api/v1/shipments/preview": [D, "add"],
  "GET /api/v1/shipments/counts": [D, "view"],
  "GET /api/v1/shipments/attention": [D, "edit"],
  "GET /api/v1/shipments/overview": [D, "view"],
  "GET /api/v1/shipments/health": [D, "view"],
  "POST /api/v1/shipments/quote": [D, "add"],
  "GET /api/v1/shipments/couriers": [D, "view"],
  "GET /api/v1/shipments/couriers/:provider/stores": [D, "add"],
  "GET /api/v1/shipments/returns": [R, "view"],
  "GET /api/v1/shipments": [D, "view"],
  "POST /api/v1/shipments": [D, "add"],
  "POST /api/v1/shipments/bulk": [D, "add"],
  "GET /api/v1/shipments/batches/:batchId": [D, "view"],
  "POST /api/v1/shipments/batches/:batchId/retry-failed": [D, "add"],
  "GET /api/v1/shipments/by-order/:orderId": ["order", "view"],
  "GET /api/v1/shipments/:id": [D, "view"],
  "GET /api/v1/shipments/:id/events": [D, "view"],
  "POST /api/v1/shipments/:id/refresh": [D, "edit"],
  "POST /api/v1/shipments/:id/check": [D, "edit"],
  "POST /api/v1/shipments/:id/retry": [D, "add"],
  "POST /api/v1/shipments/:id/resolve": [D, "add"],
  "POST /api/v1/shipments/:id/cancel-request": [D, "edit"],
  "POST /api/v1/shipments/:id/return-request": [R, "add"],
  "POST /api/v1/shipments/:id/receive": [R, "edit"],
  // The webhook has no staff auth (token and signature); the platform routes use platformGuard
  "POST /api/v1/hooks/steadfast/:webhookKey": "webhook",
  "GET /api/v1/platform/tenants/:tenantId/courier/health": "platform",
  "GET /api/v1/platform/tenants/:tenantId/courier/logs": "platform",
  "GET /api/v1/platform/tenants/:tenantId/settings": "platform",
  "GET /api/v1/platform/tenants/:tenantId/settings/webhooks": "platform",
  "PATCH /api/v1/platform/tenants/:tenantId/settings/*": "platform",
};

// Every permission a courier user can hold. The "all but one" user holds these minus the route's own.
const ALL_PAIRS = [[D, "view"], [D, "add"], [D, "edit"], [R, "view"], [R, "add"], [R, "edit"], [M, "view"], [M, "edit"], ["order", "view"]];
const grantsOf = (pairs) => {
  const grants = {};
  for (const [slug, action] of pairs) (grants[slug] ||= []).push(action);
  return grants;
};

// The removed legacy routes (legacyGone.api.js) answer 410 to everyone: no staff permission to check
const SKIP = {
  "POST /api/v1/courier/steadfast-create-order": "410 placeholder, no auth",
  "POST /api/v1/courier/steadfast-bulk-create-orders": "410 placeholder, no auth",
  "POST /api/v1/courier-return/create-courier-return": "410 placeholder, no auth",
  "GET /api/v1/courier-return/get-all-courier-returns": "410 placeholder, no auth",
};
const key = (r) => `${r.method} ${r.fullPath}`;
const routes = routeInventory().filter((r) => ROUTE_SCOPE.test(r.fullPath) && !SKIP[key(r)]);

describe("courier RBAC matrix", () => {
  const ctx = useIntegrationApp({
    clearAfterEach: false,
    awaitIndexes: ["Shipment", "ShipmentEvent", "CourierIntegrationState", "CourierWebhookEvent", "CourierBatch", "CourierPayout", "CourierApiLog", "CourierReturn"],
  });
  let S;
  let specs;
  let operator;
  const withoutToken = new Map(); // "slug:action" -> token of a user holding every other permission
  const onlyToken = new Map(); // "slug:action" -> token of a user holding just this one
  const pairKey = ([slug, action]) => `${slug}:${action}`;

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    S = await seedCanaryStore(ctx, { slug: "rbacshop" });
    specs = routeSpecs(S);
    const pairs = [...new Set(Object.values(EXPECTED).filter(Array.isArray).map(pairKey))].map((k) => k.split(":"));
    for (const pair of pairs) {
      const rest = ALL_PAIRS.filter((p) => pairKey(p) !== pairKey(pair));
      withoutToken.set(pairKey(pair), tokenFor(await createUserIn(S.tenant, { grants: grantsOf(rest), raw: true })));
      onlyToken.set(pairKey(pair), tokenFor(await createUserIn(S.tenant, { grants: grantsOf([pair]), raw: true })));
    }
    setPlatformEnv();
    operator = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "superadmin" }))}` };
  });
  beforeEach(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    require("../../src/middleware/rateLimit.middleware").resetRateLimitCounters();
  });
  afterEach(() => nock.cleanAll());
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });

  it("8. EXPECTED names the permission each courier route reads from its chain, and no route is missing", () => {
    const seen = {};
    for (const route of routes) {
      const name = key(route);
      const expected = EXPECTED[name];
      expect({ route: name, listed: expected !== undefined }).toEqual({ route: name, listed: true });
      if (Array.isArray(expected)) {
        expect({ route: name, auth: route.auth, permission: route.permission }).toEqual({ route: name, auth: "staff", permission: expected });
      } else {
        expect({ route: name, auth: route.auth }).toEqual({ route: name, auth: expected });
      }
      seen[name] = true;
    }
    // ... and nothing in the table is stale
    expect(Object.keys(EXPECTED).filter((name) => !seen[name])).toEqual([]);
  });

  describe("9. a user without the route's permission is refused; a user with only that one gets through", () => {
    const staffRoutes = routes.filter((r) => Array.isArray(EXPECTED[key(r)]));

    it.each(staffRoutes.map((r) => [key(r), r]))("%s", async (name, route) => {
      const pair = EXPECTED[name];
      const spec = specs[name];
      const denied = await execute(ctx.server, route, S, spec, { token: withoutToken.get(pairKey(pair)) });
      expect({ route: name, role: "all but one", status: denied.status }).toEqual({ route: name, role: "all but one", status: 403 });

      const allowed = await execute(ctx.server, route, S, spec, { token: onlyToken.get(pairKey(pair)) });
      expect([401, 403]).not.toContain(allowed.status);

      // No token at all is a 401, never a data answer
      const anonymous = await execute(ctx.server, route, S, spec, {});
      expect({ route: name, role: "anonymous", status: anonymous.status }).toEqual({ route: name, role: "anonymous", status: 401 });
    });

    it.each(routes.filter((r) => EXPECTED[key(r)] === "platform").map((r) => [key(r), r]))("%s", async (name, route) => {
      const spec = specs[name];
      for (const headers of [{ Authorization: `Bearer ${S.token}` }, {}]) {
        const res = await execute(ctx.server, route, S, spec, { headers });
        expect([401, 403]).toContain(res.status);
      }
      const res = await execute(ctx.server, route, S, spec, { headers: operator });
      expect([401, 403]).not.toContain(res.status);
    });

    it("POST /api/v1/hooks/steadfast/:webhookKey is 401 without the store's Bearer, whoever the caller is", async () => {
      const route = routes.find((r) => EXPECTED[key(r)] === "webhook");
      const spec = specs[key(route)];
      for (const bearer of ["not-the-token", S.token, ""]) {
        const res = await execute(ctx.server, route, S, spec, { bearer });
        expect({ bearer: bearer ? "set" : "empty", status: res.status }).toEqual({ bearer: bearer ? "set" : "empty", status: 401 });
      }
      const ok = await execute(ctx.server, route, S, spec, {});
      expect(ok.status).toBe(200);
    });
  });
});
