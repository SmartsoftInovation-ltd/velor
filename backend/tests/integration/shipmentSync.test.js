const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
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
const health = require("../../src/jobs/courierHealth.job");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;
const CID = "1424107";
const STATUS = `/api/v1/status_by_cid/${CID}`;
const RETURN_STATUS = `/api/v1/status_with_return_status_by_cid/${CID}`;
let seq = 0;

const order = (over = {}) => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: `SL-SYNC${++seq}`,
  shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
  ...over,
});

describe("nextPollAt (pure)", () => {
  const now = new Date("2026-06-01T12:00:00Z");
  const fresh = { status: "booked", bookedAt: new Date(now - HOUR), sync: {} };
  const at = (s, opts = {}) => sync.nextPollAt(s, { now, ...opts });
  const plus = (ms) => new Date(now.getTime() + ms);

  it("1. follows the interval table by status", () => {
    expect(at(fresh)).toEqual({ at: plus(30 * MIN), stale: false });
    expect(at({ ...fresh, status: "in_transit" }).at).toEqual(plus(60 * MIN));
    expect(at({ ...fresh, status: "on_hold" }).at).toEqual(plus(60 * MIN));
    expect(at({ ...fresh, status: "awaiting_approval" }).at).toEqual(plus(90 * MIN));
    expect(at({ ...fresh, status: "exception" }).at).toEqual(plus(6 * HOUR));
    expect(at({ ...fresh, status: "cancelled" }).at).toEqual(plus(6 * HOUR));
    expect(at({ ...fresh, status: "partially_delivered" }).at).toEqual(plus(6 * HOUR));
    expect(at({ ...fresh, status: "delivered", sync: { finalAt: new Date(now - 2 * DAY) } }).at).toEqual(plus(12 * HOUR));
    expect(at({ ...fresh, status: "delivered", sync: { finalAt: new Date(now - 8 * DAY) } })).toEqual({ at: null, stale: false });
  });

  it("1. a received return is settled, and stops after a week like a delivery", () => {
    const received = { ...fresh, status: "cancelled", returnProgress: { providerStatus: "cancelled_return_received" } };
    expect(at(received).at).toEqual(plus(12 * HOUR));
    expect(at({ ...received, sync: { finalAt: new Date(now - 8 * DAY) } }).at).toBeNull();
    const rider = { ...fresh, status: "cancelled", returnProgress: { providerStatus: "cancelled_return_rider_assigned" } };
    expect(at(rider).at).toEqual(plus(6 * HOUR));
  });

  it("1. a parcel older than 45 days is stale and no longer polled", () => {
    const old = { ...fresh, status: "in_transit", bookedAt: new Date(now - 46 * DAY) };
    expect(at(old)).toEqual({ at: null, stale: true });
    expect(at({ ...old, bookedAt: null, createdAt: new Date(now - 46 * DAY) })).toEqual({ at: null, stale: true });
  });

  it("1. a healthy webhook stream triples the gap, except while awaiting approval", () => {
    expect(at({ ...fresh, status: "in_transit" }, { webhookHealthy: true }).at).toEqual(plus(3 * HOUR));
    expect(at({ ...fresh, status: "awaiting_approval" }, { webhookHealthy: true }).at).toEqual(plus(90 * MIN));
  });

  it("1. never sooner than 60 s after the last poll", () => {
    const polled = { ...fresh, sync: { lastPolledAt: new Date(now.getTime() + 20000) } };
    expect(at(polled).at.getTime()).toBeGreaterThanOrEqual(polled.sync.lastPolledAt.getTime() + MIN);
  });

  it("1. booking, unknown_booking and failed are not polled (reconcile owns them)", () => {
    for (const status of ["booking", "unknown_booking", "failed"]) {
      expect(at({ ...fresh, status }).at).toBeNull();
    }
  });
});

