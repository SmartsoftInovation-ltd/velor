const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { courierQueue } = require("../../src/queues/courier.queue");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
const BALANCE = "/api/v1/get_balance";
const INVOICE = "SL-1A2B3C4D";
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};

// The fixture order from sprint-02-tasks.md Global Constraints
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

const ACCEPTED_MESSAGE = "Steadfast is slow to answer; we are checking the booking";

describe("shipment service: reconcile enqueue and courier events", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  let publishSpy;
  const spies = [];
  const spy = (obj, name) => {
    const s = jest.spyOn(obj, name);
    spies.push(s);
    return s;
  };
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = () => api(ctx.server, { token: tokenFor(ownerA), tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const newOrder = (inT = inA, over) => inT(() => Order.create(fixtureOrder(over)));
  const load = (id) => inA(() => Shipment.findById(id).lean());

  const connect = async (tenant, extra = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
      courierV2: true,
      ...extra,
    });
    settings.clearSettingsCache();
  };

  const published = (event) =>
    publishSpy.mock.calls.filter((c) => c[1] === event).map(([tenantId, , payload]) => ({ tenantId: String(tenantId), payload }));
  const shipmentEvents = () => published(courierEvents.EVENTS.SHIPMENT_UPDATED);
  const healthEvents = () => published(courierEvents.EVENTS.INTEGRATION_STATUS);
  const jobsFor = async (id) => (await courierQueue.getDelayed()).filter((j) => j.data.shipmentId === String(id));
  const warnings = () => console.warn.mock.calls.map((args) => args.map(String).join(" "));

  const book = (as, orderId) => as().post("/shipments").send({ orderId: String(orderId) });
  const bookWithTimeout = async (orderId) => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
    const res = await book(asA, orderId);
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
    return res;
  };
  const expectAccepted = (res) => {
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ statusCode: 202, message: ACCEPTED_MESSAGE });
    expect(res.body.data).toMatchObject({ status: "unknown_booking", invoice: INVOICE, consignmentId: null, trackingCode: null });
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    publishSpy = jest.spyOn(courierEvents, "publish");
    console.warn.mockClear();
  });
  afterEach(() => {
    nock.cleanAll();
    // Only spies this file made; restoreAllMocks would lift the harness's console silencing
    publishSpy.mockRestore();
    spies.splice(0).forEach((s) => s.mockRestore());
  });

  it("1. a 201 booking publishes the booked shipment to its own store and queues no reconcile", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const res = await book(asA, order._id);
    expect(res.status).toBe(201);

    const evs = shipmentEvents();
    expect(evs).toHaveLength(1);
    expect(evs[0]).toEqual({
      tenantId: String(A._id),
      payload: expect.objectContaining({
        shipmentId: res.body.data.id, orderId: String(order._id), status: "booked", trackingCode: "15BAEB8A",
      }),
    });
    expect(await jobsFor(res.body.data.id)).toEqual([]);
  });

  it("2. a 202 booking queues one reconcile in a minute, records nextAt and publishes unknown_booking", async () => {
    const order = await newOrder();
    const res = await bookWithTimeout(order._id);
    expectAccepted(res);

    const jobs = await jobsFor(res.body.data.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].name).toBe("reconcile");
    expect(jobs[0].opts.delay).toBe(60000);
    expect(jobs[0].data).toEqual({ shipmentId: res.body.data.id, tenantId: String(A._id) });
    expect((await load(res.body.data.id)).reconcile.nextAt).toBeInstanceOf(Date);

    const evs = shipmentEvents();
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ tenantId: String(A._id), payload: { shipmentId: res.body.data.id, status: "unknown_booking" } });
  });

  it("3. a FINALIZE_FAILED booking (BUG-073 recovery) also queues one reconcile", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    // The booking's write and the follow-up's save of the kept answer both fail (review H2)
    spy(Order, "updateOne").mockRejectedValueOnce(new Error("boom")).mockRejectedValueOnce(new Error("boom"));
    const res = await book(asA, order._id);
    expect(res.status).toBe(202);
    const s = await load(res.body.data.id);
    expect(s.error.code).toBe("FINALIZE_FAILED");
    expect(await jobsFor(res.body.data.id)).toHaveLength(1);
    // The rolled-back booked write was never announced, only the unknown state
    expect(shipmentEvents().map((e) => e.payload.status)).toEqual(["unknown_booking"]);
  });

  it("4. a 400 rejection publishes failed and queues no job", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const res = await book(asA, order._id);
    expect(res.status).toBe(422);
    const id = res.body.data.shipmentId;
    expect(shipmentEvents()).toEqual([{ tenantId: String(A._id), payload: expect.objectContaining({ shipmentId: id, status: "failed" }) }]);
    expect(await jobsFor(id)).toEqual([]);
  });

  it("5. a retry that times out queues a reconcile; the flip to booking is published before the settle", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const id = (await book(asA, order._id)).body.data.shipmentId;
    publishSpy.mockClear();

    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
    const res = await asA().post(`/shipments/${id}/retry`).send({});
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
    expect(res.status).toBe(202);

    expect(shipmentEvents().map((e) => e.payload.status)).toEqual(["booking", "unknown_booking"]);
    const jobs = await jobsFor(id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].opts.delay).toBe(60000);
  });

  it("6. an enqueue failure is invisible: the 202 answer is the same and the warning is fixed text", async () => {
    const add = spy(courierQueue, "add").mockRejectedValue(new Error("redis down 01712345678"));
    const order = await newOrder();
    const res = await bookWithTimeout(order._id);
    expectAccepted(res);
    expect(add).toHaveBeenCalledTimes(1);
    // nextAt keeps the booking's in-flight grace (no job was queued); the sweeper takes the
    // shipment once that grace is long past
    const s = await load(res.body.data.id);
    expect(s.reconcile.nextAt.getTime()).toBeGreaterThan(Date.now());
    expect(s.reconcile.leaseUntil).toBeNull();
    const lines = warnings().filter((w) => w.startsWith("[Courier:queue]"));
    expect(lines).toEqual([`[Courier:queue] reconcile enqueue failed shipment=${res.body.data.id}`]);
    expect(warnings().join("\n")).not.toContain("redis down");
  });

  it("7. a publish failure is invisible: a 201 booking still answers 201", async () => {
    const { cache } = require("../../src/config/redis.config");
    const redisPublish = spy(cache, "publish").mockRejectedValue(new Error("redis down"));
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const res = await book(asA, order._id);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe("booked");
    expect(redisPublish).toHaveBeenCalled();
    expect(warnings()).toContain("[Courier:events] publish failed");
  });

  it("8. integration status: a 401 booking, a key change and a successful test each publish once", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.401"));
    const res = await book(asA, order._id);
    expect(res.body.code).toBe("COURIER_AUTH_FAILED");
    expect(healthEvents()).toEqual([{
      tenantId: String(A._id),
      payload: { provider: "steadfast", authStatus: "failed", pausedUntil: null, pauseReason: "auth", providerSuspended: null, alerts: [] },
    }]);

    publishSpy.mockClear();
    await asA().patch("/courier/settings/steadfast").send({ apiKey: "seller-api-key-0099" }).expect(200);
    expect(healthEvents()).toEqual([{
      tenantId: String(A._id),
      payload: { provider: "steadfast", authStatus: "unknown", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [] },
    }]);

    publishSpy.mockClear();
    nock(ORIGIN).get(BALANCE).twice().reply(...reply("balance"));
    await asA().post("/courier/settings/steadfast/test").expect(200);
    expect(healthEvents()).toEqual([{
      tenantId: String(A._id),
      payload: { provider: "steadfast", authStatus: "ok", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [] },
    }]);

    // Within the success debounce: ok -> ok writes and publishes nothing
    publishSpy.mockClear();
    await asA().post("/courier/settings/steadfast/test").expect(200);
    expect(healthEvents()).toEqual([]);
  });

  it("9. tenant isolation: a booking in othershop publishes only with othershop's tenant id", async () => {
    const order = await newOrder((fn) => runForTenant(B._id, fn));
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const res = await book(asB, order._id);
    expect(res.status).toBe(201);
    const tenants = publishSpy.mock.calls.map((c) => String(c[0]));
    expect(tenants.length).toBeGreaterThan(0);
    expect(new Set(tenants)).toEqual(new Set([String(B._id)]));
  });
});
