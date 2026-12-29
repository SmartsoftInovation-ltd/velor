const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory, forTenant } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, statusFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Product = require("../../src/models/product.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { auditQueue } = require("../../src/queues/audit.queue");
const sync = require("../../src/service/couriers/shipmentSync.service");
const auto = require("../../src/service/couriers/courierOrderStatus");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const CID = "1424107";
const STATUS = `/api/v1/status_by_cid/${CID}`;
const HOUR = 3600000;
let seq = 0;

describe("courierOrderStatus (pure)", () => {
  it("9. ORDER_RANK runs Pending to Delivered and leaves Cancelled out", () => {
    expect(auto.ORDER_RANK).toEqual(["Pending", "Hold", "Confirmed", "Packaging", "CourierPending", "Courier", "Shipped", "Delivered"]);
  });

  it("9. targetFor maps every shipment status", () => {
    const table = {
      booked: "Courier", in_transit: "Shipped", on_hold: "Shipped", delivered: "Delivered", partially_delivered: "Delivered",
      awaiting_approval: null, exception: null, cancelled: null, booking: null, unknown_booking: null, failed: null, nonsense: null,
    };
    for (const [status, target] of Object.entries(table)) expect(auto.targetFor(status)).toBe(target);
    expect(auto.targetFor(undefined)).toBeNull();
    expect(Object.isFrozen(auto.TARGET)).toBe(true);
  });

  it("9. decide covers every order status against every target", () => {
    for (const current of [...auto.ORDER_RANK, "Cancelled"]) {
      for (const target of Object.values(auto.TARGET)) {
        const got = auto.decide({ orderStatus: current }, target);
        if (current === "Cancelled") expect(got).toBe("cancelled");
        else if (auto.ORDER_RANK.indexOf(target) > auto.ORDER_RANK.indexOf(current)) expect(got).toBe("apply");
        else expect(got).toBe("backwards");
      }
      expect(auto.decide({ orderStatus: current }, null)).toBe("none");
    }
  });

  it("9. decide: a status someone else set after our last move is staff_changed", () => {
    expect(auto.decide({ orderStatus: "Packaging", courier: { lastAutoStatus: "Shipped" } }, "Delivered")).toBe("staff_changed");
    expect(auto.decide({ orderStatus: "Shipped", courier: { lastAutoStatus: "Shipped" } }, "Delivered")).toBe("apply");
    expect(auto.decide({ orderStatus: "Confirmed", courier: { lastAutoStatus: null } }, "Courier")).toBe("apply");
    expect(auto.decide({ orderStatus: "Cancelled", courier: { lastAutoStatus: "Shipped" } }, "Delivered")).toBe("cancelled");
  });
});

describe("applyAutoStatus through the sync", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;
  let product;
  let addSpy;
  let warnSpy;
  let clock;
  const inT = (fn) => runForTenant(tenant._id, fn);
  const as = (user = owner) => api(ctx.server, { token: tokenFor(user), tenant: "autoshop" });
  const orderNow = (id) => inT(() => Order.findById(id).lean());
  const stockNow = async () => (await inT(() => Product.findById(product._id).lean())).stock;
  const events = (id, type) => inT(() => ShipmentEvent.find({ shipment: id, type }).sort({ _id: 1 }).lean());
  const autoAudits = () => addSpy.mock.calls.map(([, p]) => p).filter((p) => p.user?.name === "Courier sync");
  const setFlag = async (on) => {
    await settings.updateSection(tenant._id, "steadfast", { autoUpdateOrderStatus: on });
    settings.clearSettingsCache();
  };

  const make = async ({ orderStatus = "Confirmed", ...over } = {}, followUp = null) => {
    const o = await inT(() => Order.create({
      items: [{ name: "T-Shirt", quantity: 2, size: "L", product: product._id }],
      totalAmount: 1000, finalAmount: 1060, paymentMethod: "cod", orderStatus, followUp,
      invoiceId: `SL-AUTO${++seq}`,
      shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
    }));
    const s = await inT(() => Shipment.create({
      order: o._id, provider: "steadfast", invoice: o.invoiceId, status: "booked", active: true, providerStatus: "in_review",
      consignmentId: CID, trackingCode: "15BAEB8A", bookedAt: new Date(Date.now() - HOUR),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060, source: "dashboard", ...over,
    }));
    return { order: o, id: s._id };
  };
  // each sync is a minute later than the last, so the 60 s gap never skips it
  const syncTo = async (id, delivery) => {
    nock(ORIGIN).get(STATUS).once().reply(200, statusFixture(delivery).body);
    clock = new Date(clock.getTime() + 61000);
    const at = clock;
    return inT(() => sync.syncShipment(id, { now: () => at }));
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    await testRedis().flushdb();
    tenant = await tenantFactory.create({ slug: "autoshop" });
    const f = forTenant(tenant);
    owner = await createUserIn(tenant, { owner: true, name: "Owner" });
    product = await f.product.create({ stock: 10, totalSales: 5 });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    addSpy = jest.spyOn(auditQueue, "add");
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    clock = new Date();
  });
  afterEach(() => {
    nock.cleanAll();
    addSpy.mockRestore();
    warnSpy.mockRestore();
    jest.restoreAllMocks();
  });

  it("1. flag off (the default): in_transit leaves the order alone and writes nothing", async () => {
    const { order, id } = await make();
    expect((await syncTo(id, "pending")).result).toBe("applied");
    const o = await orderNow(order._id);
    expect(o.orderStatus).toBe("Confirmed");
    expect(o.courier.lastAutoStatus ?? null).toBeNull();
    expect(o.courier.status).toBe("in_transit");
    expect(await events(id, "note")).toHaveLength(0);
    expect(autoAudits()).toHaveLength(0);
  });

  describe("flag on", () => {
    beforeEach(() => setFlag(true));

    it("2. booking never moves the order: an unchanged first sync leaves Confirmed", async () => {
      const { order, id } = await make();
      expect((await syncTo(id, "in_review")).result).toBe("unchanged");
      expect((await orderNow(order._id)).orderStatus).toBe("Confirmed");
    });

    it("2. booked with no providerStatus yet, then in_review: applied -> Courier", async () => {
      const { order, id } = await make({ providerStatus: null });
      expect((await syncTo(id, "in_review")).result).toBe("applied");
      const o = await orderNow(order._id);
      expect(o.orderStatus).toBe("Courier");
      expect(o.courier.lastAutoStatus).toBe("Courier");
    });

    it("2. in_transit -> Shipped with one note, one audit, stock and followUp kept; awaiting_approval is ignored; delivered -> Delivered", async () => {
      const { order, id } = await make({}, owner._id);
      const stock = await stockNow();
      expect((await syncTo(id, "pending")).result).toBe("applied");
      let o = await orderNow(order._id);
      expect(o.orderStatus).toBe("Shipped");
      expect(o.courier.lastAutoStatus).toBe("Shipped");
      expect(String(o.followUp)).toBe(String(owner._id));
      expect(await stockNow()).toBe(stock);
      const notes = await events(id, "note");
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ source: "system", text: "Order status set to Shipped", dedupeKey: "auto-status:Shipped" });
      expect(autoAudits()).toHaveLength(1);
      expect(autoAudits()[0]).toMatchObject({
        action: "UPDATE",
        entity: { type: "order", id: String(order._id), label: order.invoiceId },
      });
      expect(autoAudits()[0].changes).toEqual(expect.arrayContaining([expect.objectContaining({ after: "Shipped" })]));

      expect((await syncTo(id, "delivered_approval_pending")).result).toBe("applied");
      expect((await orderNow(order._id)).orderStatus).toBe("Shipped");

      expect((await syncTo(id, "delivered")).result).toBe("applied");
      o = await orderNow(order._id);
      expect(o.orderStatus).toBe("Delivered");
      expect(o.courier.lastAutoStatus).toBe("Delivered");
      expect(await events(id, "note")).toHaveLength(2);
    });

    it("3. never backwards: a manually Delivered order stays Delivered", async () => {
      const { order, id } = await make({}, null);
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Delivered" } }));
      expect((await syncTo(id, "pending")).result).toBe("applied");
      expect((await orderNow(order._id)).orderStatus).toBe("Delivered");
      expect(await events(id, "note")).toHaveLength(0);
      expect(autoAudits()).toHaveLength(0);
    });

    it("4. staff win: a staff change after our move is kept, said once, and not repeated", async () => {
      const { order, id } = await make();
      await syncTo(id, "pending");
      expect((await orderNow(order._id)).orderStatus).toBe("Shipped");
      await as().put(`/order/order-update/${order._id}`).send({ orderStatus: "Packaging" }).expect(200);

      await syncTo(id, "delivered");
      expect((await orderNow(order._id)).orderStatus).toBe("Packaging");
      let notes = await events(id, "note");
      expect(notes.map((n) => n.text)).toEqual(["Order status set to Shipped", "Order status was changed by staff; not updated"]);
      expect(notes[1].dedupeKey).toBe("auto-status-skip:delivered");

      // a second decision about the same status adds no second note
      const shipment = await inT(() => Shipment.findById(id).lean());
      await inT(() => auto.applyAutoStatus(shipment));
      notes = await events(id, "note");
      expect(notes).toHaveLength(2);
      expect((await orderNow(order._id)).orderStatus).toBe("Packaging");
    });

    it("5. a cancelled parcel never cancels the order", async () => {
      const { order, id } = await make();
      const stock = await stockNow();
      await syncTo(id, "cancelled");
      expect((await orderNow(order._id)).orderStatus).toBe("Confirmed");
      expect(await stockNow()).toBe(stock);
    });

    it("5. an order that is already Cancelled stays so when the parcel is delivered", async () => {
      const { order, id } = await make({}, null);
      const stock = await stockNow();
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Cancelled" } }));
      await syncTo(id, "delivered");
      expect((await orderNow(order._id)).orderStatus).toBe("Cancelled");
      expect(await stockNow()).toBe(stock);
    });

    it("6. partially_delivered moves the order to Delivered and keeps the partial flag", async () => {
      const { order, id } = await make();
      await syncTo(id, "partial_delivered");
      const o = await orderNow(order._id);
      expect(o.orderStatus).toBe("Delivered");
      expect(o.courier.status).toBe("partially_delivered");
    });

    it("7. a failing order write is a warning only: the sync is still applied", async () => {
      const { order, id } = await make();
      // only the automatic status write fails; the sync's own courier.status write goes through
      const real = Order.updateOne.bind(Order);
      jest.spyOn(Order, "updateOne").mockImplementation((filter, update, ...rest) =>
        (update?.$set?.orderStatus ? Promise.reject(new Error("boom")) : real(filter, update, ...rest)));
      expect((await syncTo(id, "pending")).result).toBe("applied");
      expect((await inT(() => Shipment.findById(id).lean())).status).toBe("in_transit");
      expect((await orderNow(order._id)).orderStatus).toBe("Confirmed");
      const lines = warnSpy.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes("[Courier:auto-status]"));
      expect(lines).toEqual([`[Courier:auto-status] failed shipment=${id}`]);
    });

    it("S6-6. a staff change between the read and the write wins: conflict, one note, no audit", async () => {
      const { order, id } = await make();
      const real = Order.findById.bind(Order);
      jest.spyOn(Order, "findById").mockImplementationOnce(async (...args) => {
        const doc = await real(...args);
        await Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Hold" } });
        return doc;
      });
      const shipment = await inT(() => Shipment.findById(id).lean());
      expect(await inT(() => auto.applyAutoStatus({ ...shipment, status: "in_transit" }))).toEqual({ result: "conflict" });
      const o = await orderNow(order._id);
      expect(o.orderStatus).toBe("Hold");
      expect(o.courier.lastAutoStatus ?? null).toBeNull();
      const notes = await events(id, "note");
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ text: "Order status was changed by staff; not updated", dedupeKey: `auto-conflict-${id}-Shipped` });
      expect(autoAudits()).toHaveLength(0);
    });

    it("S6-7. a move writes orderStatus and lastAutoStatus in one update, and audits it", async () => {
      const { order, id } = await make({}, owner._id);
      const spy = jest.spyOn(Order, "updateOne");
      const shipment = await inT(() => Shipment.findById(id).lean());
      expect(await inT(() => auto.applyAutoStatus({ ...shipment, status: "in_transit" }))).toEqual({ result: "applied" });
      expect(spy).toHaveBeenCalledTimes(1);
      const [filter, update] = spy.mock.calls[0];
      expect(filter).toMatchObject({ _id: order._id, orderStatus: "Confirmed", "courier.lastAutoStatus": null });
      expect(update.$set).toMatchObject({ orderStatus: "Shipped", "courier.lastAutoStatus": "Shipped" });
      expect(String(update.$set.followUp)).toBe(String(owner._id));
      const o = await orderNow(order._id);
      expect(o).toMatchObject({ orderStatus: "Shipped", courier: expect.objectContaining({ lastAutoStatus: "Shipped" }) });
      expect(String(o.followUp)).toBe(String(owner._id));
      expect(autoAudits()).toHaveLength(1);
    });

    it("S6-8. TARGET never names Cancelled, and a Cancelled order is never moved", () => {
      expect(Object.values(auto.TARGET)).not.toContain("Cancelled");
      for (const target of Object.values(auto.TARGET)) {
        for (const last of [null, "Shipped", "Cancelled"]) {
          expect(auto.decide({ orderStatus: "Cancelled", courier: { lastAutoStatus: last } }, target)).toBe("cancelled");
        }
      }
    });

    it("S6-9. a failing note after a durable move still reports applied", async () => {
      const { order, id } = await make();
      jest.spyOn(ShipmentEvent, "create").mockRejectedValue(new Error("down"));
      const shipment = await inT(() => Shipment.findById(id).lean());
      expect(await inT(() => auto.applyAutoStatus({ ...shipment, status: "in_transit" }))).toEqual({ result: "applied" });
      expect((await orderNow(order._id)).orderStatus).toBe("Shipped");
      expect(autoAudits()).toHaveLength(1);
    });

    it("applyAutoStatus reports off when the flag is switched back off", async () => {
      const { id } = await make();
      await setFlag(false);
      const shipment = await inT(() => Shipment.findById(id).lean());
      expect(await inT(() => auto.applyAutoStatus({ ...shipment, status: "in_transit" }))).toEqual({ result: "off" });
    });
  });

  it("8. a seller may switch it on, and a new store starts with it off", async () => {
    expect((await settings.getSettings(tenant._id)).steadfast.autoUpdateOrderStatus).toBe(false);
    const res = await as().patch("/courier/settings/steadfast").send({ autoUpdateOrderStatus: true }).expect(200);
    expect(res.body.data.editable).toContain("autoUpdateOrderStatus");
    expect((await settings.getSettings(tenant._id)).steadfast.autoUpdateOrderStatus).toBe(true);
  });
});
