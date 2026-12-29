const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { createUserIn } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const CourierReturn = require("../../src/models/courierReturn.model");
const service = require("../../src/service/couriers/shipment.service");
const integrationState = require("../../src/service/couriers/courierIntegrationState.service");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CREATE = "/api/v1/create_order";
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
  invoiceId: "SL-1A2B3C4D",
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
  ...over,
});

const bookedResult = {
  outcome: "booked",
  consignmentId: "1424107",
  trackingCode: "15BAEB8A",
  trackingLink: "https://steadfast.com.bd/tl/a1b2c3d4",
  providerStatus: "in_review",
  serviceAlert: null,
};

const untouchedCourier = { name: null, trackingId: null, rawResponse: null, status: "pending", shipmentId: null, consignmentId: null, updatedAt: null, lastAutoStatus: null };

describe("shipment.service bookOne and finalizeBooked", () => {
  useIntegrationApp();
  let A;
  let B;
  let owner;
  let actor;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const spies = [];
  const spy = (obj, name) => {
    const s = jest.spyOn(obj, name);
    spies.push(s);
    return s;
  };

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
  const newOrder = (over) => inA(() => Order.create(fixtureOrder(over)));
  const secondOrder = () => newOrder({ invoiceId: "SL-22222222" });
  const book = (orderId, opts = {}) => inA(() => service.bookOne(orderId, { actor, ...opts }));
  const shipments = () => inA(() => Shipment.find({}).lean());
  const eventKeys = (shipmentId) =>
    inA(() => ShipmentEvent.find({ shipment: shipmentId }).sort({ _id: 1 }).lean()).then((evs) => evs.map((e) => e.dedupeKey));
  const orderCourier = (id) => inA(() => Order.findById(id).lean()).then((o) => o.courier);

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await connect(A);
    owner = await createUserIn(A, { owner: true });
    actor = { id: owner._id, name: "Owner" };
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    // restoreAllMocks would also lift the harness's console silencing
    spies.forEach((s) => s.mockRestore());
    spies.length = 0;
  });

  it("1. happy path: books, finalizes in one transaction, logs the call (FR-SH-2)", async () => {
    const order = await newOrder();
    const sf = nock(ORIGIN).post(CREATE, REQUEST_BODY).reply(...reply("create_order.success"));

    const result = await book(order._id);
    expect(result.outcome).toBe("booked");
    expect(sf.isDone()).toBe(true);

    const [s] = await shipments();
    expect(s).toMatchObject({
      status: "booked", active: true, consignmentId: "1424107", trackingCode: "15BAEB8A",
      trackingLink: "https://steadfast.com.bd/tl/a1b2c3d4", providerStatus: "in_review", codAmount: 1060,
      invoice: "SL-1A2B3C4D", attempt: 1, source: "dashboard", error: null, codOverride: null,
    });
    expect(s.bookedAt).toBeInstanceOf(Date);
    expect(s.sync.nextPollAt).toBeInstanceOf(Date);
    expect(String(s.createdBy)).toBe(String(owner._id));
    expect(String(result.shipment._id)).toBe(String(s._id));
    expect(await eventKeys(s._id)).toEqual(["booking:requested:0", "booking:booked"]);

    const courier = await orderCourier(order._id);
    expect(courier).toMatchObject({ name: "steadfast", trackingId: "15BAEB8A", status: "booked", consignmentId: "1424107", rawResponse: null });
    expect(String(courier.shipmentId)).toBe(String(s._id));
    expect(courier.updatedAt).toBeInstanceOf(Date);
    const fresh = await inA(() => Order.findById(order._id).lean());
    expect(fresh.orderStatus).toBe("Confirmed");

    const st = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(st.authStatus).toBe("ok");
    const logs = await inA(() => CourierApiLog.find({}).lean());
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ operation: "create_order", ok: true });
    expect(String(logs[0].shipment)).toBe(String(s._id));

    const ev = await inA(() => ShipmentEvent.findOne({ dedupeKey: "booking:requested:0" }).lean());
    expect(ev).toMatchObject({ type: "booking", source: "dashboard", status: "booking", text: "Booking sent to Steadfast" });
    expect(ev.actor).toEqual({ userId: owner._id, name: "Owner" });
  });

  it("2. a service alert is stored with its own event", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.service_alert"));
    const result = await book(order._id);
    expect(result.outcome).toBe("booked");
    const [s] = await shipments();
    expect(s.status).toBe("booked");
    expect(s.serviceAlert).toMatchObject({ code: "DELAYED_DELIVERY", message: "Deliveries may be delayed in your area." });
    expect(s.serviceAlert.at).toBeInstanceOf(Date);
    const ev = await inA(() => ShipmentEvent.findOne({ dedupeKey: "service_alert:booking" }).lean());
    expect(ev).toMatchObject({ type: "service_alert", text: "Deliveries may be delayed in your area." });
  });

  it("3. a Steadfast 400 is a validation failure on a failed shipment", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
    expect(err.data.fields.recipient_phone).toEqual(expect.anything());
    expect(err.data.fieldSource).toBe("provider");
    const [s] = await shipments();
    expect(err.data.shipmentId).toBe(String(s._id));
    expect(s).toMatchObject({ status: "failed", active: false });
    expect(s.error).toMatchObject({ code: "COURIER_VALIDATION_FAILED", httpStatus: 400 });
    expect(await orderCourier(order._id)).toEqual(untouchedCourier);
  });

  it("4. a local validation failure creates no shipment and makes no call", async () => {
    const order = await newOrder({ shippingInfo: { ...fixtureOrder().shippingInfo, address: "A".repeat(491) } });
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
    expect(err.data.fields["recipient.address"]).toEqual(expect.any(String));
    expect(err.data.shipmentId).toBeNull();
    expect(await shipments()).toEqual([]);
  });

  it("5. an ineligible order is refused with its reasons", async () => {
    const order = await newOrder({ orderStatus: "Pending" });
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE", statusCode: 422 });
    expect(err.data.reasons[0].code).toBe("ORDER_STATUS");
    expect(await shipments()).toEqual([]);
  });

  it("final I4: an order with a received courier return is refused (422 RETURN_RECEIVED) with no call; preview, Ready and retry say the same", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const failed = await book(order._id).catch((e) => e);
    expect(failed.data.shipmentId).toEqual(expect.any(String));
    // Staff received a return of this order: its stock is back on the shelf
    await inA(() => CourierReturn.create({ orderId: order._id, product: owner._id, receivedQuantity: 1, courierName: "steadfast" }));
    const sf = nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));

    const retried = await inA(() => service.retry(failed.data.shipmentId, { actor })).catch((e) => e);
    expect(retried).toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE", statusCode: 422 });
    expect(retried.data.reasons[0]).toEqual({ code: "RETURN_RECEIVED", message: "A return of this order was already received into stock. Create a new order to send it again." });

    const fresh = await newOrder({ invoiceId: "SL-RR000001" });
    await inA(() => CourierReturn.create({ orderId: fresh._id, product: owner._id, receivedQuantity: 1, courierName: "steadfast" }));
    const err = await book(fresh._id).catch((e) => e);
    expect(err).toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE", statusCode: 422 });
    expect(err.data.reasons.map((r) => r.code)).toEqual(["RETURN_RECEIVED"]);
    expect(sf.isDone()).toBe(false);
    expect((await shipments()).map((s) => s.status)).toEqual(["failed"]);

    const preview = await inA(() => service.previewBooking(fresh._id));
    expect(preview).toMatchObject({ eligible: false });
    expect(preview.reasons.map((r) => r.code)).toEqual(["RETURN_RECEIVED"]);
    const { items } = await inA(() => service.listReady({}));
    const row = items.find((i) => String(i.order._id) === String(fresh._id));
    expect(row).toMatchObject({ eligible: false });
    expect(row.reasons.map((r) => r.code)).toEqual(["RETURN_RECEIVED"]);
  });

  it("6. a second booking of a booked order is a 409 with no second call", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const first = await book(order._id);
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "SHIPMENT_EXISTS", statusCode: 409 });
    expect(err.data).toEqual({ shipmentId: String(first.shipment._id), status: "booked" });
    expect(await shipments()).toHaveLength(1);
  });

  it("6b. a failed shipment blocks a fresh booking (retry it instead)", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
    const failed = await book(order._id).catch((e) => e);
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "SHIPMENT_EXISTS", statusCode: 409 });
    expect(err.data).toEqual({ shipmentId: failed.data.shipmentId, status: "failed" });
  });

  it("7. two parallel bookings: one Steadfast call, one shipment, one 409 (FR-SH-3)", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).once().delay(300).reply(...reply("create_order.success"));
    const results = await Promise.allSettled([book(order._id), book(order._id)]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0].value.outcome).toBe("booked");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: "SHIPMENT_EXISTS", statusCode: 409 });
    expect(await shipments()).toHaveLength(1);
    expect(nock.isDone()).toBe(true);
  });

  it("8. a 401 fails the shipment and pauses the store before any further call", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.401"));
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_AUTH_FAILED", statusCode: 502 });
    const [s] = await shipments();
    expect(err.data.shipmentId).toBe(String(s._id));
    expect(s).toMatchObject({ status: "failed", active: false });
    expect(s.error).toMatchObject({ code: "COURIER_AUTH_FAILED", httpStatus: null });
    const st = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(st.authStatus).toBe("failed");

    const other = await secondOrder();
    await expect(book(other._id)).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(await shipments()).toHaveLength(1);
  });

  it("9. a 429 locks the key out; the next order is refused before HTTP", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.429_lockout"));
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_RATE_LIMITED", statusCode: 503 });
    expect(Date.parse(err.data.retryAt)).toBeGreaterThan(Date.now());
    expect(err.data.shipmentId).toEqual(expect.any(String));
    const st = await inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(st.pauseReason).toBe("lockout");
    expect(await testRedis().keys("p:courier:steadfast:pause:*")).toHaveLength(1);

    const other = await secondOrder();
    await expect(book(other._id)).rejects.toMatchObject({ code: "COURIER_RATE_LIMITED" });
    expect(await shipments()).toHaveLength(1);
  });

  it("10. a suspension fails this booking and stops the next one inside the client", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.suspended"));
    const err = await book(order._id).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_SUSPENDED", statusCode: 503 });
    expect(err.data.alert).toEqual(expect.any(String));
    const [first] = await shipments();
    expect(first.status).toBe("failed");

    // No interceptor and net disabled: any create_order request would throw a network error
    const other = await secondOrder();
    const err2 = await book(other._id).catch((e) => e);
    expect(err2).toMatchObject({ code: "COURIER_SUSPENDED" });
    const second = await inA(() => Shipment.findOne({ order: other._id }).lean());
    expect(second).toMatchObject({ status: "failed", active: false });
    expect(second.error.code).toBe("COURIER_SUSPENDED");
    expect(err2.data.shipmentId).toBe(String(second._id));
  });

  describe("11. an uncertain answer leaves an unknown_booking (FR-SH-4)", () => {
    const expectUnknown = async (result, code) => {
      expect(result.outcome).toBe("unknown");
      const [s] = await shipments();
      expect(s).toMatchObject({ status: "unknown_booking", active: true });
      expect(s.error.code).toBe(code);
      expect(String(result.shipment._id)).toBe(String(s._id));
      return s;
    };

    it("a timeout", async () => {
      process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
      const s = await expectUnknown(await book(order._id), "COURIER_UNAVAILABLE");
      expect(await eventKeys(s._id)).toEqual(["booking:requested:0", expect.stringMatching(/^booking:unknown:/)]);
      const evs = await inA(() => ShipmentEvent.find({ shipment: s._id }).sort({ _id: 1 }).lean());
      expect(evs[1]).toMatchObject({
        type: "booking",
        status: "unknown_booking",
        text: "Steadfast did not answer while booking; checking whether the parcel exists",
      });
    });

    it("a 500", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).reply(500, { status: 500, message: "Server Error" });
      await expectUnknown(await book(order._id), "COURIER_UNAVAILABLE");
    });

    it("a duplicate invoice", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.duplicate"));
      await expectUnknown(await book(order._id), "COURIER_DUPLICATE_INVOICE");
    });
  });

  it("12. Steadfast booked but our transaction failed: unknown, rolled back, left for reconcile", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    // The booking's write and the follow-up's save of the kept answer both fail (review H2)
    spy(Order, "updateOne").mockRejectedValueOnce(new Error("boom")).mockRejectedValueOnce(new Error("boom"));
    const result = await book(order._id);
    expect(result.outcome).toBe("unknown");
    const [s] = await shipments();
    expect(s).toMatchObject({ status: "unknown_booking", active: true, consignmentId: null });
    expect(s.error.code).toBe("FINALIZE_FAILED");
    expect(s.pendingBooking).toMatchObject({ consignmentId: "1424107", trackingCode: "15BAEB8A" });
    const keys = await eventKeys(s._id);
    expect(keys).not.toContain("booking:booked");
    expect(await orderCourier(order._id)).toEqual(untouchedCourier);
  });

  it("12b. a failed health write after Steadfast booked never breaks the booking", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    spy(integrationState, "recordSuccess").mockRejectedValueOnce(new Error("state down"));
    const result = await book(order._id);
    expect(result.outcome).toBe("booked");
    const [s] = await shipments();
    expect(s).toMatchObject({ status: "booked", consignmentId: "1424107" });
    expect((await orderCourier(order._id)).trackingId).toBe("15BAEB8A");
    const warned = console.warn.mock.calls.filter(([m]) => m === "[Courier:state] write failed");
    expect(warned.length).toBeGreaterThan(0);
    expect(warned.every((args) => args.length === 1)).toBe(true);
  });

  it("13. finalizeBooked twice is a no-op the second time", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const { shipment } = await book(order._id);
    const before = await inA(() => ShipmentEvent.countDocuments({}));
    const updateOne = spy(Order, "updateOne");
    const again = await inA(() => service.finalizeBooked(shipment, bookedResult, { actor }));
    expect(again).toMatchObject({ status: "booked", consignmentId: "1424107" });
    expect(String(again._id)).toBe(String(shipment._id));
    expect(await inA(() => ShipmentEvent.countDocuments({}))).toBe(before);
    expect(updateOne).not.toHaveBeenCalled();
  });

  it("13b. failure events never collide: unknown twice, then a retried booking that fails again (F2)", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(500, { status: 500 });
    const { shipment } = await book(order._id);
    const err = { code: "COURIER_UNAVAILABLE", message: "x", httpStatus: 502 };
    await inA(() => service.markUnknown(shipment, err));
    // What a retry does to the same document before it calls Steadfast again
    await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { status: "booking", active: true } }));
    await inA(() => service.markFailed(shipment, err));
    await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { status: "booking", active: true } }));
    await inA(() => service.markFailed(shipment, err));
    const keys = await eventKeys(shipment._id);
    expect(keys.filter((k) => k.startsWith("booking:unknown:"))).toHaveLength(2);
    expect(keys.filter((k) => k.startsWith("booking:failed:"))).toHaveLength(2);
    expect(new Set(keys).size).toBe(keys.length);
    const s = await inA(() => Shipment.findById(shipment._id).lean());
    expect(s).toMatchObject({ status: "failed", active: false });
  });

  it("13c. markFailed is a no-op on a booked shipment", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const { shipment } = await book(order._id);
    const out = await inA(() => service.markFailed(shipment, { code: "COURIER_UNAVAILABLE", message: "x" }));
    expect(out.status).toBe("booked");
    expect(await eventKeys(shipment._id)).toEqual(["booking:requested:0", "booking:booked"]);
  });

  describe("14. kill switches", () => {
    it("COURIER_STEADFAST_ENABLED=false", async () => {
      process.env.COURIER_STEADFAST_ENABLED = "false";
      const order = await newOrder();
      await expect(book(order._id)).rejects.toMatchObject({ code: "COURIER_DISABLED", statusCode: 503 });
      expect(await shipments()).toEqual([]);
    });

    it("bookingEnabled:false", async () => {
      await connect(A, { bookingEnabled: false });
      const order = await newOrder();
      await expect(book(order._id)).rejects.toMatchObject({ code: "COURIER_DISABLED", statusCode: 503 });
      expect(await shipments()).toEqual([]);
    });
  });

  describe("15. COD override", () => {
    const overrides = { codAmount: 1000, codReason: "Paid 60 by bKash" };

    it("sends the new amount and records who changed it and why", async () => {
      const order = await newOrder();
      const sf = nock(ORIGIN).post(CREATE, { ...REQUEST_BODY, cod_amount: 1000 }).reply(...reply("create_order.success"));
      const result = await book(order._id, { overrides, canOverrideCod: true });
      expect(result.outcome).toBe("booked");
      expect(sf.isDone()).toBe(true);
      const [s] = await shipments();
      expect(s.codAmount).toBe(1000);
      expect(s.codOverride).toEqual({ original: 1060, reason: "Paid 60 by bKash", by: owner._id });
      const ev = await inA(() => ShipmentEvent.findOne({ dedupeKey: "cod_override:0" }).lean());
      expect(ev).toMatchObject({ type: "cod_override", text: "COD changed from 1060 to 1000: Paid 60 by bKash" });
    });

    it("is refused without a reason", async () => {
      const order = await newOrder();
      await expect(book(order._id, { overrides: { codAmount: 1000 }, canOverrideCod: true }))
        .rejects.toMatchObject({ statusCode: 400 });
      await expect(book(order._id, { overrides: { codAmount: 1000, codReason: "  " }, canOverrideCod: true }))
        .rejects.toMatchObject({ statusCode: 400 });
      expect(await shipments()).toEqual([]);
    });

    it("is refused without the courier-delivery edit permission", async () => {
      const order = await newOrder();
      await expect(book(order._id, { overrides })).rejects.toMatchObject({ statusCode: 403 });
      expect(await shipments()).toEqual([]);
    });
  });

  it("16. tenant isolation: B cannot book or see A's order", async () => {
    await connect(B);
    const order = await newOrder();
    await expect(inB(() => service.bookOne(order._id, { actor }))).rejects.toMatchObject({ statusCode: 404 });
    expect(await inB(() => CourierIntegrationState.countDocuments({}))).toBe(0);
    expect(await inB(() => Shipment.countDocuments({}))).toBe(0);

    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const { shipment } = await book(order._id);
    expect(await inB(() => Shipment.findById(shipment._id).lean())).toBeNull();
    expect(await inB(() => Shipment.countDocuments({}))).toBe(0);
  });

  it("17. no secret reaches the console, an error or a stored document", async () => {
    const methods = ["log", "info", "warn", "error", "debug"];
    const consoleSpies = methods.map((m) => {
      const already = jest.isMockFunction(console[m]);
      const s = already ? console[m] : spy(console, m).mockImplementation(() => {});
      return { s, start: s.mock.calls.length };
    });
    const errors = [];

    // case 1
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    await book((await newOrder())._id);
    // case 11
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
    await book((await newOrder({ invoiceId: "SL-33333333" }))._id);
    // case 8
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.401"));
    errors.push(await book((await secondOrder())._id).catch((e) => e));
    errors.push(await book((await newOrder({ invoiceId: "SL-44444444" }))._id).catch((e) => e));

    const texts = [];
    consoleSpies.forEach(({ s, start }) => s.mock.calls.slice(start).forEach((args) => texts.push(JSON.stringify(args, (k, v) => (v instanceof Error ? `${v.message} ${v.stack}` : v)))));
    errors.forEach((e) => {
      expect(e).toBeInstanceOf(Error);
      texts.push(e.message, JSON.stringify(e.data));
    });
    const docs = await inA(async () => [
      ...(await Shipment.find({}).lean()),
      ...(await ShipmentEvent.find({}).lean()),
      ...(await CourierApiLog.find({}).lean()),
    ]);
    expect(docs.length).toBeGreaterThan(5);
    texts.push(JSON.stringify(docs));
    const all = texts.join("\n");
    expect(all).not.toContain(TEST_KEYS.apiKey);
    expect(all).not.toContain(TEST_KEYS.secretKey);
  });
});
