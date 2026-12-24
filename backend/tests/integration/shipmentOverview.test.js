// Sprint 5 Task 11: the H19 overview, per-reason attention counts and GET /shipments/health
const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const query = require("../../src/service/couriers/shipmentQuery.service");
const { codSummary } = require("../../src/service/couriers/courierPayout.service");

const DAY = 24 * 3600000;
// Dhaka is UTC+6 with no DST: a Dhaka wall-clock time as an instant
const dhaka = (s) => new Date(`${s}+06:00`);
const FROM = "2030-03-01T00:00:00+06:00";
const TO = "2030-03-05T23:59:59.999+06:00";
let seq = 0;

describe("Task 11: overview, per-reason attention counts, health", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "ovshop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "otherovshop" });
  const get = (client, params = {}) => client.get("/shipments/overview").query({ from: FROM, to: TO, ...params });

  const make = async (status, over = {}, tenant = A) => {
    seq += 1;
    const doc = await runForTenant(tenant._id, () => Shipment.collection.insertOne({
      tenantId: tenant._id,
      order: new mongoose.Types.ObjectId(),
      provider: "steadfast",
      invoice: `OV-${seq}`,
      status,
      active: Shipment.isActiveStatus(status),
      consignmentId: String(8000 + seq),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "Road 5, Dhaka" },
      codAmount: 1000,
      createdAt: dhaka("2030-03-02T10:00:00"),
      updatedAt: dhaka("2030-03-02T10:00:00"),
      sync: {},
      ...over,
    }));
    return doc.insertedId;
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "ovshop" });
    B = await tenantFactory.create({ slug: "otherovshop" });
    for (const t of [A, B]) {
      await settings.updateSection(t._id, "steadfast", {
        enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
      });
    }
    settings.clearSettingsCache();
    ownerA = await createUserIn(A, { owner: true });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => nock.cleanAll());

  it("1. counts per status for shipments created in range; out of range excluded", async () => {
    await make("booked");
    await make("booked");
    await make("in_transit");
    await make("awaiting_approval");
    await make("delivered");
    await make("partially_delivered");
    await make("cancelled");
    await make("exception");
    await make("failed");
    await make("booked", { createdAt: dhaka("2030-03-10T10:00:00") });
    const res = await get(asA());
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toEqual({
      booked: 2, inTransit: 1, awaitingApproval: 1, delivered: 1, partiallyDelivered: 1, cancelled: 1, exception: 1, failed: 1,
    });
  });

  it("2. successRate and avgHoursToDeliver", async () => {
    const empty = await get(asA());
    expect(empty.body.data.successRate).toBeNull();
    expect(empty.body.data.avgHoursToDeliver).toBeNull();

    const bookedAt = dhaka("2030-03-02T08:00:00");
    // 31 h to deliver
    const sync = { finalAt: new Date(bookedAt.getTime() + 31 * 3600000) };
    await make("delivered", { bookedAt, sync });
    await make("delivered", { bookedAt, sync });
    await make("delivered", { bookedAt, sync });
    await make("partially_delivered", { bookedAt, sync });
    await make("cancelled", { bookedAt, sync });
    const res = await get(asA());
    expect(res.body.data.successRate).toBe(80);
    expect(res.body.data.avgHoursToDeliver).toBe(31);
  });

  it("3. cod equals codSummary for the same range; approval-pending COD is apart", async () => {
    await make("delivered", { codAmount: 700, codCollected: 700 });
    await make("awaiting_approval", { codAmount: 300 });
    await make("in_transit", { codAmount: 200 });
    const res = await get(asA());
    const expected = await inA(() => codSummary({ from: new Date(FROM), to: new Date(TO) }));
    const { counts, ...rest } = expected;
    expect(res.body.data.cod).toEqual(rest);
    expect(res.body.data.cod.awaitingApproval).toBe(300);
    expect(res.body.data.cod.delivered).toBe(700);
  });

  it("4. daily has every Dhaka day, zeros filled; 23:30 Dhaka lands on the Dhaka date", async () => {
    await make("booked", { bookedAt: dhaka("2030-03-02T23:30:00") }); // 17:30 UTC on the 2nd; Dhaka 2nd
    await make("booked", { bookedAt: dhaka("2030-03-03T00:10:00") }); // 18:10 UTC on the 2nd; Dhaka 3rd
    await make("delivered", { bookedAt: dhaka("2030-03-01T09:00:00"), sync: { finalAt: dhaka("2030-03-04T23:45:00") } });
    await make("cancelled", { bookedAt: dhaka("2030-03-01T09:00:00"), sync: { finalAt: dhaka("2030-03-05T01:00:00") } });
    const res = await get(asA());
    const daily = res.body.data.daily;
    expect(daily.map((d) => d.date)).toEqual(["2030-03-01", "2030-03-02", "2030-03-03", "2030-03-04", "2030-03-05"]);
    const by = Object.fromEntries(daily.map((d) => [d.date, d]));
    expect(by["2030-03-01"]).toEqual({ date: "2030-03-01", booked: 2, delivered: 0, cancelled: 0 });
    expect(by["2030-03-02"]).toEqual({ date: "2030-03-02", booked: 1, delivered: 0, cancelled: 0 });
    expect(by["2030-03-03"]).toEqual({ date: "2030-03-03", booked: 1, delivered: 0, cancelled: 0 });
    expect(by["2030-03-04"]).toEqual({ date: "2030-03-04", booked: 0, delivered: 1, cancelled: 0 });
    expect(by["2030-03-05"]).toEqual({ date: "2030-03-05", booked: 0, delivered: 0, cancelled: 1 });
  });

  it("5. recentDelivered: 5 rows, newest first, no phone or address", async () => {
    for (let i = 1; i <= 7; i += 1) {
      await make("delivered", { sync: { finalAt: dhaka(`2030-03-0${Math.min(i, 5)}T0${i}:00:00`) } });
    }
    const res = await get(asA());
    const rows = res.body.data.recentDelivered;
    expect(rows).toHaveLength(5);
    const times = rows.map((r) => new Date(r.finalAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(["codAmount", "finalAt", "id", "invoice", "recipientName"]);
      expect(r.recipientName).toBe("Rahim Uddin");
    }
    expect(JSON.stringify(res.body.data)).not.toMatch(/01712345678|Road 5/);
  });

  it("6. attentionByReason: first match wins, the sum equals attention", async () => {
    const old = new Date(Date.now() - 50 * DAY);
    await make("failed", { createdAt: old, active: true }); // failed arm and stale arm: once, under failed
    await make("exception");
    await make("in_transit", { createdAt: old, active: true }); // stale
    await make("booked"); // nothing
    const counts = await inA(() => query.countShipments());
    expect(counts.attention).toBe(3);
    expect(counts.attentionByReason).toEqual({
      failed: 1, stalled: 0, unknown: 0, exception: 1, "provider-cancel-request": 0, stale: 1,
    });
    expect(Object.values(counts.attentionByReason).reduce((a, b) => a + b, 0)).toBe(counts.attention);
    const res = await asA().get("/shipments/counts");
    expect(res.body.data.attentionByReason.failed).toBe(1);
    const ov = await get(asA());
    expect(ov.body.data.attention).toBe(3);
  });

  it("7. Joi: missing from is 400; a range over 366 days is 400; 366 days is fine", async () => {
    expectErrorEnvelope((await asA().get("/shipments/overview").query({ to: TO })).body, 400);
    const long = await asA().get("/shipments/overview").query({ from: "2029-01-01T00:00:00Z", to: "2030-03-01T00:00:00Z" });
    expectErrorEnvelope(long.body, 400);
    const backwards = await get(asA(), { from: TO, to: FROM });
    expectErrorEnvelope(backwards.body, 400);
    const ok = await asA().get("/shipments/overview").query({ from: "2029-03-01T00:00:00Z", to: "2030-03-01T00:00:00Z" });
    expect(ok.status).toBe(200);
  });

  it("8. /shipments/health for a view-only staff user: 200, no merchant permission, no Steadfast call", async () => {
    const viewer = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view"] } }));
    await inA(() => CourierIntegrationState.create({ provider: "steadfast", authStatus: "failed", pauseReason: "auth" }));
    const res = await asA(viewer).get("/shipments/health");
    expect(res.status).toBe(200);
    expect(res.body.data.health).toEqual(expect.objectContaining({ authStatus: "failed", pausedUntil: null, providerSuspended: null, alerts: [] }));
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp(TEST_KEYS.apiKey));
    expect(nock.pendingMocks()).toEqual([]);
    const nobody = tokenFor(await createUserIn(A, { grants: { "retail-sales": ["view"] } }));
    expectErrorEnvelope((await asA(nobody).get("/shipments/health")).body, 403);
    const overviewDenied = await get(asA(nobody));
    expectErrorEnvelope(overviewDenied.body, 403);
  });

  it("8b. flag off is 404", async () => {
    await settings.updateSection(A._id, "steadfast", { courierV2: false });
    settings.clearSettingsCache();
    expectErrorEnvelope((await asA().get("/shipments/health")).body, 404);
    expectErrorEnvelope((await get(asA())).body, 404);
    // the gate answers before validation: a bad query on a flag-off store is still 404
    expectErrorEnvelope((await asA().get("/shipments/overview")).body, 404);
  });

  it("9. /overview, /health and /returns are not captured by /:id", async () => {
    expect((await get(asA())).body.data).toHaveProperty("counts");
    expect((await asA().get("/shipments/health")).body.data).toHaveProperty("health");
    expect((await asA().get("/shipments/returns")).body.data).toHaveProperty("items");
  });

  it("10. tenant isolation: B's shipments never count in A", async () => {
    await make("delivered", { sync: { finalAt: dhaka("2030-03-03T10:00:00") } }, B);
    await make("failed", {}, B);
    const a = await get(asA());
    expect(a.body.data.counts.delivered).toBe(0);
    expect(a.body.data.attention).toBe(0);
    expect(a.body.data.recentDelivered).toEqual([]);
    const b = await get(asB());
    expect(b.body.data.counts.delivered).toBe(1);
    expect(b.body.data.attention).toBe(1);
  });
});