describe("applyProviderStatus guards and syncShipment", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let publishSpy;
  const spies = [];
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const asA = () => api(ctx.server, { token: tokenFor(ownerA), tenant: "couriershop" });
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const events = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, ...(type ? { type } : {}) }).sort({ _id: 1 }).lean());
  const apiLogs = () => inA(() => CourierApiLog.countDocuments({}));
  const updates = () => publishSpy.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.SHIPMENT_UPDATED);
  const syncA = (id, opts) => inA(() => sync.syncShipment(id, opts));
  const applyA = (s, opts) => inA(() => sync.applyProviderStatus(s, opts));

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
  };

  // A booked shipment written directly, with its order
  const make = async (over = {}, orderOver = {}) => {
    const o = await inA(() => Order.create(order(orderOver)));
    const s = await inA(() => Shipment.create({
      order: o._id,
      provider: "steadfast",
      invoice: o.invoiceId,
      status: "booked",
      active: true,
      providerStatus: "in_review",
      consignmentId: CID,
      trackingCode: "15BAEB8A",
      bookedAt: new Date(Date.now() - HOUR),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060,
      source: "dashboard",
      ...over,
    }));
    await inA(() => Order.updateOne({ _id: o._id }, { $set: { "courier.trackingId": "15BAEB8A", "courier.status": s.status } }));
    return { order: o, id: s._id };
  };
  const answer = (status, path = STATUS) => nock(ORIGIN).get(path).once().reply(200, statusFixture(status).body);
  const near = (date, ms, { from = Date.now(), tol = 15000 } = {}) => expect(Math.abs(new Date(date).getTime() - (from + ms))).toBeLessThan(tol);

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
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    publishSpy = jest.spyOn(courierEvents, "publish");
    spies.push(publishSpy);
  });
  afterEach(() => {
    nock.cleanAll();
    spies.splice(0).forEach((x) => x.mockRestore());
  });

  it("2. pending moves a booked shipment to in_transit with one event, the order mirror and one publish", async () => {
    const { order: o, id } = await make();
    publishSpy.mockClear();
    answer("pending");
    const r = await syncA(id);
    expect(r.result).toBe("applied");
    const doc = await load(id);
    expect(doc).toMatchObject({ status: "in_transit", providerStatus: "pending" });
    expect(doc.sync.lastPolledAt).toBeInstanceOf(Date);
    near(doc.sync.nextPollAt, 60 * MIN);
    const status = await events(id, "status");
    expect(status).toHaveLength(1);
    expect(status[0]).toMatchObject({ source: "poll", status: "in_transit", providerStatus: "pending" });
    expect(status[0].actor ?? null).toBeNull();
    const ord = await inA(() => Order.findById(o._id).lean());
    expect(ord.courier.status).toBe("in_transit");
    expect(ord.orderStatus).toBe("Confirmed");
    expect(updates()).toHaveLength(1);
  });

  it("3. the same answer 61 s later is unchanged: no new event, the next poll moves on", async () => {
    const { id } = await make();
    answer("pending");
    await syncA(id);
    const first = await load(id);
    answer("pending");
    const later = new Date(Date.now() + 61000);
    const r = await syncA(id, { now: () => later });
    expect(r.result).toBe("unchanged");
    expect(await events(id, "status")).toHaveLength(1);
    const doc = await load(id);
    expect(doc.sync.lastPolledAt.getTime()).toBe(later.getTime());
    expect(doc.sync.nextPollAt.getTime()).toBeGreaterThan(first.sync.nextPollAt.getTime());
  });

  it("4. T6: a final status never moves; the regression note is written once", async () => {
    const { id } = await make({ status: "delivered", providerStatus: "delivered", sync: { finalAt: new Date() } });
    answer("cancelled");
    const r = await syncA(id);
    expect(r.result).toBe("regression");
    expect((await load(id)).status).toBe("delivered");
    const notes = await events(id, "note");
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe("Steadfast reported cancelled after delivered; kept delivered");
    expect(notes[0].source).toBe("poll");

    answer("cancelled");
    const again = await syncA(id, { now: () => new Date(Date.now() + 61000) });
    expect(again.result).toBe("regression");
    expect(await events(id, "note")).toHaveLength(1);
    expect(await events(id, "status")).toHaveLength(0);
  });

  it("4. F6: even Steadfast `unknown` leaves a final status alone", async () => {
    const { id } = await make({ status: "delivered", providerStatus: "delivered" });
    answer("unknown");
    expect((await syncA(id)).result).toBe("regression");
    expect((await load(id)).status).toBe("delivered");
  });

  it("4. awaiting_approval answered delivered is applied and stamps finalAt", async () => {
    const { id } = await make({ status: "awaiting_approval", providerStatus: "delivered_approval_pending" });
    answer("delivered");
    const r = await syncA(id);
    expect(r.result).toBe("applied");
    const doc = await load(id);
    expect(doc.status).toBe("delivered");
    near(doc.sync.finalAt, 0);
  });

  it("4. F8: an already-final shipment without finalAt gets it stamped on the next read", async () => {
    const { id } = await make({ status: "delivered", providerStatus: "delivered" });
    answer("delivered");
    expect((await syncA(id)).result).toBe("unchanged");
    const doc = await load(id);
    near(doc.sync.finalAt, 0);
    near(doc.sync.nextPollAt, 12 * HOUR);
  });

  it("5. return progress: read from the return endpoint, recorded once, status stays cancelled", async () => {
    const { id } = await make({ status: "cancelled", providerStatus: "cancelled", active: false });
    answer("cancelled_return_rider_assigned", RETURN_STATUS);
    const r = await syncA(id);
    expect(r.result).toBe("return_progress");
    const doc = await load(id);
    expect(doc.status).toBe("cancelled");
    expect(doc.providerStatus).toBe("cancelled_return_rider_assigned");
    expect(doc.returnProgress.providerStatus).toBe("cancelled_return_rider_assigned");
    expect(await events(id, "return_progress")).toHaveLength(1);
    expect(await events(id, "status")).toHaveLength(0);
    near(doc.sync.nextPollAt, 6 * HOUR);

    answer("cancelled_return_rider_assigned", RETURN_STATUS);
    expect((await syncA(id, { now: () => new Date(Date.now() + 61000) })).result).toBe("unchanged");
    expect(await events(id, "return_progress")).toHaveLength(1);

    answer("cancelled_return_received", RETURN_STATUS);
    const third = new Date(Date.now() + 122000);
    expect((await syncA(id, { now: () => third })).result).toBe("return_progress");
    const done = await load(id);
    near(done.sync.nextPollAt, 12 * HOUR, { from: third.getTime() });
    expect(await events(id, "return_progress")).toHaveLength(2);
  });

  it("5. partially_delivered uses the return endpoint too", async () => {
    const { id } = await make({ status: "partially_delivered", providerStatus: "partial_delivered" });
    answer("partial_delivered_return_proccessing", RETURN_STATUS);
    const r = await syncA(id);
    expect(r.result).toBe("return_progress");
    expect((await load(id)).returnProgress.providerStatus).toBe("partial_delivered_return_proccessing");
  });

  it("6. a stale update writes nothing; a newer one applies and moves providerUpdatedAt", async () => {
    const t0 = new Date("2026-06-01T10:00:00Z");
    const t1 = new Date("2026-06-01T11:00:00Z");
    const t2 = new Date("2026-06-01T12:00:00Z");
    const { id } = await make({ sync: { providerUpdatedAt: t1 } });
    const s = await load(id);
    expect(sync.isStaleUpdate(s, t0)).toBe(true);
    expect(sync.isStaleUpdate(s, t2)).toBe(false);
    expect(sync.isStaleUpdate(s, null)).toBe(false);
    const stale = await applyA(s, { providerStatus: "pending", updatedAt: t0 });
    expect(stale.result).toBe("stale");
    expect(stale.changed).toBe(false);
    expect((await load(id)).status).toBe("booked");
    expect(await events(id)).toHaveLength(0);

    const fresh = await applyA(s, { providerStatus: "pending", updatedAt: t2, source: "webhook" });
    expect(fresh.result).toBe("applied");
    const doc = await load(id);
    expect(doc.status).toBe("in_transit");
    expect(doc.sync.providerUpdatedAt.toISOString()).toBe(t2.toISOString());
  });

  it("6b. an unchanged or regression result still advances providerUpdatedAt, so an older event is stale", async () => {
    const t1 = new Date("2026-06-01T11:00:00Z");
    const t2 = new Date("2026-06-01T12:00:00Z");
    const t3 = new Date("2026-06-01T13:00:00Z");
    // unchanged: booked + in_review stays in_review
    const a = await make();
    const sa = await load(a.id);
    expect((await applyA(sa, { providerStatus: "in_review", updatedAt: t2, source: "webhook" })).result).toBe("unchanged");
    expect((await load(a.id)).sync.providerUpdatedAt.toISOString()).toBe(t2.toISOString());
    expect((await applyA(await load(a.id), { providerStatus: "pending", updatedAt: t1, source: "webhook" })).result).toBe("stale");
    expect((await load(a.id)).status).toBe("booked");
    // an incoming value older than the stored one never moves it back
    expect((await applyA(await load(a.id), { providerStatus: "in_review", updatedAt: t3, source: "webhook" })).result).toBe("unchanged");
    expect((await load(a.id)).sync.providerUpdatedAt.toISOString()).toBe(t3.toISOString());
    // regression: a delivered parcel told cancelled
    const b = await make({ status: "delivered", providerStatus: "delivered", active: false, consignmentId: "9990001" });
    const reg = await applyA(await load(b.id), { providerStatus: "cancelled", updatedAt: t2, source: "webhook" });
    expect(reg.result).toBe("regression");
    expect((await load(b.id)).sync.providerUpdatedAt.toISOString()).toBe(t2.toISOString());
    expect((await applyA(await load(b.id), { providerStatus: "cancelled", updatedAt: t1, source: "webhook" })).result).toBe("stale");
  });

  it("7. polled 10 s ago: skipped with no HTTP, and the next poll waits for the 60 s gap", async () => {
    const polled = new Date(Date.now() - 10000);
    const { id } = await make({ sync: { lastPolledAt: polled, nextPollAt: new Date(Date.now() - MIN) } });
    const logs = await apiLogs();
    const r = await syncA(id);
    expect(r.result).toBe("skipped");
    expect(nock.pendingMocks()).toHaveLength(0);
    expect(await apiLogs()).toBe(logs);
    expect((await load(id)).sync.nextPollAt.getTime()).toBe(polled.getTime() + MIN);
  });

  it("7. the 60 s skip never revives a stopped shipment (nextPollAt null stays null)", async () => {
    const polled = new Date(Date.now() - 10000);
    const { id } = await make({ sync: { lastPolledAt: polled, nextPollAt: null } });
    const r = await syncA(id);
    expect(r.result).toBe("skipped");
    expect(nock.pendingMocks()).toHaveLength(0);
    expect((await load(id)).sync.nextPollAt ?? null).toBeNull();
    // A shipment that is still scheduled keeps the later of its own time and the gap
    const { id: id2 } = await make({ consignmentId: "1424199", sync: { lastPolledAt: polled, nextPollAt: new Date(Date.now() - MIN) } });
    await syncA(id2);
    expect((await load(id2)).sync.nextPollAt.getTime()).toBe(polled.getTime() + MIN);
  });

  it("8. a paused store is deferred ten minutes with no HTTP", async () => {
    const { id } = await make();
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    const logs = await apiLogs();
    const r = await syncA(id);
    expect(r.result).toBe("deferred");
    expect(await apiLogs()).toBe(logs);
    const doc = await load(id);
    near(doc.sync.nextPollAt, 10 * MIN);
    expect(doc.status).toBe("booked");
    expect(doc.sync.lastPolledAt ?? null).toBeNull();
  });

  it("9. Steadfast 503: failed, failures counted, retry in 15 min, one fixed warning; success resets failures", async () => {
    const { id } = await make();
    nock(ORIGIN).get(STATUS).times(3).reply(503, { message: "down" });
    console.warn.mockClear();
    const r = await syncA(id);
    expect(r.result).toBe("failed");
    const doc = await load(id);
    expect(doc.sync.failures).toBe(1);
    near(doc.sync.nextPollAt, 15 * MIN);
    expect(doc.status).toBe("booked");
    expect(doc.providerStatus).toBe("in_review");
    expect(console.warn.mock.calls.filter((c) => String(c[0]).startsWith("[Courier:sync]"))).toEqual([
      [`[Courier:sync] read failed shipment=${id}`],
    ]);
    expect(await events(id)).toHaveLength(0);

    answer("pending");
    const ok = await syncA(id, { now: () => new Date(Date.now() + 61000) });
    expect(ok.result).toBe("applied");
    expect((await load(id)).sync.failures).toBe(0);
  });

  it("10. a 46-day-old in-transit shipment is marked stale and no longer polled", async () => {
    const { id } = await make({ status: "in_transit", providerStatus: "pending", bookedAt: new Date(Date.now() - 46 * DAY) });
    answer("pending");
    await syncA(id);
    const doc = await load(id);
    expect(doc.sync.stale).toBe(true);
    expect(doc.sync.nextPollAt).toBeNull();
  });

  it("11. unknown_approval_pending is an exception; an unrecognised status keeps its text", async () => {
    const a = await make();
    answer("unknown_approval_pending");
    await syncA(a.id);
    expect(await load(a.id)).toMatchObject({ status: "exception", providerStatus: "unknown_approval_pending" });
    const b = await make({ consignmentId: "1424108" });
    answer("foo", "/api/v1/status_by_cid/1424108");
    await syncA(b.id);
    expect(await load(b.id)).toMatchObject({ status: "exception", providerStatus: "foo" });
  });

  it("12. two parallel syncs: one Steadfast read, one status event", async () => {
    const { id } = await make();
    answer("pending");
    const results = await Promise.all([syncA(id), syncA(id)]);
    expect(results.map((r) => r.result).sort()).toEqual(["applied", "skipped"]);
    expect(nock.pendingMocks()).toHaveLength(0);
    expect(await events(id, "status")).toHaveLength(1);
  });

  it("13. FR-TR-7: the tracking code survives every sync, and the public track route still answers it", async () => {
    const { order: o, id } = await make();
    answer("delivered");
    await syncA(id);
    const ord = await inA(() => Order.findById(o._id).lean());
    expect(ord.courier.trackingId).toBe("15BAEB8A");
    const status = await asA().get(`/shop/track/${o.invoiceId}`);
    expect(status.status).toBe(200);
    expect(status.body.data.order.invoiceId).toBe(o.invoiceId);
    // The route that shows the tracking code is the invoice lookup (POST /shop/track)
    const res = await asA().post("/shop/track").send({ invoice: o.invoiceId });
    expect(res.status).toBe(200);
    expect(res.body.data.orders[0].trackingNumber).toBe("15BAEB8A");
  });

  it("14. finalizeBooked schedules the first poll 30 minutes after booking", async () => {
    const o = await inA(() => Order.create(order()));
    nock(ORIGIN).post(CREATE).once().reply(loadFixture("create_order.success").httpStatus, loadFixture("create_order.success").body);
    const res = await asA().post("/shipments").send({ orderId: String(o._id) });
    expect(res.status).toBe(201);
    const doc = await load(res.body.data.id);
    expect(doc.sync.nextPollAt.getTime()).toBe(doc.bookedAt.getTime() + 30 * MIN);
  });

  it("15. another store's shipment is skipped with no HTTP", async () => {
    const { id } = await make();
    const logs = await apiLogs();
    const r = await inB(() => sync.syncShipment(id));
    expect(r.result).toBe("skipped");
    expect(nock.pendingMocks()).toHaveLength(0);
    expect(await apiLogs()).toBe(logs);
  });

  it("F8: a parcel with no consignment id is skipped and leaves the poll queue", async () => {
    const { id } = await make({ consignmentId: null, sync: { nextPollAt: new Date(Date.now() - MIN) } });
    expect((await syncA(id)).result).toBe("skipped");
    expect((await load(id)).sync.nextPollAt).toBeNull();
    const missing = new mongoose.Types.ObjectId();
    expect((await syncA(missing)).result).toBe("skipped");
  });

  it("final I1: a successful poll records a provider success, so a store with no bookings raises no NO_SUCCESS_2H", async () => {
    const { id } = await make({ status: "in_transit", providerStatus: "pending" });
    // The last booking was 3 hours ago; nothing has been booked since
    await inA(() => CourierIntegrationState.updateOne(
      { provider: "steadfast" },
      { $set: { authStatus: "ok", lastSuccessAt: new Date(Date.now() - 3 * HOUR) } },
      { upsert: true },
    ));
    answer("pending");
    expect((await syncA(id)).result).toBe("unchanged");
    const state = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    near(state.lastSuccessAt, 0);

    const out = await health.runCourierHealth({ now: new Date(), redis: testRedis() });
    expect(out.raised).toBe(0);
    const after = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect((after.alerts ?? []).map((a) => a.code)).toEqual([]);
  });

  it("final I1: a failed poll records no success", async () => {
    const { id } = await make({ status: "in_transit", providerStatus: "pending" });
    const old = new Date(Date.now() - 3 * HOUR);
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "ok", lastSuccessAt: old } }, { upsert: true }));
    nock(ORIGIN).get(STATUS).times(3).reply(503, { message: "down" });
    jest.spyOn(console, "warn").mockImplementation(() => {});
    expect((await syncA(id)).result).toBe("failed");
    const state = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(state.lastSuccessAt).toEqual(old);
  });

  it("final I2: a legacy parcel already final on its first poll gets finalAt from its own dates, never now, and is marked imported final", async () => {
    const bookedAt = new Date("2025-03-01T08:00:00Z");
    const { id } = await make({ status: "delivered", providerStatus: "delivered", source: "legacy", bookedAt });
    answer("delivered");
    expect((await syncA(id)).result).toBe("unchanged");
    const doc = await load(id);
    expect(doc.sync.finalAt).toEqual(bookedAt);
    expect(doc.importedFinal).toBe(true);
    // finished long ago: no more polls
    expect(doc.sync.nextPollAt).toBeNull();

    // No booking date: its creation (the order's date since 022); a date not yet reached: now
    const created = new Date("2025-04-01T08:00:00Z");
    const { id: noBooking } = await make({ status: "cancelled", providerStatus: "cancelled", active: false, source: "legacy", bookedAt: null, consignmentId: "1424181", invoice: "SL-NB1" });
    await inA(() => Shipment.collection.updateOne({ _id: noBooking }, { $set: { createdAt: created } }));
    nock(ORIGIN).get("/api/v1/status_with_return_status_by_cid/1424181").once().reply(200, statusFixture("cancelled").body);
    await syncA(noBooking);
    expect((await load(noBooking)).sync.finalAt).toEqual(created);
    const { id: ahead } = await make({ status: "delivered", providerStatus: "delivered", source: "legacy", bookedAt: new Date(Date.now() + DAY), consignmentId: "1424182", invoice: "SL-AH1" });
    nock(ORIGIN).get("/api/v1/status_by_cid/1424182").once().reply(200, statusFixture("delivered").body);
    await syncA(ahead);
    near((await load(ahead)).sync.finalAt, 0);

    // A dashboard parcel keeps the F8 rule (stamped now, not imported)
    const { id: own } = await make({ status: "delivered", providerStatus: "delivered", consignmentId: "1424199" });
    nock(ORIGIN).get("/api/v1/status_by_cid/1424199").once().reply(200, statusFixture("delivered").body);
    await syncA(own);
    const mine = await load(own);
    near(mine.sync.finalAt, 0);
    expect(mine.importedFinal).toBe(false);
  });
});
