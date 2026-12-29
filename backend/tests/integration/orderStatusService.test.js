const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory, forTenant } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const Product = require("../../src/models/product.model");
const Variant = require("../../src/models/variant.model");
const Order = require("../../src/models/order.model");
const { auditQueue } = require("../../src/queues/audit.queue");

/**
 * Characterisation of the staff status change (PUT /order/order-update/:id),
 * written against the controller before the logic moved into
 * orderStatus.service, then extended with direct service calls. The route
 * cases pin the behaviour the extraction must keep identical.
 */
describe("order status changes (orderStatus.service)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let f;
  let owner;
  let product;
  let variant;
  let addSpy;

  const FIXTURE_ORDER = {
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
  };

  beforeEach(async () => {
    tenant = await tenantFactory.create({ slug: "statusshop" });
    f = forTenant(tenant);
    owner = await createUserIn(tenant, { owner: true });
    product = await f.product.create({ stock: 10, totalSales: 5 });
    variant = await f.variant.create({ product: product._id, stockVariant: 7, totalSales: 3 });
    addSpy = jest.spyOn(auditQueue, "add");
  });

  afterEach(() => addSpy.mockRestore());

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "statusshop" });
  const inTenant = (fn) => runForTenant(tenant._id, fn);
  const productNow = () => inTenant(() => Product.findById(product._id).lean());
  const variantNow = () => inTenant(() => Variant.findById(variant._id).lean());
  const orderNow = (id) => inTenant(() => Order.findById(id).lean());

  const makeOrder = (overrides = {}) =>
    inTenant(() =>
      Order.create({
        ...FIXTURE_ORDER,
        items: [
          { name: "T-Shirt", quantity: 2, size: "L", product: product._id },
          { name: "T-Shirt variant", quantity: 3, product: product._id, variant: variant._id },
        ],
        ...overrides,
      }),
    );
  const update = (id, body) => as().put(`/order/order-update/${id}`).send(body);
  const auditCalls = (action) => addSpy.mock.calls.map(([, payload]) => payload).filter((p) => p.action === action);

  describe("PUT /order/order-update/:id", () => {
    it("Confirmed -> Cancelled puts the stock back and takes it off totalSales (product and variant lines)", async () => {
      const order = await makeOrder();
      const res = await update(order._id, { orderStatus: "Cancelled" }).expect(200);
      expect(res.body.message).toBe("Order updated successfully");
      expect(res.body.data).toMatchObject({ orderStatus: "Cancelled", shippingInfo: FIXTURE_ORDER.shippingInfo });

      expect(await productNow()).toMatchObject({ stock: 12, totalSales: 3 });
      expect(await variantNow()).toMatchObject({ stockVariant: 10, totalSales: 0 });
      expect((await orderNow(order._id)).orderStatus).toBe("Cancelled");
    });

    it("Cancelled -> Cancelled again gives nothing back twice", async () => {
      const order = await makeOrder({ orderStatus: "Cancelled" });
      await update(order._id, { orderStatus: "Cancelled" }).expect(200);
      expect(await productNow()).toMatchObject({ stock: 10, totalSales: 5 });
      expect(await variantNow()).toMatchObject({ stockVariant: 7, totalSales: 3 });
    });

    it("Cancelled -> Confirmed takes the stock again when it is there", async () => {
      const order = await makeOrder({ orderStatus: "Cancelled" });
      await update(order._id, { orderStatus: "Confirmed" }).expect(200);
      expect(await productNow()).toMatchObject({ stock: 8, totalSales: 7 });
      expect(await variantNow()).toMatchObject({ stockVariant: 4, totalSales: 6 });
      expect((await orderNow(order._id)).orderStatus).toBe("Confirmed");
    });

    it("Cancelled -> Confirmed with the stock gone: 409 and the order stays Cancelled", async () => {
      await inTenant(() => Product.updateOne({ _id: product._id }, { $set: { stock: 0 } }));
      const order = await makeOrder({ orderStatus: "Cancelled" });
      const res = await update(order._id, { orderStatus: "Confirmed" }).expect(409);
      expect(res.body.message).toBe("Not enough stock left to bring this order back");
      expect((await orderNow(order._id)).orderStatus).toBe("Cancelled");
      // All or nothing: the variant line taken before the short line is given back
      expect(await variantNow()).toMatchObject({ stockVariant: 7, totalSales: 3 });
      expect(auditCalls("STATUS_CHANGE")).toHaveLength(0);
    });

    it("shipping-only edit keeps the status, marks the order complete and not auto-placed, and queues an UPDATE audit", async () => {
      const order = await makeOrder({ orderType: "partial", isAutoPlaced: true });
      const res = await update(order._id, { shippingInfo: { address: "New" } }).expect(200);
      expect(res.body.data).toMatchObject({
        orderStatus: "Confirmed",
        orderType: "complete",
        isAutoPlaced: false,
        shippingInfo: { ...FIXTURE_ORDER.shippingInfo, address: "New" },
      });
      expect(await orderNow(order._id)).toMatchObject({ orderStatus: "Confirmed", orderType: "complete", isAutoPlaced: false });
      expect(await productNow()).toMatchObject({ stock: 10, totalSales: 5 });

      const updates = auditCalls("UPDATE");
      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatchObject({ entity: { type: "order", id: order._id.toString(), label: "SL-1A2B3C4D" } });
      expect(updates[0].changes).toEqual([
        { field: "shippingInfo.address", before: FIXTURE_ORDER.shippingInfo.address, after: "New" },
      ]);
      expect(auditCalls("STATUS_CHANGE")).toHaveLength(0);
    });

    it("a status change queues one STATUS_CHANGE audit with the before and after status", async () => {
      const order = await makeOrder();
      await update(order._id, { orderStatus: "Shipped" }).expect(200);
      const changes = auditCalls("STATUS_CHANGE");
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ entity: { type: "order", id: order._id.toString(), label: "SL-1A2B3C4D" } });
      expect(changes[0].changes).toEqual([{ field: "orderStatus", before: "Confirmed", after: "Shipped" }]);
      expect(auditCalls("UPDATE")).toHaveLength(0);
    });

    it("sets followUp to the caller", async () => {
      const order = await makeOrder();
      const res = await update(order._id, { orderStatus: "Shipped" }).expect(200);
      expect(res.body.data.followUp).toBe(owner._id.toString());
      expect((await orderNow(order._id)).followUp.toString()).toBe(owner._id.toString());
    });

    it("404 for an order that does not exist", async () => {
      const res = await update("0123456789abcdef01234567", { orderStatus: "Cancelled" }).expect(404);
      expect(res.body.message).toBe("Order not found");
    });
  });

  describe("changeOrderStatus (direct)", () => {
    // Required lazily so the route cases above run on their own as the baseline
    const changeOrderStatus = (...args) => require("../../src/service/orderStatus.service").changeOrderStatus(...args);

    it("returns the previous status and makes the same stock change as the route", async () => {
      const order = await makeOrder();
      const result = await inTenant(async () => {
        const doc = await Order.findById(order._id);
        return changeOrderStatus(doc, "Cancelled", { actorId: owner._id });
      });
      expect(result.previousStatus).toBe("Confirmed");
      expect(result.previousShipping).toMatchObject(FIXTURE_ORDER.shippingInfo);
      expect(result.order.orderStatus).toBe("Cancelled");
      expect(await productNow()).toMatchObject({ stock: 12, totalSales: 3 });
      expect(await variantNow()).toMatchObject({ stockVariant: 10, totalSales: 0 });
      const saved = await orderNow(order._id);
      expect(saved.orderStatus).toBe("Cancelled");
      expect(saved.followUp.toString()).toBe(owner._id.toString());
      // The service queues no audit: the caller does
      expect(addSpy).not.toHaveBeenCalled();
    });

    it("with no status, edits only the shipping and keeps the status", async () => {
      const order = await makeOrder();
      const result = await inTenant(async () => {
        const doc = await Order.findById(order._id);
        return changeOrderStatus(doc, undefined, { shippingInfo: { note: "x" } });
      });
      expect(result.previousStatus).toBe("Confirmed");
      const saved = await orderNow(order._id);
      expect(saved).toMatchObject({ orderStatus: "Confirmed", shippingInfo: { ...FIXTURE_ORDER.shippingInfo, note: "x" } });
      expect(saved.followUp).toBeNull();
      expect(await productNow()).toMatchObject({ stock: 10, totalSales: 5 });
    });

    it("rejects with 409 when the stock is gone and saves nothing", async () => {
      await inTenant(() => Product.updateOne({ _id: product._id }, { $set: { stock: 0 } }));
      const order = await makeOrder({ orderStatus: "Cancelled" });
      const err = await inTenant(async () => {
        const doc = await Order.findById(order._id);
        return changeOrderStatus(doc, "Confirmed", { actorId: owner._id, shippingInfo: { address: "Elsewhere" } }).catch((e) => e);
      });
      expect(err.statusCode).toBe(409);
      expect(err.message).toBe("Not enough stock left to bring this order back");
      const saved = await orderNow(order._id);
      expect(saved.orderStatus).toBe("Cancelled");
      expect(saved.shippingInfo.address).toBe(FIXTURE_ORDER.shippingInfo.address);
      expect(saved.followUp ?? null).toBeNull();
    });
  });
});
