const mongoose = require("mongoose");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");
const { runForTenant } = require("../../src/tenancy/context");
const Order = require("../../src/models/order.model");
const CourierReturn = require("../../src/models/courierReturn.model");

const A = new mongoose.Types.ObjectId();
const inA = (fn) => runForTenant(A, fn);
const oid = () => new mongoose.Types.ObjectId();
const findIndex = (Model, keys) =>
  Model.schema.indexes().find(([f]) => JSON.stringify(f) === JSON.stringify(keys));

const orderBase = () => ({
  items: [{ name: "T-Shirt", quantity: 1 }],
  totalAmount: 100,
  finalAmount: 100,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "SL-1",
  shippingInfo: { fullName: "Rahim", phone: "01712345678", address: "Dhaka" },
});

describe("Order.courier and CourierReturn additive fields", () => {
  beforeAll(async () => {
    await connectTestDb();
    await Promise.all([Order.init(), CourierReturn.init()]);
  });
  afterAll(disconnectTestDb);

  it("gives a new Order the full courier default shape", async () => {
    const order = await inA(() => Order.create(orderBase()));
    expect(order.courier.toObject()).toEqual({
      name: null,
      trackingId: null,
      rawResponse: null,
      status: "pending",
      shipmentId: null,
      consignmentId: null,
      updatedAt: null,
      lastAutoStatus: null,
    });
  });

  it("reads a legacy raw-inserted order without the new fields", async () => {
    const _id = oid();
    await Order.collection.insertOne({
      _id,
      tenantId: A,
      ...orderBase(),
      courier: { name: "pathao", trackingId: "P1", status: "x" },
    });
    const got = await inA(() => Order.findById(_id));
    expect(got.courier.name).toBe("pathao");
    expect(got.courier.trackingId).toBe("P1");
    expect(got.courier.shipmentId == null).toBe(true);
  });

  it("declares the invoice and partial tracking-id indexes", () => {
    expect(findIndex(Order, { tenantId: 1, invoiceId: 1 })).toBeDefined();
    const tracking = findIndex(Order, { tenantId: 1, "courier.trackingId": 1 });
    expect(tracking).toBeDefined();
    expect(tracking[1].partialFilterExpression).toEqual({ "courier.trackingId": { $type: "string" } });
  });

  it("indexes CourierReturn by order (cancel, un-cancel and delete read it)", () => {
    expect(findIndex(CourierReturn, { tenantId: 1, orderId: 1 })).toBeDefined();
  });

  describe("CourierReturn", () => {
    const row = (extra = {}) => ({ orderId: oid(), product: oid(), receivedQuantity: 1, ...extra });

    it("allows two legacy rows without a shipment for the same product", async () => {
      const product = oid();
      await inA(() => CourierReturn.create(row({ product })));
      await expect(inA(() => CourierReturn.create(row({ product })))).resolves.toBeDefined();
    });

    it("rejects a second row for the same shipment, product and variant with 11000", async () => {
      const shipment = oid();
      const product = oid();
      await inA(() => CourierReturn.create(row({ shipment, product, variant: null })));
      await expect(inA(() => CourierReturn.create(row({ shipment, product, variant: null }))))
        .rejects.toMatchObject({ code: 11000 });
    });

    it("allows the same shipment and product with a different variant", async () => {
      const shipment = oid();
      const product = oid();
      await inA(() => CourierReturn.create(row({ shipment, product, variant: null })));
      await expect(inA(() => CourierReturn.create(row({ shipment, product, variant: oid() }))))
        .resolves.toBeDefined();
    });

    it("rejects an unknown reason", async () => {
      await expect(inA(() => CourierReturn.create(row({ reason: "lost" }))))
        .rejects.toMatchObject({ name: "ValidationError", errors: { reason: expect.anything() } });
    });
  });
});
