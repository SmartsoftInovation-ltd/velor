// Sprint 5 Task 8: H17 returns list, H16 receive (stock-in, Q4) and the no-double-restock guard
const mongoose = require("mongoose");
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
const Variant = require("../../src/models/variant.model");
const Order = require("../../src/models/order.model");
const { auditQueue } = require("../../src/queues/audit.queue");
const { receivedQuantities } = require("../../src/service/couriers/courierReturn.service");

let seq = 0;

describe("H17 returns list, H16 receive and the no-double-restock guard", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  let f;
  let shirt; // product of the T-Shirt variant line
  let variant;
  let cap;
  let order;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const events = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, type }).lean());
  const returnsOf = (id) => inA(() => CourierReturn.find({ shipment: id }).lean());
  const variantNow = () => inA(() => Variant.findById(variant._id).lean());
  const capNow = () => inA(() => Product.findById(cap._id).lean());
  const orderNow = () => inA(() => Order.findById(order._id).lean());

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
  };
  const make = async (status = "cancelled", over = {}, orderId = order._id) => {
    seq += 1;
    const doc = await inA(() => Shipment.create({
      order: orderId,
      provider: "steadfast",
      invoice: `INV-${seq}`,
      status,
      active: Shipment.isActiveStatus(status),
      consignmentId: String(9000 + seq),
      trackingCode: `TRK${seq}`,
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
      codAmount: 1060,
      ...over,
    }));
    return String(doc._id);
  };
  // Another order of the same two lines (one active shipment per order)
  const newOrder = async () => (await inA(() => Order.create({
    totalAmount: 1000, finalAmount: 1060, paymentMethod: "cod", orderStatus: "Shipped", invoiceId: `SL-X${seq += 1}`,
    shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
    items: [
      { name: "T-Shirt L", quantity: 2, product: shirt._id, variant: variant._id },
      { name: "Cap", quantity: 1, product: cap._id },
    ],
  })))._id;
  const lines = (shirtQty, capQty) => [
    { productId: String(shirt._id), variantId: String(variant._id), quantity: shirtQty },
    { productId: String(cap._id), variantId: null, quantity: capQty },
  ];
  const receive = (id, body, as = asA()) => as.post(`/shipments/${id}/receive`).send(body);
  const list = (query = "", as = asA()) => as.get(`/shipments/returns${query}`);
  const auditJobs = async () => (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
    .filter((j) => j.data.entity?.type === "courier-return");

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    f = forTenant(A);
    shirt = await f.product.create({ stock: 10, totalSales: 5 });
    variant = await f.variant.create({ product: shirt._id, stockVariant: 7, totalSales: 3 });
    cap = await f.product.create({ stock: 20, totalSales: 4 });
    order = await inA(() => Order.create({
      totalAmount: 1000,
      finalAmount: 1060,
      paymentMethod: "cod",
      orderStatus: "Shipped",
      invoiceId: "SL-RET1",
      shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
      items: [
        { name: "T-Shirt L", quantity: 2, product: shirt._id, variant: variant._id },
        { name: "Cap", quantity: 1, product: cap._id },
      ],
    }));
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierReturn.init()]);
  });
  afterEach(() => jest.restoreAllMocks());

  it("1. the four tabs, their counts, and a bad tab", async () => {
    const recall = await make("in_transit", { returnRequest: { externalId: "5", status: "pending", at: new Date() } }, await newOrder());
    const coming = await make("cancelled", { returnProgress: { providerStatus: "cancelled_return_rider_assigned", at: new Date() } });
    const toReceive = await make("cancelled", { returnProgress: { providerStatus: "cancelled_return_received", at: new Date() } });
    const recallDone = await make("in_transit", { returnRequest: { externalId: "6", status: "completed", at: new Date() } }, await newOrder());
    const done = await make("cancelled", { returnProgress: { providerStatus: "cancelled_return_received", at: new Date() }, returnReceivedAt: new Date() });
    await make("booked", {}, await newOrder());

    const ids = async (tab) => (await list(`?tab=${tab}`)).body.data.items.map((i) => i.id).sort();
    expect(await ids("recalls")).toEqual([recall, recallDone].sort());
    expect(await ids("coming-back")).toEqual([coming]);
    expect(await ids("to-receive")).toEqual([toReceive, recallDone].sort());
    expect(await ids("received")).toEqual([done]);

    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toEqual({ recalls: 2, "coming-back": 1, "to-receive": 2, received: 1 });
    expect(res.body.data.items.map((i) => i.id).sort()).toEqual([toReceive, recallDone].sort());
    const row = res.body.data.items.find((i) => i.id === recallDone);
    expect(row).toMatchObject({ type: "recall", stage: "to-receive" });
    expect(row.actions.canReceive).toBe(true);
    expect(res.body.data.items.find((i) => i.id === toReceive)).toMatchObject({ type: "cancelled" });
    expect(res.body.data).toHaveProperty("nextCursor", null);

    const bad = await list("?tab=bogus");
    expect(bad.status).toBe(400);
    expectErrorEnvelope(bad.body, 400);
  });

  it("2. receive adds the stock once, writes one row (never a 0), the event, the audit entry; the order status stays", async () => {
    const id = await make("cancelled", { returnProgress: { providerStatus: "cancelled_return_received", at: new Date() } });
    const res = await receive(id, { lines: lines(2, 0), note: "All good" });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Returned items added to stock");
    expect(res.body.data.received).toEqual([{ productId: String(shirt._id), variantId: String(variant._id), quantity: 2 }]);
    expect(res.body.data.shipment.actions.canReceive).toBe(false);
    expect(res.body.data.shipment.returnReceivedAt).toEqual(expect.any(String));

    expect(await variantNow()).toMatchObject({ stockVariant: 9, totalSales: 1 });
    expect(await capNow()).toMatchObject({ stock: 20, totalSales: 4 });
    const rows = await returnsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ receivedQuantity: 2, reason: "cancelled_return", courierName: "steadfast" });
    expect(String(rows[0].receivedBy)).toBe(String(ownerA._id));
    expect(String(rows[0].orderId)).toBe(String(order._id));
    expect((await load(id)).returnReceivedAt).toBeTruthy();
    const ev = await events(id, "return_received");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ source: "staff", text: "Returned items received: 2 units. Note: All good" });
    await new Promise((r) => setTimeout(r, 50));
    expect((await auditJobs()).filter((j) => j.data.entity.id === id)).toHaveLength(1);
    expect((await orderNow()).orderStatus).toBe("Shipped");
  });

  it("3. a second receive is 409 ALREADY_RECEIVED; two parallel receives add the stock once", async () => {
    const id = await make("cancelled");
    expect((await receive(id, { lines: lines(2, 1) })).status).toBe(200);
    const again = await receive(id, { lines: lines(2, 1) });
    expect(again.status).toBe(409);
    expectErrorEnvelope(again.body, 409);
    expect(again.body.code).toBe("ALREADY_RECEIVED");
    expect(await variantNow()).toMatchObject({ stockVariant: 9 });
    expect(await capNow()).toMatchObject({ stock: 21 });

    const second = await make("cancelled", {}, await newOrder());
    const both = await Promise.all([receive(second, { lines: lines(1, 0) }), receive(second, { lines: lines(1, 0) })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await variantNow()).toMatchObject({ stockVariant: 10, totalSales: 0 });
    expect(await returnsOf(second)).toHaveLength(1);
  });

  it("4. over-receiving, an unknown line, a booked parcel and an empty list are refused", async () => {
    const id = await make("cancelled");
    const over = await receive(id, { lines: lines(3, 0) });
    expect(over.status).toBe(422);
    expect(over.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
    expect(over.body.data.reasons[0]).toMatchObject({
      code: "QUANTITY_EXCEEDS_SHIPPED", productId: String(shirt._id), variantId: String(variant._id),
    });
    expect(over.body.data.reasons[0].message).toMatch(/at most 2/);

    const stranger = String(new mongoose.Types.ObjectId());
    const unknown = await receive(id, { lines: [{ productId: stranger, variantId: null, quantity: 1 }] });
    expect(unknown.status).toBe(422);
    expect(unknown.body.data.reasons[0]).toMatchObject({ code: "UNKNOWN_LINE", productId: stranger, variantId: null });

    const booked = await make("booked");
    const no = await receive(booked, { lines: lines(1, 0) });
    expect(no.status).toBe(422);
    expect(no.body.data.reasons[0].code).toBe("NOT_RECEIVABLE");

    expect((await receive(id, { lines: [] })).status).toBe(400);
    expect(await variantNow()).toMatchObject({ stockVariant: 7 });
    expect((await load(id)).returnReceivedAt ?? null).toBeNull();
  });

  it("5. a failure inside the transaction rolls everything back (500, no row, no stock, still receivable)", async () => {
    const id = await make("cancelled");
    jest.spyOn(Product, "updateOne").mockImplementation(() => { throw new Error("boom"); });
    const res = await receive(id, { lines: lines(2, 1) });
    expect(res.status).toBe(500);
    jest.restoreAllMocks();
    expect(await returnsOf(id)).toHaveLength(0);
    expect(await variantNow()).toMatchObject({ stockVariant: 7, totalSales: 3 });
    expect(await capNow()).toMatchObject({ stock: 20 });
    expect((await load(id)).returnReceivedAt ?? null).toBeNull();
    expect(await events(id, "return_received")).toHaveLength(0);
    expect((await receive(id, { lines: lines(2, 1) })).status).toBe(200);
  });

  it("6. staff may receive before Steadfast reports it received (no returnProgress)", async () => {
    const id = await make("cancelled");
    expect((await receive(id, { lines: lines(2, 1) })).status).toBe(200);
  });

  it("7. receive, then cancel the order: only what was not received comes back; delete the same", async () => {
    const id = await make("cancelled");
    await receive(id, { lines: lines(2, 0) });
    expect(await variantNow()).toMatchObject({ stockVariant: 9, totalSales: 1 });

    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Cancelled" }).expect(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 9, totalSales: 1 });
    expect(await capNow()).toMatchObject({ stock: 21, totalSales: 3 });

    // F22: bring it back and the same net quantity is taken again
    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Confirmed" }).expect(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 9 - 0, totalSales: 1 });
    expect(await capNow()).toMatchObject({ stock: 20, totalSales: 4 });
    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Cancelled" }).expect(200);
    expect(await capNow()).toMatchObject({ stock: 21 });
    expect(await variantNow()).toMatchObject({ stockVariant: 9 });
  });

  it("7b. deleting a non-cancelled order restores only the net quantity", async () => {
    const id = await make("cancelled");
    await receive(id, { lines: lines(2, 0) });
    await asA().delete(`/order/order-delete/${order._id}`).expect(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 9, totalSales: 1 });
    expect(await capNow()).toMatchObject({ stock: 21, totalSales: 3 });
  });

  it("7c. receiving after the order was cancelled adds nothing (the cancel already gave it all back)", async () => {
    const id = await make("cancelled");
    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Cancelled" }).expect(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 9 });
    const res = await receive(id, { lines: lines(2, 1) });
    expect(res.status).toBe(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 9, totalSales: 1 });
    expect(await capNow()).toMatchObject({ stock: 21 });
    expect(await returnsOf(id)).toHaveLength(0);
    expect((await load(id)).returnReceivedAt).toBeTruthy();
    // and un-cancelling still takes the full quantity
    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Confirmed" }).expect(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 7 });
  });

  it("7d. an unpaid online order given up by the payment service restores only the net quantity", async () => {
    const { releasePayment } = require("../../src/service/onlinePayment.service");
    const unpaid = await inA(() => Order.create({
      totalAmount: 1000, finalAmount: 1060, paymentMethod: "sslcommerz", paymentStatus: "Pending", orderStatus: "Pending",
      invoiceId: "SL-PAY1", shippingInfo: { fullName: "R", phone: "01712345678", address: "Dhaka" },
      items: [{ name: "T-Shirt L", quantity: 2, product: shirt._id, variant: variant._id }],
    }));
    await inA(() => CourierReturn.create({ orderId: unpaid._id, product: shirt._id, variant: variant._id, receivedQuantity: 1, courierName: "steadfast" }));
    expect(await inA(() => releasePayment(unpaid, "failed", {}))).toBe(true);
    expect(await variantNow()).toMatchObject({ stockVariant: 8, totalSales: 2 });
  });

  it("8. an order with no CourierReturn rows is cancelled and deleted as before", async () => {
    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Cancelled" }).expect(200);
    expect(await variantNow()).toMatchObject({ stockVariant: 9, totalSales: 1 });
    expect(await capNow()).toMatchObject({ stock: 21, totalSales: 3 });
    expect(await inA(() => receivedQuantities(order._id))).toEqual(new Map());
  });

  it("9. H7 status=returning and status=returned reuse the tab filters", async () => {
    const coming = await make("cancelled", { returnProgress: { providerStatus: "cancelled_return_rider_assigned", at: new Date() } });
    const received = await make("cancelled", { returnProgress: { providerStatus: "cancelled_return_received" }, returnReceivedAt: new Date() });
    await make("booked", {}, await newOrder());
    const ids = async (s) => (await asA().get(`/shipments?status=${s}`)).body.data.items.map((i) => i.id);
    expect(await ids("returning")).toEqual([coming]);
    expect(await ids("returned")).toEqual([received]);
    expect((await ids("returned,booked")).sort()).toHaveLength(2);
    expect((await asA().get("/shipments?status=bogus")).status).toBe(400);
  });

  it("10. permissions, the flag and tenancy", async () => {
    const id = await make("cancelled");
    const viewer = tokenFor(await createUserIn(A, { grants: { "courier-return": ["view"] } }));
    expect((await list("", asA(viewer))).status).toBe(200);
    const denied = await receive(id, { lines: lines(1, 0) }, asA(viewer));
    expect(denied.status).toBe(403);
    expect((await load(id)).returnReceivedAt ?? null).toBeNull();

    const none = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view"] } }));
    expect((await list("", asA(none))).status).toBe(403);

    expect((await receive(id, { lines: lines(1, 0) }, asB())).status).toBe(404);
    expect((await list("", asB())).body.data.items).toEqual([]);

    await settings.updateSection(A._id, "steadfast", { courierV2: false });
    settings.clearSettingsCache();
    expect((await list()).status).toBe(404);
    expect((await receive(id, { lines: lines(1, 0) })).status).toBe(404);
  });

  it("11. reasons: partial delivery and a completed recall", async () => {
    const partial = await make("partially_delivered");
    await receive(partial, { lines: lines(1, 0) });
    expect((await returnsOf(partial))[0].reason).toBe("partial_delivery");

    const recall = await make("in_transit", { returnRequest: { externalId: "9", status: "completed", at: new Date() } }, await newOrder());
    await receive(recall, { lines: lines(0, 1) });
    expect((await returnsOf(recall))[0].reason).toBe("return_request");
  });
  it("final M1: every quantity 0 is refused (422 NOTHING_RECEIVED) and the parcel stays receivable; a good receive answers units", async () => {
    const id = await make("cancelled");
    const zero = await receive(id, { lines: lines(0, 0) });
    expect(zero.status).toBe(422);
    expect(zero.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
    expect(zero.body.data.reasons).toEqual([{ code: "NOTHING_RECEIVED", message: "Enter at least one item that came back." }]);
    expect((await load(id)).returnReceivedAt ?? null).toBeNull();
    expect(await events(id, "return_received")).toHaveLength(0);
    const ok = await receive(id, { lines: lines(2, 1) });
    expect(ok.status).toBe(200);
    expect(ok.body.data.units).toBe(3);
  });

  it("final M1: an order cancelled before the receive may still be stamped with zero units (nothing to put back)", async () => {
    const id = await make("cancelled");
    await asA().put(`/order/order-update/${order._id}`).send({ orderStatus: "Cancelled" }).expect(200);
    const res = await receive(id, { lines: lines(0, 0) });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ units: 0, received: [] });
  });

  describe("Sprint 6 T2: nothing usable came back (N7) and deleted orders (M8)", () => {
    const toReceive = (over = {}, orderId = order._id) =>
      make("cancelled", { returnProgress: { providerStatus: "cancelled_return_received", at: new Date() }, ...over }, orderId);
    const NOTE = "Box crushed, items destroyed";

    it("S6-1. nothingBack closes the parcel: units 0, the event, one STOCK_ADJUST audit, no row, no stock, out of To receive", async () => {
      const id = await toReceive();
      const before = (await list()).body.data.counts["to-receive"];
      const res = await receive(id, { lines: lines(0, 0), note: NOTE, nothingBack: true });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ units: 0, received: [] });
      expect(res.body.data.shipment.returnReceivedAt).toEqual(expect.any(String));
      expect((await load(id)).returnReceivedAt).toBeTruthy();

      const ev = await events(id, "return_received");
      expect(ev).toHaveLength(1);
      expect(ev[0].source).toBe("staff");
      expect(ev[0].text.startsWith("Closed with nothing put back in stock:")).toBe(true);
      expect(ev[0].text).toBe(`Closed with nothing put back in stock: ${NOTE}`);

      await new Promise((r) => setTimeout(r, 50));
      const audits = (await auditJobs()).filter((j) => j.data.entity.id === id);
      expect(audits).toHaveLength(1);
      expect(audits[0].data.action).toBe("STOCK_ADJUST");
      expect(audits[0].data.after).toMatchObject({ shipmentId: id, units: 0, nothingBack: true });

      expect(await returnsOf(id)).toHaveLength(0);
      expect(await variantNow()).toMatchObject({ stockVariant: 7, totalSales: 3 });
      expect(await capNow()).toMatchObject({ stock: 20, totalSales: 4 });
      expect((await orderNow()).orderStatus).toBe("Shipped");
      expect((await list()).body.data.counts["to-receive"]).toBe(before - 1);
    });

    it("S6-2. nothingBack with a quantity or a short note is 400; all zero without it stays 422 NOTHING_RECEIVED", async () => {
      const id = await toReceive();
      const qty = await receive(id, { lines: lines(1, 0), note: NOTE, nothingBack: true });
      expect(qty.status).toBe(400);
      expect(qty.body.message).toBe("Leave the quantities at 0 when nothing came back.");
      const short = await receive(id, { lines: lines(0, 0), note: "abc", nothingBack: true });
      expect(short.status).toBe(400);
      expect(short.body.message).toBe("Say what happened to the parcel (at least 5 characters).");
      const zero = await receive(id, { lines: lines(0, 0), note: NOTE });
      expect(zero.status).toBe(422);
      expect(zero.body.data.reasons[0].code).toBe("NOTHING_RECEIVED");
      // F3: an empty list is accepted only with nothingBack; the note may be up to 500 characters
      expect((await receive(id, { lines: [] })).status).toBe(400);
      expect((await receive(id, { lines: lines(0, 0), note: "x".repeat(501), nothingBack: true })).status).toBe(400);
      expect((await load(id)).returnReceivedAt ?? null).toBeNull();
      expect((await receive(id, { lines: [], note: "y".repeat(500), nothingBack: true })).status).toBe(200);
    });

    it("S6-3. a second receive after a nothingBack close is 409 ALREADY_RECEIVED", async () => {
      const id = await toReceive();
      expect((await receive(id, { lines: lines(0, 0), note: NOTE, nothingBack: true })).status).toBe(200);
      const again = await receive(id, { lines: lines(2, 1) });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("ALREADY_RECEIVED");
      const twice = await receive(id, { lines: lines(0, 0), note: NOTE, nothingBack: true });
      expect(twice.status).toBe(409);
      expect(await variantNow()).toMatchObject({ stockVariant: 7 });
    });

    it("S6-4. an orphan parcel (order deleted): the row says orderDeleted and keeps Receive; H16 is 422 ORDER_DELETED, nothingBack closes it (F5)", async () => {
      const orphanOrder = await newOrder();
      const id = await toReceive({}, orphanOrder);
      const kept = await toReceive();
      await inA(() => Order.deleteOne({ _id: orphanOrder }));

      const rows = (await list()).body.data.items;
      expect(rows.find((r) => r.id === id)).toMatchObject({ orderDeleted: true, actions: expect.objectContaining({ canReceive: true }) });
      expect(rows.find((r) => r.id === kept)).toMatchObject({ orderDeleted: false });

      const res = await receive(id, { lines: lines(1, 0) });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
      expect(res.body.data.reasons).toEqual([{ code: "ORDER_DELETED", message: "This order was deleted, so there is nothing to put back in stock." }]);
      expect((await load(id)).returnReceivedAt ?? null).toBeNull();

      const closed = await receive(id, { lines: [], note: "Order was removed", nothingBack: true });
      expect(closed.status).toBe(200);
      expect(closed.body.data).toMatchObject({ units: 0, received: [] });
      expect((await load(id)).returnReceivedAt).toBeTruthy();
      expect(await variantNow()).toMatchObject({ stockVariant: 7 });
    });

    it("S6-5. courier-return:view only cannot close with nothingBack (403)", async () => {
      const id = await toReceive();
      const viewer = tokenFor(await createUserIn(A, { grants: { "courier-return": ["view"] } }));
      const res = await receive(id, { lines: lines(0, 0), note: NOTE, nothingBack: true }, asA(viewer));
      expect(res.status).toBe(403);
      expect((await load(id)).returnReceivedAt ?? null).toBeNull();
    });
  });

  it("final I3: the legacy create-courier-return refuses a courierV2 store (404) and adds no stock; a flag-off store still reaches it", async () => {
    const res = await asA().post("/courier-return/create-courier-return").send({ orderId: String(order._id) });
    expect(res.status).toBe(404);
    expectErrorEnvelope(res.body, 404);
    expect(await variantNow()).toMatchObject({ stockVariant: 7 });
    expect(await capNow()).toMatchObject({ stock: 20 });
    expect((await asA().get("/courier-return/get-all-courier-returns")).status).toBe(200);

    await settings.updateSection(A._id, "steadfast", { courierV2: false });
    settings.clearSettingsCache();
    const legacy = await asA().post("/courier-return/create-courier-return").send({ orderId: String(order._id) });
    expect(legacy.status).not.toBe(404);
  });
});
