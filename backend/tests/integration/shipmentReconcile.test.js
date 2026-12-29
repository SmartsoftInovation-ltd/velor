const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { createUserIn } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const integrationState = require("../../src/service/couriers/courierIntegrationState.service");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { getProvider } = require("../../src/service/couriers/providers");
const { gate, hang } = require("../helpers/gate");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
const INVOICE = "SL-1A2B3C4D";
const STATUS = `/api/v1/status_by_invoice/${INVOICE}`;
const TRACKINGS = `/api/v1/trackings_by_invoice/${INVOICE}`;
const REQUEST_BODY = loadFixture("create_order.request").body;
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
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
  ...over,
});

// Collects every create_order body Steadfast would receive.
const captureCreate = (bodies, fixture = "create_order.success") =>
  nock(ORIGIN)
    .post(CREATE, (body) => {
      bodies.push(body);
      return true;
    })
    .reply(...reply(fixture));

describe("shipment.service reconcile and retry", () => {
  // Only these collections' unique indexes matter here; waiting for all ~70 models' indexes
  // took longer than the 30 s hook timeout when the machine was busy
  useIntegrationApp({ awaitIndexes: ["Tenant", "User", "Order", "Shipment", "ShipmentEvent", "CourierIntegrationState", "CourierApiLog"] });
  let A;
  let B;
  let actor;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const spies = [];
  const spy = (obj, name) => {
    const s = jest.spyOn(obj, name);
    spies.push(s);
    return s;
  };

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
      courierV2: true,
    });
    settings.clearSettingsCache();
  };
  const newOrder = (over) => inA(() => Order.create(fixtureOrder(over)));
  const book = (orderId) => inA(() => service.bookOne(orderId, { actor }));
  const reconcile = (id, opts) => inA(() => service.reconcile(id, opts));
  const retry = (id, opts = {}) => inA(() => service.retry(id, { actor, ...opts }));
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const events = (id) => inA(() => ShipmentEvent.find({ shipment: id }).sort({ _id: 1 }).lean());
  const countBooked = (id) => inA(() => ShipmentEvent.countDocuments({ shipment: id, dedupeKey: "booking:booked" }));

  // Task 10 case 11: a create_order timeout leaves a real unknown_booking
  const unknownBooking = async (firstBodies = []) => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    const order = await newOrder();
    nock(ORIGIN)
      .post(CREATE, (body) => {
        firstBodies.push(body);
        return true;
      })
      .reply(hang);
    const result = await book(order._id);
    expect(result.outcome).toBe("unknown");
    expect(result.shipment.status).toBe("unknown_booking");
    nock.cleanAll();
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
    return { order, shipment: result.shipment };
  };

  // Task 10 case 3: a Steadfast 400 leaves a real failed shipment
  const failedBooking = async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const err = await book(order._id).catch((e) => e);
    expect(err.code).toBe("COURIER_VALIDATION_FAILED");
    return { order, shipment: await load(err.data.shipmentId) };
  };

  const adoptFixtures = () => ({
    status: nock(ORIGIN).get(STATUS).once().reply(...reply("status_by_invoice")),
    trackings: nock(ORIGIN).get(TRACKINGS).once().reply(...reply("trackings")),
  });

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await connect(A);
    const owner = await createUserIn(A, { owner: true });
    actor = { id: owner._id, name: "Owner" };
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    spies.forEach((s) => s.mockRestore());
    spies.length = 0;
  });

  it("1. timeout -> unknown -> reconcile adopts the parcel by invoice, with no create_order", async () => {
    const { order, shipment } = await unknownBooking();
    const sf = adoptFixtures();

    // No create_order interceptor and net disabled: a re-send would fail the adopt path
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("adopted");
    expect(sf.status.isDone() && sf.trackings.isDone()).toBe(true);

    const s = await load(shipment._id);
    expect(s).toMatchObject({
      status: "in_transit", active: true, providerStatus: "pending", consignmentId: "1424107",
      trackingCode: null, trackingLink: null, error: null,
    });
    expect(s.reconcile).toMatchObject({ tries: 1, lastResult: "adopted" });
    expect(s.reconcile.lastAt).toBeInstanceOf(Date);
    expect(String(out.shipment._id)).toBe(String(shipment._id));

    const o = await inA(() => Order.findById(order._id).lean());
    expect(o.courier.consignmentId).toBe("1424107");
    const booked = (await events(shipment._id)).find((e) => e.dedupeKey === "booking:booked");
    expect(booked.source).toBe("system");
  });

  it("2. not found -> the same invoice and payload are sent again", async () => {
    const first = [];
    const { shipment } = await unknownBooking(first);
    nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
    const resent = [];
    const sf = captureCreate(resent);

    const out = await reconcile(shipment._id);
    expect(out.result).toBe("retried_booked");
    expect(sf.isDone()).toBe(true);
    expect(resent).toHaveLength(1);
    expect(resent[0]).toEqual(first[0]);
    expect(resent[0]).toEqual(REQUEST_BODY);
    expect(resent[0]).toMatchObject({ invoice: INVOICE, cod_amount: 1060 });

    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "booked", invoice: INVOICE, consignmentId: "1424107", trackingCode: "15BAEB8A" });
    expect(s.reconcile.lastResult).toBe("retried_booked");
  });

  it("2b. not found and the re-send times out again -> retried_unknown", async () => {
    const { shipment } = await unknownBooking();
    nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
    nock(ORIGIN).post(CREATE).reply(500, { status: 500, message: "Server Error" });
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("retried_unknown");
    expect((await load(shipment._id)).status).toBe("unknown_booking");
  });

  it("2c. not found and Steadfast rejects the re-send -> failed, error swallowed", async () => {
    const { shipment } = await unknownBooking();
    nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("failed");
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "failed", active: false });
    expect(s.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(s.reconcile.lastResult).toBe("failed");
  });

  describe("2d. not found while booking writes are blocked: no create_order, no try spent (C4)", () => {
    const expectBlocked = async (shipment) => {
      nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
      const create = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const out = await reconcile(shipment._id);
      expect(out.result).toBe("undetermined");
      // Marked so the worker waits the blocked delay, not the tries-based one
      expect(out.blocked).toBe(true);
      expect(create.isDone()).toBe(false);
      const s = await load(shipment._id);
      expect(s).toMatchObject({ status: "unknown_booking", active: true, consignmentId: null, reconcile: { tries: 0 } });
      expect(s.error).toEqual(shipment.error);
      expect(await inA(() => CourierApiLog.countDocuments({ operation: "create_order" }))).toBe(1);
    };

    it("COURIER_STEADFAST_ENABLED=false", async () => {
      const { shipment } = await unknownBooking();
      process.env.COURIER_STEADFAST_ENABLED = "false";
      await expectBlocked(shipment);
    });

    it("bookingEnabled:false", async () => {
      const { shipment } = await unknownBooking();
      await settings.updateSection(A._id, "steadfast", { bookingEnabled: false });
      settings.clearSettingsCache();
      await expectBlocked(shipment);
    });

    it("a provider suspension", async () => {
      const { shipment } = await unknownBooking();
      await createPauseStore().setProviderSuspension("steadfast", { message: "Paused", at: new Date() });
      await expectBlocked(shipment);
    });
  });

  it("3. undetermined: a 503 lookup leaves the shipment unknown_booking and counts one try", async () => {
    const { shipment } = await unknownBooking();
    const sf = nock(ORIGIN).get(STATUS).times(3).reply(503, { status: 503, message: "Service Unavailable" });
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("undetermined");
    expect(sf.isDone()).toBe(true);
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "unknown_booking", active: true });
    expect(s.reconcile).toMatchObject({ tries: 1, lastResult: "undetermined" });
  });

  it("3b. a lookup that throws (401) is undetermined and pauses the store (F11)", async () => {
    const { shipment } = await unknownBooking();
    nock(ORIGIN).get(STATUS).reply(...reply("create_order.401"));
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("undetermined");
    expect((await load(shipment._id))).toMatchObject({ status: "unknown_booking", reconcile: { tries: 1 } });
    const st = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(st.authStatus).toBe("failed");
  });

  it("3c. found but no consignment id is undetermined", async () => {
    const { shipment } = await unknownBooking();
    nock(ORIGIN).get(STATUS).reply(...reply("status_by_invoice"));
    nock(ORIGIN).get(TRACKINGS).reply(200, { status: 200, tracking: [] });
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("undetermined");
    expect((await load(shipment._id))).toMatchObject({ status: "unknown_booking", reconcile: { tries: 1, lastResult: "undetermined" } });
  });

  it("3d. a lookup that throws a non-courier error (a bug) is rethrown, not called undetermined", async () => {
    const { shipment } = await unknownBooking();
    spy(getProvider("steadfast"), "findByInvoice").mockRejectedValueOnce(new TypeError("bug"));
    await expect(reconcile(shipment._id)).rejects.toThrow("bug");
    const s = await load(shipment._id);
    // Case 13: the claimed try is handed back, so a bug never uses up the shipment's budget
    expect(s.reconcile.tries).toBe(0);
    expect(s).toMatchObject({ status: "unknown_booking", active: true });
    expect(s.error).toEqual(shipment.error);
    expect(s.reconcile.lastResult).toBeNull();
  });

  it("3d2. a failed try refund still surfaces the original bug, with a fixed warning", async () => {
    const { shipment } = await unknownBooking();
    console.warn.mockClear();
    spy(getProvider("steadfast"), "findByInvoice").mockRejectedValueOnce(new TypeError("bug"));
    spy(Shipment, "updateOne").mockRejectedValueOnce(new Error("db down"));
    await expect(reconcile(shipment._id)).rejects.toThrow("bug");
    expect(console.warn).toHaveBeenCalledWith(`[Courier:reconcile] try refund failed shipment=${shipment._id}`);
  });

  it("3e. a non-courier error while settling the re-send is rethrown, not reported as failed", async () => {
    const { shipment } = await unknownBooking();
    nock(ORIGIN).get(STATUS).reply(404, { message: "Not found" });
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    spy(ShipmentEvent, "create").mockRejectedValueOnce(new Error("db down"));
    await expect(reconcile(shipment._id)).rejects.toThrow("db down");
    expect((await load(shipment._id)).reconcile.lastResult).toBeNull();
  });

  it("4. exhausted: after COURIER_RECONCILE_MAX_TRIES undetermined checks the shipment fails", async () => {
    process.env.COURIER_RECONCILE_MAX_TRIES = "2";
    const { shipment } = await unknownBooking();
    process.env.COURIER_RECONCILE_MAX_TRIES = "2";
    nock(ORIGIN).get(STATUS).times(6).reply(503, { status: 503, message: "Service Unavailable" });

    expect((await reconcile(shipment._id)).result).toBe("undetermined");
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("failed");
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "failed", active: false, reconcile: { tries: 2, lastResult: "failed" } });
    expect(s.error).toMatchObject({ code: "COURIER_UNCONFIRMED", message: "Steadfast could not confirm this booking after 2 checks" });
    expect(out.shipment.status).toBe("failed");
  });

  it("4b. a retry after exhaustion starts a fresh reconcile budget", async () => {
    process.env.COURIER_RECONCILE_MAX_TRIES = "2";
    const { shipment } = await unknownBooking();
    process.env.COURIER_RECONCILE_MAX_TRIES = "2";
    const noConsignment = () => {
      nock(ORIGIN).get(STATUS).reply(...reply("status_by_invoice"));
      nock(ORIGIN).get(TRACKINGS).reply(200, { status: 200, tracking: [] });
    };
    // Exhaust the budget with lookups that cannot answer (a found invoice never exhausts, 4c)
    nock(ORIGIN).get(STATUS).times(6).reply(503, { status: 503, message: "Service Unavailable" });
    expect((await reconcile(shipment._id)).result).toBe("undetermined");
    expect((await reconcile(shipment._id)).result).toBe("failed");
    nock.cleanAll();

    nock(ORIGIN).post(CREATE).reply(500, { status: 500, message: "Server Error" });
    const retried = await retry(shipment._id);
    expect(retried.outcome).toBe("unknown");
    expect(retried.shipment.reconcile).toMatchObject({ tries: 0, lastResult: null });

    noConsignment();
    expect((await reconcile(shipment._id)).result).toBe("undetermined");
    expect(await load(shipment._id)).toMatchObject({ status: "unknown_booking", reconcile: { tries: 1 } });
  });

  const noConsignment = () => {
    nock(ORIGIN).get(STATUS).reply(...reply("status_by_invoice"));
    nock(ORIGIN).get(TRACKINGS).reply(200, { status: 200, tracking: [] });
  };
  const stalledWarnings = () =>
    console.warn.mock.calls.filter((args) => String(args[0]).startsWith("[Courier:reconcile] stalled"));
  const stalledEvents = (id) => inA(() => ShipmentEvent.find({ shipment: id, dedupeKey: "reconcile:stalled" }).lean());

  // Found without id at max tries: stalled instead of counting forever (Rulings, carry-over stop rule)
  const stalledBooking = async () => {
    process.env.COURIER_RECONCILE_MAX_TRIES = "2";
    const { shipment } = await unknownBooking();
    process.env.COURIER_RECONCILE_MAX_TRIES = "2";
    noConsignment();
    expect((await reconcile(shipment._id)).result).toBe("undetermined");
    noConsignment();
    const out = await reconcile(shipment._id);
    return { shipment, out };
  };

  it("4c. stop rule: a found invoice without a consignment id stalls at max tries, keeps its lock and is never failed", async () => {
    console.warn.mockClear();
    const { shipment, out } = await stalledBooking();
    expect(out.result).toBe("stalled");
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "unknown_booking", active: true, reconcile: { tries: 2, lastResult: "stalled" } });
    expect(s.error).toMatchObject({ code: "COURIER_UNAVAILABLE", message: service.STALLED_MESSAGE, fields: null, httpStatus: null });
    expect(s.error.at).toBeInstanceOf(Date);
    expect(out.shipment).toMatchObject({ status: "unknown_booking", reconcile: { lastResult: "stalled" } });

    const evs = await stalledEvents(shipment._id);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ type: "error", status: "unknown_booking", source: "system", text: service.STALLED_MESSAGE });
    expect(stalledWarnings()).toEqual([[`[Courier:reconcile] stalled shipment=${shipment._id}`]]);

    // A 3rd automatic run asks nothing: no interceptor and net disabled, tries unchanged
    const third = await reconcile(shipment._id);
    expect(third.result).toBe("skipped");
    expect(third.shipment.status).toBe("unknown_booking");
    expect(nock.pendingMocks()).toEqual([]);
    expect((await load(shipment._id)).reconcile).toMatchObject({ tries: 2, lastResult: "stalled" });
    expect(stalledWarnings()).toHaveLength(1);
  });

  it("12. force re-checks a stalled shipment: the same no-id reply stays stalled with no second event", async () => {
    const { shipment } = await stalledBooking();
    console.warn.mockClear();
    const status = nock(ORIGIN).get(STATUS).once().reply(...reply("status_by_invoice"));
    nock(ORIGIN).get(TRACKINGS).reply(200, { status: 200, tracking: [] });
    const out = await reconcile(shipment._id, { force: true });
    expect(status.isDone()).toBe(true);
    expect(out.result).toBe("stalled");
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "unknown_booking", active: true, reconcile: { lastResult: "stalled" } });
    expect(s.error.message).toBe(service.STALLED_MESSAGE);
    expect(await stalledEvents(shipment._id)).toHaveLength(1);
    expect(stalledWarnings()).toHaveLength(0);
  });

  it("12b. force on a stalled shipment adopts once Steadfast sends the consignment id", async () => {
    const { shipment } = await stalledBooking();
    const sf = adoptFixtures();
    const out = await reconcile(shipment._id, { force: true });
    expect(out.result).toBe("adopted");
    expect(sf.status.isDone()).toBe(true);
    expect(await load(shipment._id)).toMatchObject({
      status: "in_transit", consignmentId: "1424107", error: null, reconcile: { lastResult: "adopted" },
    });
  });

  it("12c. a forced check of a stalled shipment that cannot answer is never failed and stays stalled", async () => {
    const { shipment } = await stalledBooking();
    nock(ORIGIN).get(STATUS).times(3).reply(503, { status: 503, message: "Service Unavailable" });
    const out = await reconcile(shipment._id, { force: true });
    expect(out.result).toBe("stalled");
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "unknown_booking", active: true, reconcile: { lastResult: "stalled" } });
    expect(s.error.message).toBe(service.STALLED_MESSAGE);
    expect(await stalledEvents(shipment._id)).toHaveLength(1);
  });

  it("12d. a forced check of a stalled shipment that now gets 'not found' never re-sends create_order", async () => {
    const { shipment } = await stalledBooking();
    const status = nock(ORIGIN).get(STATUS).once().reply(404, { message: "Not found" });
    const create = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const out = await reconcile(shipment._id, { force: true });
    expect(status.isDone()).toBe(true);
    expect(create.isDone()).toBe(false);
    expect(out.result).toBe("stalled");
    const s = await load(shipment._id);
    expect(s).toMatchObject({
      status: "unknown_booking", active: true, consignmentId: null, reconcile: { lastResult: "stalled" },
    });
    expect(s.error.message).toBe(service.STALLED_MESSAGE);
    // Only the original booking's call: nothing was sent again
    expect(await inA(() => CourierApiLog.countDocuments({ operation: "create_order" }))).toBe(1);
    expect(await stalledEvents(shipment._id)).toHaveLength(1);
  });

  it("14. a stalled shipment still holds the order: a new booking is SHIPMENT_EXISTS", async () => {
    const { shipment } = await stalledBooking();
    const err = await book(shipment.order).catch((e) => e);
    expect(err).toMatchObject({ code: "SHIPMENT_EXISTS", statusCode: 409 });
    expect(err.data).toEqual({ shipmentId: String(shipment._id), status: "unknown_booking" });
  });

  it("5. a shipment stuck in booking is reconciled the same way", async () => {
    const order = await newOrder();
    const stuck = await inA(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: INVOICE, attempt: 1, status: "booking", active: true,
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12" }, codAmount: 1060,
    }));
    adoptFixtures();
    const out = await reconcile(stuck._id);
    expect(out.result).toBe("adopted");
    expect(await load(stuck._id)).toMatchObject({ status: "in_transit", consignmentId: "1424107" });
  });

  it("6. a booked shipment is skipped with no HTTP", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const { shipment } = await book(order._id);
    const out = await reconcile(shipment._id);
    expect(out.result).toBe("skipped");
    expect(out.shipment.status).toBe("booked");
    expect((await load(shipment._id)).reconcile.tries).toBe(0);
  });

  it("7. two concurrent reconciles adopt once: one booked event, one Order write, no create_order (F10)", async () => {
    const { shipment } = await unknownBooking();
    // Whether the second reconcile looks up before or after the first settles depends on
    // timing under load, so the lookups are persisted: the assertions are on writes, not reads.
    nock(ORIGIN).persist().get(STATUS).reply(...reply("status_by_invoice"));
    nock(ORIGIN).persist().get(TRACKINGS).reply(...reply("trackings"));
    const create = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const updateOne = spy(Order, "updateOne");

    const results = await Promise.all([reconcile(shipment._id), reconcile(shipment._id)]);
    const kinds = results.map((r) => r.result).sort();
    expect(kinds).toContain("adopted");
    kinds.forEach((k) => expect(["adopted", "skipped"]).toContain(k));

    expect(await countBooked(shipment._id)).toBe(1);
    expect(updateOne).toHaveBeenCalledTimes(1);
    expect(create.isDone()).toBe(false);
    expect(nock.pendingMocks().filter((m) => m.includes("create_order"))).toHaveLength(1);
    expect(await load(shipment._id)).toMatchObject({ status: "in_transit", consignmentId: "1424107" });
  });

  it("7b. two concurrent reconciles of a not-found invoice: exactly one lookup and one create_order (lease, I1)", async () => {
    const { shipment } = await unknownBooking();
    let lookups = 0;
    nock(ORIGIN).persist().get(STATUS).delay(150).reply(() => {
      lookups += 1;
      return [404, { message: "Not found" }];
    });
    const resent = [];
    nock(ORIGIN).persist().post(CREATE, (body) => {
      resent.push(body);
      return true;
    }).reply(...reply("create_order.success"));

    const results = await Promise.all([reconcile(shipment._id), reconcile(shipment._id)]);
    expect(results.map((r) => r.result).sort()).toEqual(["retried_booked", "skipped"]);
    expect(lookups).toBe(1);
    expect(resent).toHaveLength(1);
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "booked", reconcile: { tries: 1, leaseUntil: null } });
  });

  it("7c. a held lease skips with no HTTP and spends no try; an expired lease is taken over and cleared", async () => {
    const { shipment } = await unknownBooking();
    const at = new Date();
    await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { "reconcile.leaseUntil": new Date(at.getTime() + 60000) } }));
    // net connect is off and nothing is mocked: any Steadfast call would throw
    const held = await reconcile(shipment._id, { now: () => at });
    expect(held).toMatchObject({ result: "skipped", leased: true });
    expect((await load(shipment._id)).reconcile.tries).toBe(0);

    await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { "reconcile.leaseUntil": new Date(at.getTime() - 1) } }));
    nock(ORIGIN).get(STATUS).reply(503, { message: "busy" });
    const taken = await reconcile(shipment._id, { now: () => at });
    expect(taken.result).toBe("undetermined");
    expect(await load(shipment._id)).toMatchObject({ reconcile: { tries: 1, leaseUntil: null } });
  });

  it("7d. a retry in flight: grace nextAt and the lease keep the sweeper and a forced reconcile away (I1)", async () => {
    const { sweepReconcile } = require("../../src/jobs/courierReconcileSweep.job");
    const { shipment } = await failedBooking();
    // An old failed document whose reconcile.nextAt is null, as the worker leaves it
    const old = new Date(Date.now() - 60 * 60000);
    await Shipment.collection.updateOne({ _id: shipment._id }, { $set: { createdAt: old, "reconcile.nextAt": null } });

    const sent = [];
    const inFlightGate = gate();
    nock(ORIGIN).post(CREATE, (body) => {
      sent.push(body);
      return true;
    }).reply(inFlightGate.reply(() => reply("create_order.success")));
    const pending = retry(shipment._id);
    const { eventually } = require("../helpers/wait");
    const inFlight = await eventually(async () => {
      const s = await load(shipment._id);
      if (s.status !== "booking") throw new Error("not flipped yet");
      return s;
    });
    expect(inFlight.reconcile.nextAt.getTime()).toBeGreaterThanOrEqual(Date.now() + 30000);
    expect(inFlight.reconcile.leaseUntil.getTime()).toBeGreaterThan(Date.now());

    const schedule = jest.fn(async () => true);
    const out = await sweepReconcile({ now: new Date(), redis: { set: async () => "OK" }, schedule });
    expect(out).toEqual({ result: "done", queued: 0 });
    expect(schedule).not.toHaveBeenCalled();

    const forced = await reconcile(shipment._id, { force: true });
    expect(forced).toMatchObject({ result: "skipped", leased: true });

    inFlightGate.open();
    const done = await pending;
    expect(done.outcome).toBe("booked");
    expect(sent).toHaveLength(1);
    expect((await load(shipment._id)).reconcile.leaseUntil).toBeNull();
  });

  it("8. retry a failed booking on the same document and invoice", async () => {
    const { order, shipment } = await failedBooking();
    await inA(() => Order.updateOne({ _id: order._id }, { $set: { "shippingInfo.phone": "01812345678" } }));
    const sent = [];
    captureCreate(sent);

    const out = await retry(shipment._id);
    expect(out.outcome).toBe("booked");
    expect(String(out.shipment._id)).toBe(String(shipment._id));
    expect(out.shipment.invoice).toBe(INVOICE);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({ ...REQUEST_BODY, recipient_phone: "01812345678" });

    const all = await inA(() => Shipment.find({}).lean());
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "booked", active: true, error: null, attempt: 1, recipient: { phone: "01812345678" } });
    const evs = await events(shipment._id);
    const note = evs.find((e) => e.text === "Booking retried");
    expect(note).toMatchObject({ type: "note", source: "dashboard" });
    expect(note.dedupeKey).toMatch(/^retry:/);
    expect(note.actor).toEqual({ userId: actor.id, name: "Owner" });
  });

  it("8b. a retry Steadfast rejects again leaves the same document failed", async () => {
    const { shipment } = await failedBooking();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const err = await retry(shipment._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
    expect(err.data.shipmentId).toBe(String(shipment._id));
    expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
    expect(await load(shipment._id)).toMatchObject({ status: "failed", active: false });
  });

  it("8c. a retry whose order now breaks Steadfast's limits is refused locally and stays failed", async () => {
    const { order, shipment } = await failedBooking();
    await inA(() => Order.updateOne({ _id: order._id }, { $set: { "shippingInfo.address": "A".repeat(491) } }));
    const err = await retry(shipment._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    expect(err.data.shipmentId).toBe(String(shipment._id));
    expect(await load(shipment._id)).toMatchObject({ status: "failed", active: false });
  });

  it("8d. a retry of an order no longer bookable is not eligible", async () => {
    const { order, shipment } = await failedBooking();
    await inA(() => Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Pending" } }));
    const err = await retry(shipment._id).catch((e) => e);
    expect(err).toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE", statusCode: 422 });
    expect(err.data.reasons.map((r) => r.code)).toEqual(["ORDER_STATUS"]);
    expect((await load(shipment._id)).status).toBe("failed");
  });

  describe("9. retry guards", () => {
    it("a booked shipment is not retried", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const { shipment } = await book(order._id);
      const err = await retry(shipment._id).catch((e) => e);
      expect(err).toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE", statusCode: 422 });
      expect(err.data.reasons[0].code).toBe("NOT_FAILED");
    });

    it("two concurrent retries: one booked, one SHIPMENT_EXISTS, one HTTP call", async () => {
      const { shipment } = await failedBooking();
      const sent = [];
      captureCreate(sent);
      const results = await Promise.allSettled([retry(shipment._id), retry(shipment._id)]);
      const ok = results.filter((r) => r.status === "fulfilled");
      const bad = results.filter((r) => r.status === "rejected");
      expect(ok).toHaveLength(1);
      expect(ok[0].value.outcome).toBe("booked");
      expect(bad).toHaveLength(1);
      expect(bad[0].reason).toMatchObject({ code: "SHIPMENT_EXISTS", statusCode: 409 });
      expect(bad[0].reason.data.shipmentId).toBe(String(shipment._id));
      expect(sent).toHaveLength(1);
      expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
    });

    it("another active shipment for the order blocks the retry", async () => {
      const { order, shipment } = await failedBooking();
      const other = await inA(() => Shipment.create({
        order: order._id, provider: "steadfast", invoice: `${INVOICE}-R1`, attempt: 2, status: "booked", active: true,
        recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12" }, codAmount: 1060,
      }));
      const err = await retry(shipment._id).catch((e) => e);
      expect(err).toMatchObject({ code: "SHIPMENT_EXISTS", statusCode: 409 });
      expect(err.data).toEqual({ shipmentId: String(other._id), status: "booked" });
      expect((await load(shipment._id)).status).toBe("failed");
    });

    it("a missing shipment is a 404", async () => {
      await expect(retry(new Shipment()._id)).rejects.toMatchObject({ statusCode: 404 });
    });

    it("a COD change still needs a reason and the edit permission", async () => {
      const { shipment } = await failedBooking();
      await expect(retry(shipment._id, { overrides: { codAmount: 1000, codReason: "x" } }))
        .rejects.toMatchObject({ statusCode: 403 });
      const sent = [];
      captureCreate(sent);
      const out = await retry(shipment._id, { overrides: { codAmount: 1000, codReason: "Paid 60" }, canOverrideCod: true });
      expect(out.outcome).toBe("booked");
      expect(sent[0].cod_amount).toBe(1000);
      expect(out.shipment.codOverride).toMatchObject({ original: 1060, reason: "Paid 60" });
    });
  });

  it("10. retry while the store is paused is refused before HTTP and the shipment stays failed", async () => {
    const { shipment } = await failedBooking();
    await inA(() => integrationState.recordAccountEvent("steadfast", { type: "auth_failed" }));
    // No interceptor and net disabled: any call would surface as a network failure, not this code
    const err = await retry(shipment._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(await load(shipment._id)).toMatchObject({ status: "failed", active: false });
  });

  it("10b. retry with the kill switch on is COURIER_DISABLED", async () => {
    const { shipment } = await failedBooking();
    process.env.COURIER_STEADFAST_ENABLED = "false";
    await expect(retry(shipment._id)).rejects.toMatchObject({ code: "COURIER_DISABLED", statusCode: 503 });
    expect((await load(shipment._id)).status).toBe("failed");
  });

  it("11. tenant isolation: B can neither reconcile nor retry A's shipment", async () => {
    await connect(B);
    const { shipment } = await unknownBooking();
    const out = await inB(() => service.reconcile(shipment._id));
    expect(out.result).toBe("skipped");
    await expect(inB(() => service.retry(shipment._id, { actor }))).rejects.toMatchObject({ statusCode: 404 });
    expect(nock.pendingMocks()).toEqual([]);
    expect(await load(shipment._id)).toMatchObject({ status: "unknown_booking", reconcile: { tries: 0 } });
  });
});
