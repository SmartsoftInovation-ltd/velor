// Sprint 6 Task 1: a staff cancel and an H16 receive on the same order put its stock back exactly
// once, whichever runs first and however they interleave; a cancel from a stale screen answers 409.
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory, forTenant } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierReturn = require("../../src/models/courierReturn.model");
const Product = require("../../src/models/product.model");
const Order = require("../../src/models/order.model");
const returnedStock = require("../../src/service/returnedStock.service");
const courierReturn = require("../../src/service/couriers/courierReturn.service");
const { changeOrderStatus } = require("../../src/service/orderStatus.service");

let seq = 0;

describe("cancel vs receive: stock comes back once", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;
  let f;
  const inT = (fn) => runForTenant(tenant._id, fn);
  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "raceshop" });
  const stockOf = async (productId) => (await inT(() => Product.findById(productId).lean())).stock;
  const orderOf = (id) => inT(() => Order.findById(id).lean());
  const shipmentOf = (id) => inT(() => Shipment.findById(id).lean());
  const returnsOf = (shipmentId) => inT(() => CourierReturn.find({ shipment: shipmentId }).lean());
  const receivedEvents = (shipmentId) => inT(() => ShipmentEvent.find({ shipment: shipmentId, type: "return_received" }).lean());
  const setStatus = (orderId, orderStatus) => as().put(`/order/order-update/${orderId}`).send({ orderStatus });

  // An order of 3 units of its own product (stock 10) on a cancelled parcel that is ready to receive
  const arrange = async () => {
    seq += 1;
    const product = await f.product.create({ stock: 10, totalSales: 5 });
    const order = await inT(() => Order.create({
      totalAmount: 1500, finalAmount: 1560, paymentMethod: "cod", orderStatus: "Shipped", invoiceId: `SL-RACE${seq}`,
      shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
      items: [{ name: "T-Shirt", quantity: 3, product: product._id }],
    }));
    const shipment = await inT(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: order.invoiceId, status: "cancelled", active: false,
      consignmentId: String(7000 + seq), trackingCode: `RACE${seq}`,
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "Dhaka" }, codAmount: 1560,
      returnProgress: { providerStatus: "cancelled_return_received", at: new Date() },
    }));
    const lines = [{ productId: String(product._id), variantId: null, quantity: 3 }];
    return { product, order, shipmentId: String(shipment._id), lines };
  };

  beforeEach(async () => {
    tenant = await tenantFactory.create({ slug: "raceshop" });
    owner = await createUserIn(tenant, { owner: true, name: "Owner" });
    f = forTenant(tenant);
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierReturn.init()]);
  });
  afterEach(() => jest.restoreAllMocks());

  it("1. cancel first: a receive that lands while the cancel is reading its net adds nothing; stock 13, not 16", async () => {
    const { product, order, shipmentId, lines } = await arrange();
    const real = returnedStock.netOfReceived;
    let received = null;
    jest.spyOn(returnedStock, "netOfReceived").mockImplementation(async (o) => {
      if (!received) received = await courierReturn.receiveReturn(shipmentId, { lines });
      return real(o);
    });

    await setStatus(order._id, "Cancelled").expect(200);

    expect(received).not.toBeNull();
    expect(received.received).toEqual([]);
    expect(await stockOf(product._id)).toBe(13);
    expect((await orderOf(order._id)).orderStatus).toBe("Cancelled");
    expect((await shipmentOf(shipmentId)).returnReceivedAt).toBeInstanceOf(Date);
    expect(await returnsOf(shipmentId)).toHaveLength(0);
    expect(await receivedEvents(shipmentId)).toHaveLength(1);
  });

  it("2. receive first: the later cancel restores the net, which is 0", async () => {
    const { product, order, shipmentId, lines } = await arrange();
    await inT(() => courierReturn.receiveReturn(shipmentId, { lines }));
    expect(await stockOf(product._id)).toBe(13);
    const rows = await returnsOf(shipmentId);
    expect(rows).toHaveLength(1);
    expect(rows[0].receivedQuantity).toBe(3);

    await setStatus(order._id, "Cancelled").expect(200);
    expect(await stockOf(product._id)).toBe(13);
    expect((await orderOf(order._id)).orderStatus).toBe("Cancelled");

    // 4. un-cancel retakes only the net (still 0): unchanged behaviour
    await setStatus(order._id, "Confirmed").expect(200);
    expect(await stockOf(product._id)).toBe(13);
    expect((await orderOf(order._id)).orderStatus).toBe("Confirmed");
  });

  it("3. a cancel from a stale screen answers 409 ORDER_CHANGED and moves nothing", async () => {
    const { product, order } = await arrange();
    const stale = await inT(() => Order.findById(order._id));
    await inT(() => Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Packaging" } }));

    const err = await inT(() => changeOrderStatus(stale, "Cancelled")).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, code: "ORDER_CHANGED", message: "This order changed while you were editing it. Reload and try again." });
    expect(await stockOf(product._id)).toBe(10);
    expect((await orderOf(order._id)).orderStatus).toBe("Packaging");
  });

  it("3. the same 409 comes back through PUT /order/order-update/:id", async () => {
    const { product, order } = await arrange();
    const real = Order.findOne.bind(Order);
    // The screen's load sees Shipped; someone moves it to Hold before the cancel is claimed
    jest.spyOn(Order, "findOne").mockImplementationOnce(async (...args) => {
      const doc = await real(...args);
      await Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Hold" } });
      return doc;
    });
    const res = await setStatus(order._id, "Cancelled");
    expect(res.status).toBe(409);
    expectErrorEnvelope(res.body, 409);
    expect(res.body.code).toBe("ORDER_CHANGED");
    expect(await stockOf(product._id)).toBe(10);
    expect((await orderOf(order._id)).orderStatus).toBe("Hold");
  });

  it("F2. a failure after the claim puts the old status back and gives nothing back", async () => {
    const { product, order } = await arrange();
    jest.spyOn(returnedStock, "netOfReceived").mockRejectedValueOnce(new Error("boom"));
    const doc = await inT(() => Order.findById(order._id));
    await expect(inT(() => changeOrderStatus(doc, "Cancelled"))).rejects.toThrow("boom");
    expect((await orderOf(order._id)).orderStatus).toBe("Shipped");
    expect(await stockOf(product._id)).toBe(10);

    // and the order can still be cancelled afterwards
    await setStatus(order._id, "Cancelled").expect(200);
    expect(await stockOf(product._id)).toBe(13);
  });

  it("5. 10 cancels and 10 receives in parallel: every order's stock rises by exactly 3", async () => {
    const cases = [];
    for (let i = 0; i < 10; i += 1) cases.push(await arrange());
    const results = await Promise.allSettled(cases.flatMap(({ order, shipmentId, lines }) => [
      setStatus(order._id, "Cancelled").then((r) => r.status),
      as().post(`/shipments/${shipmentId}/receive`).send({ lines }).then((r) => r.status),
    ]));
    expect(results.map((r) => r.status === "fulfilled" && r.value)).toEqual(Array(20).fill(200));

    for (const { product, order, shipmentId } of cases) {
      expect(await stockOf(product._id)).toBe(13);
      expect((await orderOf(order._id)).orderStatus).toBe("Cancelled");
      expect((await shipmentOf(shipmentId)).returnReceivedAt).toBeInstanceOf(Date);
      const rows = await returnsOf(shipmentId);
      // either the receive won (one row of 3, the cancel gave back 0) or the cancel did (no row)
      expect(rows.reduce((n, r) => n + r.receivedQuantity, 0)).toBeLessThanOrEqual(3);
    }
  });
});
