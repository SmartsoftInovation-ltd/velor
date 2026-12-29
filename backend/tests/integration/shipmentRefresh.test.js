const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture, statusFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const sync = require("../../src/service/couriers/shipmentSync.service");
const { cache } = require("../../src/config/redis.config");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
const INVOICE = "SL-1A2B3C4D";
const STATUS = "/api/v1/status_by_cid/1424107";
const TRACKINGS = `/api/v1/trackings_by_invoice/${INVOICE}`;
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};

const fixtureOrder = (over = {}) => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: INVOICE,
  shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
  ...over,
});

describe("POST /shipments/:id/refresh (H12)", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  let publishSpy;
  const spies = [];
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const events = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, ...(type ? { type } : {}) }).sort({ _id: 1 }).lean());
  const apiLogs = () => inA(() => CourierApiLog.countDocuments({}));
  const updates = () => publishSpy.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.SHIPMENT_UPDATED);

  const connect = async (tenant, extra = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true, ...extra,
    });
    settings.clearSettingsCache();
  };
  const bookOk = async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.success"));
    const res = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(res.status).toBe(201);
    return { order, id: res.body.data.id };
  };
  const answer = (status = "pending", { tracking = "trackings" } = {}) => {
    nock(ORIGIN).get(STATUS).once().reply(200, statusFixture(status).body);
    nock(ORIGIN).get(TRACKINGS).once().reply(...reply(tracking));
  };
  const refresh = (id, as = asA()) => as.post(`/shipments/${id}/refresh`).send({});
  // Frees both claims a refresh takes: the Redis slot and the shared sync.lastPolledAt claim (F8)
  const clearSlot = async (id) => {
    await testRedis().del(sync.refreshKey(A._id, id));
    await inA(() => Shipment.updateOne({ _id: id }, { $set: { "sync.lastPolledAt": null } }));
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    await testRedis().flushdb();
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    publishSpy = jest.spyOn(courierEvents, "publish");
    spies.push(publishSpy);
    console.warn.mockClear?.();
  });
  afterEach(() => {
    nock.cleanAll();
    spies.splice(0).forEach((x) => x.mockRestore());
  });

  it("1. status and tracking: in_transit, one status event, one tracking event, one publish, orderStatus unchanged", async () => {
    const { order, id } = await bookOk();
    publishSpy.mockClear();
    answer("pending");
    const res = await refresh(id);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Shipment refreshed");
    expect(res.body.data.shipment).toMatchObject({ id, status: "in_transit", providerStatus: "pending" });
    expect(res.body.data.eventsAdded).toBe(1);

    const doc = await load(id);
    expect(doc).toMatchObject({ status: "in_transit", providerStatus: "pending", active: true });
    expect(res.body.data.trackingFetchedAt).toBe(doc.sync.trackingFetchedAt.toISOString());
    expect(doc.sync.lastPolledAt).toBeInstanceOf(Date);
    expect(doc.sync.nextPollAt.getTime()).toBeGreaterThan(Date.now() + 50000);

    const status = await events(id, "status");
    expect(status).toHaveLength(1);
    expect(status[0]).toMatchObject({ source: "poll", status: "in_transit", providerStatus: "pending", text: "Steadfast status: pending" });
    expect(status[0].actor).toMatchObject({ name: "Owner A" });
    expect(String(status[0].actor.userId)).toBe(String(ownerA._id));

    const tracking = await events(id, "tracking");
    expect(tracking).toHaveLength(1);
    expect(tracking[0]).toMatchObject({ source: "tracking", text: "Consignment created by Sender(API)." });
    expect(tracking[0].dedupeKey).toBe(`tracking:${tracking[0].externalId}`);

    const o = await inA(() => Order.findById(order._id).lean());
    expect(o.courier.status).toBe("in_transit");
    expect(o.orderStatus).toBe("Confirmed");
    expect(updates()).toHaveLength(1);
  });

  it("2. a second refresh within 60 s is a 429 with no HTTP; after the key is gone a repeat adds no duplicate row", async () => {
    const { id } = await bookOk();
    answer("pending");
    expect((await refresh(id)).status).toBe(200);
    const logs = await apiLogs();

    const res = await refresh(id);
    expect(res.status).toBe(429);
    expectErrorEnvelope(res.body, 429);
    expect(res.body.code).toBe("REFRESH_TOO_SOON");
    const ahead = new Date(res.body.data.retryAt).getTime() - Date.now();
    expect(ahead).toBeGreaterThan(40000);
    expect(ahead).toBeLessThanOrEqual(60500);
    expect(await apiLogs()).toBe(logs);
    expect(await testRedis().pttl(sync.refreshKey(A._id, id))).toBeGreaterThan(0);

    await clearSlot(id);
    answer("pending");
    const again = await refresh(id);
    expect(again.status).toBe(200);
    expect(again.body.data.eventsAdded).toBe(0);
    expect(await events(id, "tracking")).toHaveLength(1);
    expect(await events(id, "status")).toHaveLength(1);
  });

  it("3. Redis down: the refresh proceeds (fail open) with one fixed warning", async () => {
    const { id } = await bookOk();
    spies.push(jest.spyOn(cache, "set").mockRejectedValue(new Error("redis down password=hunter2")));
    answer("pending");
    const res = await refresh(id);
    expect(res.status).toBe(200);
    const lines = console.warn.mock.calls.map((a) => a.map(String).join(" ")).filter((l) => l.includes("[Courier:refresh]"));
    expect(lines).toEqual(["[Courier:refresh] redis unavailable"]);
    expect(JSON.stringify(console.warn.mock.calls)).not.toContain("hunter2");
  });

  it("4. no regression: a delivered shipment answered pending stays delivered, tracking is still stored", async () => {
    const { id } = await bookOk();
    await inA(() => Shipment.updateOne({ _id: id }, { $set: { status: "delivered", providerStatus: "delivered" } }));
    answer("pending");
    const res = await refresh(id);
    expect(res.status).toBe(200);
    expect(res.body.data.shipment.status).toBe("delivered");
    expect(await events(id, "status")).toHaveLength(0);
    expect(await events(id, "tracking")).toHaveLength(1);
    expect(await load(id)).toMatchObject({ status: "delivered", providerStatus: "delivered" });
  });

  it("5. delivered_approval_pending is stored as awaiting_approval and orderStatus is untouched", async () => {
    const { order, id } = await bookOk();
    answer("delivered_approval_pending");
    const res = await refresh(id);
    expect(res.status).toBe(200);
    expect(res.body.data.shipment.status).toBe("awaiting_approval");
    const o = await inA(() => Order.findById(order._id).lean());
    expect(o.orderStatus).toBe("Confirmed");
    expect(o.courier.status).toBe("awaiting_approval");
  });

  it("6. a parcel that is not booked yet answers 422 NOT_REFRESHABLE with no HTTP", async () => {
    const make = async (status, over = {}) => {
      const order = await inA(() => Order.create(fixtureOrder()));
      return inA(() => Shipment.create({
        order: order._id, provider: "steadfast", invoice: `INV-${new mongoose.Types.ObjectId()}`, status,
        active: Shipment.isActiveStatus(status), recipient: { name: "R", phone: "01712345678", address: "Dhaka" },
        codAmount: 100, ...over,
      }));
    };
    const rows = [
      await make("booking"), await make("unknown_booking"), await make("failed"),
      await make("booked", { consignmentId: null }),
      await make("booked", { consignmentId: "77", active: false }),
    ];
    for (const s of rows) {
      const res = await refresh(String(s._id));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
      expect(res.body.data.reasons[0]).toMatchObject({ code: "NOT_REFRESHABLE" });
    }
    expect(await apiLogs()).toBe(0);
  });

  it("7. Steadfast 503 on status: 502 COURIER_UNAVAILABLE and the shipment is unchanged; a paused store has no HTTP", async () => {
    const { id } = await bookOk();
    const before = await load(id);
    nock(ORIGIN).get(STATUS).times(3).reply(503, { message: "down" });
    const res = await refresh(id);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("COURIER_UNAVAILABLE");
    const after = await load(id);
    expect(after.status).toBe(before.status);
    expect(after.providerStatus).toBe(before.providerStatus);
    expect(after.sync.lastPolledAt ?? null).toBeNull();
    expect(after.sync.trackingFetchedAt ?? null).toBeNull();
    expect(await events(id, "tracking")).toHaveLength(0);

    nock.cleanAll();
    await clearSlot(id);
    await inA(() => CourierIntegrationState.updateOne(
      { provider: "steadfast" }, { $set: { pausedUntil: new Date(Date.now() + 600000) } }, { upsert: true },
    ));
    const logs = await apiLogs();
    const paused = await refresh(id);
    expect(paused.status).toBe(503);
    expect(paused.body.code).toBe("COURIER_RATE_LIMITED");
    expect(await apiLogs()).toBe(logs);
  });

  it("8. H10 returns the stored tracking row, trackingFetchedAt, and makes no HTTP", async () => {
    const { id } = await bookOk();
    const first = await asA().get(`/shipments/${id}/events`);
    expect(first.body.data.trackingFetchedAt).toBeNull();
    answer("pending");
    await refresh(id);
    const stored = await load(id);
    const logs = await apiLogs();
    const res = await asA().get(`/shipments/${id}/events`);
    expect(res.status).toBe(200);
    expect(res.body.data.trackingFetchedAt).toBe(stored.sync.trackingFetchedAt.toISOString());
    const row = res.body.data.items.find((e) => e.type === "tracking");
    expect(row).toMatchObject({ source: "tracking", text: "Consignment created by Sender(API)." });
    const times = res.body.data.items.map((e) => new Date(e.occurredAt).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(await apiLogs()).toBe(logs);
  });

  it("9. permission, isolation and the gate", async () => {
    const { id } = await bookOk();
    const viewer = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view", "add"] } }));
    const denied = await refresh(id, asA(viewer));
    expect(denied.status).toBe(403);
    expect(await testRedis().exists(sync.refreshKey(A._id, id))).toBe(0);

    const editor = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view", "edit"] } }));
    answer("pending");
    expect((await refresh(id, asA(editor))).status).toBe(200);

    const other = await refresh(id, asB());
    expect(other.status).toBe(404);

    expect(sync.refreshKey(A._id, id)).toContain(String(A._id));
    expect(sync.refreshKey(A._id, id)).not.toBe(sync.refreshKey(B._id, id));
    expect(await testRedis().exists(sync.refreshKey(B._id, id))).toBe(0);

    await connect(A, { courierV2: false });
    const off = await refresh(id);
    expect(off.status).toBe(404);
  });

  it("10. two parallel refreshes: one 200, one 429, Steadfast called once", async () => {
    const { id } = await bookOk();
    const statusCall = nock(ORIGIN).get(STATUS).once().delay(200).reply(200, statusFixture("pending").body);
    nock(ORIGIN).get(TRACKINGS).once().reply(...reply("trackings"));
    const [r1, r2] = await Promise.all([refresh(id), refresh(id)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 429]);
    expect(statusCall.isDone()).toBe(true);
    expect(await events(id, "tracking")).toHaveLength(1);
  });

  it("11. a repeat with one old and one new tracking row counts only the new one", async () => {
    const { id } = await bookOk();
    answer("pending");
    await refresh(id);
    await clearSlot(id);
    const base = loadFixture("trackings").body;
    const more = { ...base, tracking: [...base.tracking, { ...base.tracking[0], text: "Parcel picked up", created_at: "2026-09-21T09:00:00.000000Z" }] };
    nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("pending").body);
    nock(ORIGIN).get(TRACKINGS).once().reply(200, more);
    const res = await refresh(id);
    expect(res.body.data.eventsAdded).toBe(1);
    expect(await events(id, "tracking")).toHaveLength(2);
  });

  it("S6-T3 4. a scheduled sync claimed 20 s ago: 429 REFRESH_TOO_SOON with no Steadfast request", async () => {
    const { id } = await bookOk();
    const polled = new Date(Date.now() - 20000);
    await inA(() => Shipment.updateOne({ _id: id }, { $set: { "sync.lastPolledAt": polled } }));
    const statusCall = nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("pending").body);
    const trackingCall = nock(ORIGIN).get(TRACKINGS).once().reply(...reply("trackings"));
    const logs = await apiLogs();
    const res = await refresh(id);
    expect(res.status).toBe(429);
    expectErrorEnvelope(res.body, 429);
    expect(res.body.code).toBe("REFRESH_TOO_SOON");
    expect(new Date(res.body.data.retryAt).getTime()).toBe(polled.getTime() + 60000);
    expect(statusCall.isDone()).toBe(false);
    expect(trackingCall.isDone()).toBe(false);
    expect(await apiLogs()).toBe(logs);
    const doc = await load(id);
    expect(doc.sync.lastPolledAt).toEqual(polled);
    // No call was made, so the Redis slot is given back
    expect(await testRedis().exists(sync.refreshKey(A._id, id))).toBe(0);
  });

  it("S6-T3 4b. a refresh holds the shared claim: a sync right after reads nothing", async () => {
    const { id } = await bookOk();
    answer("pending");
    expect((await refresh(id)).status).toBe(200);
    const logs = await apiLogs();
    const r = await inA(() => sync.syncShipment(id));
    expect(r.result).toBe("skipped");
    expect(await apiLogs()).toBe(logs);
  });

  it("S6-T3 5. a stopped parcel (nextPollAt null) refreshes and stays stopped", async () => {
    const { id } = await bookOk();
    await inA(() => Shipment.updateOne({ _id: id }, { $set: { "sync.nextPollAt": null } }));
    answer("pending");
    const res = await refresh(id);
    expect(res.status).toBe(200);
    const doc = await load(id);
    expect(doc.status).toBe("in_transit");
    expect(doc.sync.nextPollAt ?? null).toBeNull();
    expect(doc.sync.lastPolledAt).toBeInstanceOf(Date);
    expect(doc.sync.trackingFetchedAt).toBeInstanceOf(Date);
  });

  it("S6-T3 N6: refreshing a never-polled legacy parcel that turns final takes the order's courier time", async () => {
    const { order, id } = await bookOk();
    const orderAt = new Date(Date.now() - 5 * 86400000);
    await inA(() => Shipment.updateOne({ _id: id }, { $set: { source: "legacy" } }));
    await inA(() => Order.updateOne({ _id: order._id }, { $set: { "courier.updatedAt": orderAt } }));
    answer("delivered");
    const res = await refresh(id);
    expect(res.status).toBe(200);
    const doc = await load(id);
    expect(doc.status).toBe("delivered");
    expect(doc.sync.finalAt).toEqual(orderAt);
    expect(doc.importedFinal).toBe(false);
  });

  it("takeSlot: SET NX PX 60000, retryAt from PTTL, fails open", async () => {
    const calls = [];
    const redis = { set: async (...a) => { calls.push(a); return null; }, pttl: async () => 25000 };
    const out = await sync.takeSlot("k", { redis, now: () => 1000 });
    expect(calls[0]).toEqual(["k", "1", "PX", 60000, "NX"]);
    expect(out).toEqual({ ok: false, retryAt: new Date(26000) });
    expect(await sync.takeSlot("k", { redis: { set: async () => "OK" } })).toEqual({ ok: true });
  });
});
