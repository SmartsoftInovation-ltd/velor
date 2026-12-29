const nock = require("nock");
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { webhookHeaders } = require("../helpers/webhook");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Merchant = require("../../src/models/marchant.model");
const CourierReturn = require("../../src/models/courierReturn.model");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");

const FLAG_OFF_STEADFAST = "https://steadfast.tenant.example/api/v1";
const V2_ORIGIN = new URL(TEST_BASE_URL).origin;
const MISSING_ID = "64b0f0f0f0f0f0f0f0f0f0f0";
const GONE_MESSAGE = "This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.";

// FR-MG-2 / FR-MG-3: the nine legacy routes announce their successor on every answer, and one env
// switch (read per request) turns them into 410s. The legacy webhook and Pathao are never gated.
describe("legacy courier retirement (Deprecation headers and the 410 gate)", () => {
  const ctx = useIntegrationApp();
  const saved = process.env.COURIER_LEGACY_RETIRED;
  let flagOff;
  let v2;
  let ownerOff;
  let ownerV2;
  let steadfastCalls;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    flagOff = await tenantFactory.create({ slug: "oldshop" });
    v2 = await tenantFactory.create({ slug: "newshop" });
    ownerOff = await createUserIn(flagOff, { owner: true });
    ownerV2 = await createUserIn(v2, { owner: true });
    await settings.updateSection(flagOff._id, "steadfast", {
      enabled: true, baseUrl: FLAG_OFF_STEADFAST, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, webhookToken: "test-webhook-token",
    });
    await settings.updateSection(v2._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    steadfastCalls = 0;
    for (const origin of [new URL(FLAG_OFF_STEADFAST).origin, V2_ORIGIN]) {
      nock(origin).persist().post(/.*/).reply(() => {
        steadfastCalls += 1;
        return [200, { status: 200, consignment: { tracking_code: "SF1", status: "in_review" } }];
      });
    }
  });
  afterEach(() => {
    nock.cleanAll();
    if (saved === undefined) delete process.env.COURIER_LEGACY_RETIRED;
    else process.env.COURIER_LEGACY_RETIRED = saved;
  });

  const as = (t, owner) => api(ctx.server, { token: tokenFor(owner), tenant: t });
  const asOff = () => as("oldshop", ownerOff);
  const asV2 = () => as("newshop", ownerV2);

  const successor = (path) => `<${process.env.BASE_URL || "/api/v1"}${path}>; rel="successor-version"`;
  const expectHeaders = (res, path) => {
    expect(res.headers.deprecation).toBe("true");
    expect(res.headers.link).toBe(successor(path));
  };
  const orderIn = (t) => runForTenant(t._id, () => Order.create({
    items: [{ name: "T-Shirt", quantity: 1 }], totalAmount: 100, finalAmount: 100, paymentMethod: "cod", orderStatus: "Confirmed",
    invoiceId: "INV-RET1", shippingInfo: { fullName: "Rahim", phone: "01712345678", address: "Dhaka" },
  }));

  // The nine routes: [label, method, path, body, successor]
  const NINE = [
    ["steadfast-create-order", "post", "/courier/steadfast-create-order", { orderId: MISSING_ID }, "/shipments"],
    ["steadfast-bulk-create-orders", "post", "/courier/steadfast-bulk-create-orders", { orderIds: [MISSING_ID] }, "/shipments/bulk"],
    ["create-merchant", "post", "/merchant/create-merchant", { name: "M" }, "/courier/settings/steadfast"],
    ["get-all-merchants", "get", "/merchant/get-all-merchants", undefined, "/courier/settings/steadfast"],
    ["get-merchant", "get", `/merchant/get-merchant/${MISSING_ID}`, undefined, "/courier/settings/steadfast"],
    ["update-merchant", "put", `/merchant/update-merchant/${MISSING_ID}`, { name: "M2" }, "/courier/settings/steadfast"],
    ["delete-merchant", "delete", `/merchant/delete-merchant/${MISSING_ID}`, undefined, "/courier/settings/steadfast"],
    ["create-courier-return", "post", "/courier-return/create-courier-return", { orderId: MISSING_ID }, "/shipments/returns"],
    ["get-all-courier-returns", "get", "/courier-return/get-all-courier-returns", undefined, "/shipments/returns"],
  ];
  const call = (client, method, path, body) => {
    const r = client[method](path);
    return body === undefined ? r : r.send(body);
  };

  describe("switch off", () => {
    it("flag-off store: the legacy handler still runs and the answer carries both headers (also on 401 and 404)", async () => {
      const order = await orderIn(flagOff);
      const res = await asOff().post("/courier/steadfast-create-order").send({ orderId: String(order._id) });
      expect(steadfastCalls).toBe(1);
      expectHeaders(res, "/shipments");

      const noToken = await request(ctx.server).post("/api/v1/courier/steadfast-create-order").set("x-tenant", "oldshop").send({});
      expect(noToken.status).toBe(401);
      expectHeaders(noToken, "/shipments");

      const notFound = await asOff().get(`/merchant/get-merchant/${MISSING_ID}`);
      expect(notFound.status).toBe(404);
      expect(notFound.body.message).toBe("Merchant not found");
      expectHeaders(notFound, "/courier/settings/steadfast");
    });

    it("v2 store: the proxy answers as before with exactly one Deprecation header", async () => {
      const res = await asV2().post("/courier/steadfast-create-order").send({ orderId: "not-an-id" });
      expect(res.status).toBe(400);
      expectHeaders(res, "/shipments");
      expect(String(res.headers.deprecation).split(",")).toHaveLength(1);
    });

    it.each(NINE.slice(2))("%s carries the headers with its successor", async (_n, method, path, body, succ) => {
      const res = await call(asOff(), method, path, body);
      expect(res.status).not.toBe(410);
      expectHeaders(res, succ);
    });

    it("get-all-merchants still lists", async () => {
      await runForTenant(flagOff._id, () => Merchant.create({ merchantID: "m-1", merchantSecret: "test-secret-key", baseURL: "https://steadfast.tenant.example", serviceProvider: "steadfast" }));
      const res = await asOff().get("/merchant/get-all-merchants");
      expect(res.status).toBe(200);
      expectHeaders(res, "/courier/settings/steadfast");
    });
  });

  describe("COURIER_LEGACY_RETIRED=true", () => {
    beforeEach(() => {
      process.env.COURIER_LEGACY_RETIRED = "true";
    });

    const merchants = (t) => runForTenant(t._id, () => Merchant.countDocuments({}));
    const returns = (t) => runForTenant(t._id, () => CourierReturn.countDocuments({}));

    for (const [label, method, path, body, succ] of NINE) {
      it(`${label}: 410 LEGACY_RETIRED for a flag-off store and a v2 store, nothing written`, async () => {
        const before = [await merchants(flagOff), await merchants(v2), await returns(flagOff), await returns(v2)];
        for (const client of [asOff(), asV2()]) {
          const res = await call(client, method, path, body);
          expect(res.status).toBe(410);
          expect(res.body).toMatchObject({ statusCode: 410, code: "LEGACY_RETIRED", message: GONE_MESSAGE });
          expectHeaders(res, succ);
        }
        expect(steadfastCalls).toBe(0);
        expect([await merchants(flagOff), await merchants(v2), await returns(flagOff), await returns(v2)]).toEqual(before);
      });
    }

    it("the legacy Steadfast webhook is not gated, and Pathao is untouched", async () => {
      await runForTenant(flagOff._id, () => Order.create({
        invoiceId: "INV-1", totalAmount: 100, finalAmount: 100, paymentMethod: "cod", courier: { trackingId: "C1" },
      }));
      const raw = JSON.stringify({ invoice: "INV-1", status: "delivered", tracking_code: "SF1" });
      const hook = await request(ctx.server)
        .post(`/api/v1/hooks/steadfast/${flagOff.webhookKey}`)
        .set({ ...webhookHeaders(raw), authorization: "Bearer test-webhook-token" })
        .send(raw);
      expect(hook.status).toBe(200);
      expect(hook.headers.deprecation).toBeUndefined();

      const pathao = await asOff().post("/courier/pathao-create-order").send({});
      // Pathao's legacy routes are deprecated (Pathao Sprint 3 Task 15) but never retired here
      expect(pathao.status).not.toBe(410);
      expect(pathao.headers.deprecation).toBe("true");
    });

    it("unsetting the env restores normal answers on the next request, no restart", async () => {
      expect((await asOff().get("/merchant/get-all-merchants")).status).toBe(410);
      delete process.env.COURIER_LEGACY_RETIRED;
      const res = await asOff().get("/merchant/get-all-merchants");
      expect(res.status).toBe(200);
      expectHeaders(res, "/courier/settings/steadfast");
      process.env.COURIER_LEGACY_RETIRED = "true";
      expect((await asOff().get("/merchant/get-all-merchants")).status).toBe(410);
    });
  });
});
