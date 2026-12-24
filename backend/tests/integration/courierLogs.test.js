// Sprint 5 Task 12: S5 integration logs (seller) and P1 / P2 (platform operators)
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { setPlatformEnv, createPlatformUser } = require("../helpers/platform");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Role = require("../../src/models/role.model");
const Shipment = require("../../src/models/shipment.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { recordCall } = require("../../src/service/couriers/courierApiLog.service");
const { maskBody } = require("../../src/service/couriers/courierLogs.service");

let seq = 0;
const SECRET_VALUES = [TEST_KEYS.apiKey, TEST_KEYS.secretKey, "Bearer hook-token-secret", "sig-secret-value"];

describe("Task 12: integration logs, platform courier health and logs", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let viewerA;
  let deliveryA;
  let superadminA;
  let platformAuth;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = (user = ownerA) => api(ctx.server, { token: tokenFor(user), tenant: "couriershop" });
  const LOGS = "/courier/settings/steadfast/logs";
  const platformGet = (tenant, suffix, headers = platformAuth) =>
    api(ctx.server).get(`/api/v1/platform/tenants/${tenant._id || tenant}/courier/${suffix}`).set(headers);

  const connect = async (tenant, courierV2 = true) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2,
    });
    settings.clearSettingsCache();
  };
  const makeShipment = async (tenant = A, over = {}) => {
    seq += 1;
    const doc = await runForTenant(tenant._id, () => Shipment.create({
      order: new mongoose.Types.ObjectId(), provider: "steadfast", invoice: `INV-${seq}`, status: "booked", active: true,
      consignmentId: String(9000 + seq), recipient: { name: "Rahim", phone: "01712345678", address: "Dhaka" }, codAmount: 500, ...over,
    }));
    return doc;
  };
  const apiLog = (tenant, over = {}, shipmentId = null) => runForTenant(tenant._id, () => recordCall({
    provider: "steadfast", operation: "createOrder", method: "POST", path: "/create_order", httpStatus: 200, ok: true,
    durationMs: 120, errorCode: null, attempt: 1,
    params: null, request: { invoice: "X", recipient_phone: "01712345678", "Api-Key": TEST_KEYS.apiKey, "Secret-Key": TEST_KEYS.secretKey },
    response: { status: 200, message: "ok" }, ...over,
  }, { shipmentId }));
  const hook = (tenant, over = {}) => {
    seq += 1;
    return runForTenant(tenant._id, () => CourierWebhookEvent.create({
      provider: "steadfast", dedupeKey: `k-${seq}-${Math.random()}`, authOk: true, signatureOk: true, result: "applied",
      headers: { "user-agent": "sf" },
      body: { notification_type: "consignment_update", invoice: "SL-1A2B3C4D", changed: ["cus_address"], values: { cus_address: "House 4, Road 2" }, cus_address: "House 4, Road 2", phone: "01711111111", consignment_id: 5 },
      parsed: { notificationType: "consignment_update", consignmentId: "5", invoice: "SL-1", status: null, updatedAt: new Date() },
      ...over,
    }));
  };

  beforeAll(() => { jest.setTimeout(30000); });
  beforeEach(async () => {
    setPlatformEnv();
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true });
    viewerA = await createUserIn(A, { grants: { "courier-merchant": ["view"] } });
    deliveryA = await createUserIn(A, { grants: { "courier-delivery": ["view"] } });
    const saRole = await runForTenant(A._id, () => Role.collection.insertOne({
      tenantId: A._id, name: "superadmin", slug: "superadmin", isActive: true, permissions: [], createdAt: new Date(), updatedAt: new Date(),
    }));
    superadminA = await createUserIn(A, { roles: [saRole.insertedId] });
    platformAuth = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "support" }))}` };
    await Promise.all([Shipment.init(), CourierApiLog.init(), CourierWebhookEvent.init(), CourierIntegrationState.init()]);
  });

  describe("maskBody", () => {
    it("masks personal keys at any depth and every value under values, on a copy", () => {
      const input = { Name: "A", nested: [{ email: "a@b.c", ok: 1 }], values: { cus_address: "x", note: "y" }, keep: "k" };
      const out = maskBody(input);
      expect(out).toEqual({ Name: "<redacted>", nested: [{ email: "<redacted>", ok: 1 }], values: { cus_address: "<redacted>", note: "<redacted>" }, keep: "k" });
      expect(input.nested[0].email).toBe("a@b.c");
      expect(maskBody(null)).toBeNull();
    });
  });

  describe("S5 api logs", () => {
    it("1. lists newest first with the contract fields, filters, pages without overlap, never serves a key", async () => {
      const s1 = await makeShipment();
      const s2 = await makeShipment();
      for (let i = 0; i < 5; i += 1) await apiLog(A, { operation: `op${i}` }, i < 2 ? s1._id : s2._id);
      await apiLog(A, { operation: "bad", ok: false, httpStatus: 401, errorCode: "FINALIZE_FAILED" }, s2._id);

      const res = await asA().get(`${LOGS}?type=api`).expect(200);
      const { items, nextCursor } = res.body.data;
      expect(nextCursor).toBeNull();
      expect(items.map((i) => i.operation)).toEqual(["bad", "op4", "op3", "op2", "op1", "op0"]);
      expect(Object.keys(items[1]).sort()).toEqual(
        ["createdAt", "durationMs", "errorCode", "httpStatus", "id", "invoice", "method", "ok", "operation", "path", "request", "response", "shipmentId"],
      );
      expect(items[1].invoice).toBe(s2.invoice);
      for (const secret of SECRET_VALUES) expect(JSON.stringify(res.body)).not.toContain(secret);

      const failed = await asA().get(`${LOGS}?ok=false`).expect(200);
      expect(failed.body.data.items.map((i) => i.operation)).toEqual(["bad"]);
      const one = await asA().get(`${LOGS}?shipmentId=${s1._id}`).expect(200);
      expect(one.body.data.items.map((i) => i.operation)).toEqual(["op1", "op0"]);

      const first = await asA().get(`${LOGS}?limit=4`).expect(200);
      expect(first.body.data.nextCursor).toBeTruthy();
      const second = await asA().get(`${LOGS}?limit=4&cursor=${first.body.data.nextCursor}`).expect(200);
      const ids = [...first.body.data.items, ...second.body.data.items].map((i) => i.id);
      expect(new Set(ids).size).toBe(6);
      expect(second.body.data.nextCursor).toBeNull();
    });

    it("1b. serves personal data in api bodies masked", async () => {
      await apiLog(A, { request: { recipient_name: "Rahim Uddin", recipient_address: "House 4", invoice: "I1" } });
      const res = await asA().get(LOGS).expect(200);
      expect(res.body.data.items[0].request).toEqual({ params: null, body: { recipient_name: "<redacted>", recipient_address: "<redacted>", invoice: "I1" } });
    });

    it("3. internal error codes show as COURIER_UNAVAILABLE", async () => {
      await apiLog(A, { ok: false, errorCode: "FINALIZE_FAILED" });
      await apiLog(A, { ok: false, errorCode: "COURIER_NOT_FOUND" });
      await apiLog(A, { ok: false, errorCode: "COURIER_AUTH_FAILED" });
      const codes = (await asA().get(LOGS).expect(200)).body.data.items.map((i) => i.errorCode);
      expect(codes).toEqual(["COURIER_AUTH_FAILED", "COURIER_UNAVAILABLE", "COURIER_UNAVAILABLE"]);
    });
  });

  describe("S5 webhook logs", () => {
    it("2. owner and superadmin get a masked body; a viewer gets null; delivery-only is 403", async () => {
      await hook(A);
      for (const who of [ownerA, superadminA]) {
        const res = await asA(who).get(`${LOGS}?type=webhook`).expect(200);
        const [row] = res.body.data.items;
        expect(Object.keys(row).sort()).toEqual(["authOk", "body", "id", "parsed", "receivedAt", "result", "shipmentId", "signatureOk"]);
        expect(row.body.values.cus_address).toBe("<redacted>");
        expect(row.body.cus_address).toBe("<redacted>");
        expect(row.body.phone).toBe("<redacted>");
        expect(row.body.invoice).toBe("SL-1A2B3C4D");
        expect(row.parsed).toMatchObject({ notificationType: "consignment_update", consignmentId: "5", invoice: "SL-1" });
        expect(JSON.stringify(res.body)).not.toContain("House 4");
      }
      const viewer = await asA(viewerA).get(`${LOGS}?type=webhook`).expect(200);
      expect(viewer.body.data.items[0].body).toBeNull();
      expect(viewer.body.data.items[0].result).toBe("applied");
      const denied = await asA(deliveryA).get(`${LOGS}?type=webhook`).expect(403);
      expectErrorEnvelope(denied.body, 403);
    });

    it("2b. ok filters on authOk, shipmentId filters, headers are never served", async () => {
      const s = await makeShipment();
      await hook(A, { authOk: false, signatureOk: null, result: "unauthorized", body: null });
      await hook(A, { shipment: s._id });
      const bad = await asA().get(`${LOGS}?type=webhook&ok=false`).expect(200);
      expect(bad.body.data.items).toHaveLength(1);
      expect(bad.body.data.items[0]).toMatchObject({ authOk: false, result: "unauthorized", body: null });
      const byShipment = await asA().get(`${LOGS}?type=webhook&shipmentId=${s._id}`).expect(200);
      expect(byShipment.body.data.items).toHaveLength(1);
      expect(JSON.stringify(bad.body)).not.toMatch(/user-agent|headers/);
    });
  });

  describe("isolation and gating", () => {
    it("4. flag off is 404 and another store's rows never appear", async () => {
      await apiLog(B, { operation: "bs-op" });
      await hook(B);
      await apiLog(A, { operation: "mine" });
      const res = await asA().get(LOGS).expect(200);
      expect(res.body.data.items.map((i) => i.operation)).toEqual(["mine"]);
      expect((await asA().get(`${LOGS}?type=webhook`).expect(200)).body.data.items).toHaveLength(0);

      await connect(A, false);
      expectErrorEnvelope((await asA().get(LOGS).expect(404)).body, 404);
    });

    it("401 without a token", async () => {
      await api(ctx.server, { tenant: "couriershop" }).get(LOGS).expect(401);
    });
  });

  describe("P1 courier health", () => {
    it("5. returns the health shape, rejected24h and counts for the tenant", async () => {
      const now = new Date();
      await runForTenant(A._id, () => CourierIntegrationState.create({
        provider: "steadfast", authStatus: "ok", lastWebhookAt: now, lastSignedWebhookAt: now, alerts: [{ code: "WEBHOOK_UNSIGNED", at: now }],
      }));
      await hook(A, { authOk: false, result: "unauthorized", body: null });
      await hook(A, { authOk: false, result: "unauthorized", body: null });
      await hook(A, { authOk: false, result: "unauthorized", body: null, receivedAt: new Date(now.getTime() - 30 * 3600 * 1000) });
      await hook(A);
      await makeShipment(A, { status: "failed", active: false });
      await makeShipment(A, { status: "unknown_booking" });
      const polled = new Date(now.getTime() - 5 * 60000);
      await makeShipment(A, { sync: { lastPolledAt: polled } });
      await makeShipment(B);
      await runForTenant(B._id, () => CourierIntegrationState.create({ provider: "steadfast", authStatus: "failed" }));

      const res = await platformGet(A, "health").expect(200);
      const data = res.body.data;
      expect(data.health).toMatchObject({ authStatus: "ok", providerSuspended: null, alerts: [{ code: "WEBHOOK_UNSIGNED" }] });
      expect(data.webhook).toMatchObject({ rejected24h: 2 });
      expect(new Date(data.webhook.lastSignedWebhookAt).getTime()).toBe(now.getTime());
      expect(data.counts).toEqual({ active: 2, attention: 1, unknownBooking: 1 });
      expect(new Date(data.lastPollAt).getTime()).toBe(polled.getTime());
      expect(data).toMatchObject({ courierV2: true, enabled: true });
      expect(JSON.stringify(res.body)).not.toContain(TEST_KEYS.apiKey);

      const other = await platformGet(B, "health").expect(200);
      expect(other.body.data.health.authStatus).toBe("failed");
      expect(other.body.data.counts.active).toBe(1);
    });

    it("5b. unknown tenant 404, bad id 400, no token 401, a store token 401", async () => {
      await platformGet(new mongoose.Types.ObjectId(), "health").expect(404);
      await platformGet("nope", "health").expect(400);
      await api(ctx.server).get(`/api/v1/platform/tenants/${A._id}/courier/health`).expect(401);
      await api(ctx.server).get(`/api/v1/platform/tenants/${A._id}/courier/logs`).expect(401);
      await platformGet(A, "health", { Authorization: `Bearer ${tokenFor(ownerA)}` }).expect(401);
      await platformGet(A, "logs", { Authorization: `Bearer ${tokenFor(ownerA)}` }).expect(401);
    });

    it("5c. a never-connected tenant reads as defaults", async () => {
      const C = await tenantFactory.create({ slug: "bareshop" });
      const res = await platformGet(C, "health").expect(200);
      expect(res.body.data).toMatchObject({
        health: { authStatus: "unknown" }, courierV2: false, enabled: false, lastPollAt: null,
        counts: { active: 0, attention: 0, unknownBooking: 0 }, webhook: { rejected24h: 0 },
      });
    });
  });

  describe("P2 platform logs", () => {
    it("6. same item shape, body masked for operators, scoped to the named tenant", async () => {
      await hook(A);
      await hook(B);
      await apiLog(A, { operation: "a-op" });
      await apiLog(B, { operation: "b-op" });
      const wh = await platformGet(A, "logs?type=webhook").expect(200);
      expect(wh.body.data.items).toHaveLength(1);
      expect(wh.body.data.items[0].body.values.cus_address).toBe("<redacted>");
      expect(wh.body.data.items[0].body.phone).toBe("<redacted>");
      expect(JSON.stringify(wh.body)).not.toContain("House 4");
      const calls = await platformGet(A, "logs").expect(200);
      expect(calls.body.data.items.map((i) => i.operation)).toEqual(["a-op"]);
      const s5 = await asA().get(LOGS).expect(200);
      expect(Object.keys(calls.body.data.items[0]).sort()).toEqual(Object.keys(s5.body.data.items[0]).sort());
      await platformGet(new mongoose.Types.ObjectId(), "logs").expect(404);
      await platformGet(A, "logs?type=x").expect(400);
    });
  });

  describe("7. validation", () => {
    it("rejects a bad type, limit and cursor", async () => {
      await asA().get(`${LOGS}?type=x`).expect(400);
      await asA().get(`${LOGS}?limit=101`).expect(400);
      await asA().get(`${LOGS}?limit=0`).expect(400);
      await asA().get(`${LOGS}?cursor=zzz`).expect(400);
      await asA().get(`${LOGS}?shipmentId=zzz`).expect(400);
      await asA().get(`${LOGS}?ok=maybe`).expect(400);
      await asA().get(`${LOGS}?bogus=1`).expect(400);
      await platformGet(A, "logs?limit=101").expect(400);
    });
  });
});
