const nock = require("nock");
const mongoose = require("mongoose");
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { eventually } = require("../helpers/wait");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const settings = require("../../src/settings/settings.service");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

const PATHAO = "https://pathao.tenant.example";

// Final review I4: an order with a live Steadfast v2 shipment must not be booked a second time
// with Pathao, nor offered on the Pathao booking list.
describe("Pathao booking never double-books a Steadfast v2 order (final review I4)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    // useIntegrationApp resets process.env before each test, so the override is set here
    process.env.PATHAO_LIVE_BASE_URL = PATHAO;
    tenant = await tenantFactory.create({ slug: "pathaoshop" });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "pathao", {
      enabled: true, environment: "live", clientId: "client-1", clientSecret: "dummy-secret", username: "u@shop.test", password: "dummy-pass", storeId: "77",
    });
    settings.clearSettingsCache();
    await Shipment.init();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "pathaoshop" });
  const inT = (fn) => runForTenant(tenant._id, fn);
  const newOrder = (invoiceId) =>
    inT(() => Order.create({
      items: [], totalAmount: 900, finalAmount: 960, paymentMethod: "cod", orderStatus: "CourierPending", invoiceId,
      shippingInfo: { fullName: "Rahim", phone: "01712345678", address: "Dhaka" },
    }));
  // A Steadfast v2 shipment, linked from the order the way ShipmentService links it
  const shipFor = async (order, status) => {
    const active = !Shipment.INACTIVE_STATUSES.includes(status);
    const { insertedId } = await Shipment.collection.insertOne({
      tenantId: tenant._id, order: order._id, provider: "steadfast", invoice: `SL-${order.invoiceId}`, attempt: 1,
      status, active, consignmentId: `C-${order.invoiceId}`, codAmount: 960, deliveryType: "home",
      recipient: { name: "Rahim", phone: "01712345678", address: "Dhaka" }, createdAt: new Date(), updatedAt: new Date(),
    });
    await inT(() => Order.updateOne({ _id: order._id }, { $set: { "courier.shipmentId": insertedId, "courier.consignmentId": `C-${order.invoiceId}`, "courier.name": "steadfast" } }));
    return insertedId;
  };
  // Returns the create-order scope only: the token is cached in Redis after the first issue
  const pathaoAccepts = () => {
    nock(PATHAO).post(/issue-token/).optionally().reply(200, { access_token: "t", refresh_token: "r", expires_in: 3600 });
    return nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-1", order_status: "Pending" } });
  };

  it("409 SHIPMENT_EXISTS for an order with a live Steadfast shipment: no Pathao call, the Steadfast link is kept", async () => {
    const order = await newOrder("INV-LIVE");
    const shipmentId = await shipFor(order, "in_transit");
    const pathao = pathaoAccepts();

    const res = await as().post("/courier/pathao-create-order").send({ orderId: order._id.toString() }).expect(409);
    expect(res.body).toMatchObject({ code: "SHIPMENT_EXISTS", message: "This order already has a shipment." });
    expect(pathao.isDone()).toBe(false);

    const stored = await inT(() => Order.findById(order._id).lean());
    expect(String(stored.courier.shipmentId)).toBe(String(shipmentId));
    expect(stored.courier.consignmentId).toBe("C-INV-LIVE");
    expect(stored.courier.name).toBe("steadfast");
    expect(stored.orderStatus).toBe("CourierPending");
  });

  it("every live status blocks (booking, booked, unknown_booking, delivered); a cancelled or failed one does not", async () => {
    for (const status of ["booking", "booked", "unknown_booking", "on_hold", "delivered"]) {
      const order = await newOrder(`INV-${status}`);
      await shipFor(order, status);
      await as().post("/courier/pathao-create-order").send({ orderId: order._id.toString() }).expect(409);
    }
    for (const status of ["cancelled", "failed"]) {
      const order = await newOrder(`INV-${status}`);
      await shipFor(order, status);
      const pathao = pathaoAccepts();
      const res = await as().post("/courier/pathao-create-order").send({ orderId: order._id.toString() });
      // The guard let it through to Pathao, and the booking is stored (BUG-076)
      expect(res.status).toBe(201);
      expect(pathao.isDone()).toBe(true);
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.courier).toMatchObject({ name: "pathao", trackingId: "PT-1" });
      expect(stored.orderStatus).toBe("Courier");
      nock.cleanAll();
    }
  });

  it("bulk: a live-Steadfast order gets a refused row and is not sent; the others are", async () => {
    const live = await newOrder("INV-B-LIVE");
    await shipFor(live, "booked");
    const free = await newOrder("INV-B-FREE");
    const pathao = pathaoAccepts();

    const res = await as().post("/courier/pathao-bulk-create-orders").send({ orderIds: [live._id.toString(), free._id.toString()] });
    expect(pathao.isDone()).toBe(true); // exactly one create call: nock answers once
    const rows = res.body.data;
    const liveRow = rows.find((r) => String(r.orderId) === String(live._id));
    expect(liveRow).toMatchObject({ success: false, code: "SHIPMENT_EXISTS" });
    expect(rows.some((r) => String(r.orderId) === String(free._id))).toBe(true);
    const stored = await inT(() => Order.findById(live._id).lean());
    expect(stored.courier.name).toBe("steadfast");
  });

  it("the Pathao booking list leaves out orders with a live Steadfast shipment", async () => {
    const live = await newOrder("INV-L-LIVE");
    await shipFor(live, "in_transit");
    const cancelled = await newOrder("INV-L-CANCELLED");
    await shipFor(cancelled, "cancelled");
    await newOrder("INV-L-FREE");
    await inT(() => Order.create({
      items: [], totalAmount: 1, finalAmount: 1, paymentMethod: "cod", orderStatus: "Pending", invoiceId: "INV-L-PENDING",
      shippingInfo: { fullName: "R", phone: "01712345678", address: "D" },
    }));

    const res = await as().get("/order/getallcourierpendingorder").expect(200);
    expect(res.body.data.map((o) => o.invoiceId).sort()).toEqual(["INV-L-CANCELLED", "INV-L-FREE"]);
  });

  it("a malformed orderId is not a server error from the guard", async () => {
    const res = await as().post("/courier/pathao-create-order").send({ orderId: "not-an-id" });
    expect(res.status).not.toBe(409);
    expect(await inT(() => Shipment.countDocuments({ order: new mongoose.Types.ObjectId() }))).toBe(0);
  });

  describe("[BUG-076] a Pathao booking is stored once Pathao accepts it", () => {
    const TOKEN_CANARY = "pathao-access-CANARY-7f3a";
    const BODY_CANARY = "PATHAO-BODY-CANARY-91c2";
    const logs = () => [console.log, console.error, console.warn]
      .flatMap((m) => m.mock?.calls || [])
      .map((call) => JSON.stringify(call, (k, v) => (v instanceof Error ? `${v.name}:${v.message}:${JSON.stringify(v.response?.data ?? null)}` : v)))
      .join("\n");
    const token = () => nock(PATHAO).post(/issue-token/).optionally().reply(200, { access_token: TOKEN_CANARY, refresh_token: "r", expires_in: 3600 });
    const book = (order) => as().post("/courier/pathao-create-order").send({ orderId: order._id.toString() });

    beforeEach(() => {
      jest.spyOn(console, "warn").mockImplementation(() => {});
    });

    it("a successful booking answers 201 and stores the tracking id and orderStatus Courier, with no raw Pathao body", async () => {
      const order = await newOrder("INV-P-OK");
      token();
      const pathao = nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-OK", order_status: "Pending" } });
      const res = await book(order).expect(201);
      expect(pathao.isDone()).toBe(true);
      expect(res.body.data.courier).toMatchObject({ name: "pathao", trackingId: "PT-OK" });
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.orderStatus).toBe("Courier");
      expect(stored.courier).toMatchObject({ name: "pathao", trackingId: "PT-OK", status: "Pending" });
      expect(stored.courier.rawResponse ?? null).toBeNull();
      expect(JSON.stringify(stored)).not.toContain(TOKEN_CANARY);
      expect(logs()).not.toContain(TOKEN_CANARY);
    });

    it("an order already past Courier keeps its status", async () => {
      const order = await newOrder("INV-P-SHIPPED");
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { orderStatus: "Shipped" } }));
      token();
      nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-SH", order_status: "Pending" } });
      await book(order).expect(201);
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.orderStatus).toBe("Shipped");
      expect(stored.courier.trackingId).toBe("PT-SH");
    });

    it("a second booking of the same order answers 409 and Pathao is not called again", async () => {
      const order = await newOrder("INV-P-TWICE");
      token();
      nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-1ST", order_status: "Pending" } });
      await book(order).expect(201);
      const again = nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-2ND", order_status: "Pending" } });
      const res = await book(order).expect(409);
      expect(res.body).toMatchObject({ code: "SHIPMENT_EXISTS", message: "This order already has a shipment." });
      expect(again.isDone()).toBe(false);
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.courier.trackingId).toBe("PT-1ST");
    });

    it("if the status step fails after Pathao accepted, the tracking id is still stored and a retry is 409", async () => {
      const order = await newOrder("INV-P-HALF");
      token();
      nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-HALF", order_status: "Pending" } });
      const real = Order.updateOne.bind(Order);
      jest.spyOn(Order, "updateOne").mockImplementation((filter, update, ...rest) => {
        if (update?.$set?.orderStatus) return Promise.reject(new Error(`db down ${BODY_CANARY}`));
        return real(filter, update, ...rest);
      });
      const res = await book(order);
      expect(res.status).toBeLessThan(500);
      Order.updateOne.mockRestore();
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.courier).toMatchObject({ name: "pathao", trackingId: "PT-HALF" });
      const again = nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-X", order_status: "Pending" } });
      await book(order).expect(409);
      expect(again.isDone()).toBe(false);
      expect(logs()).not.toContain(BODY_CANARY);
    });

    it("a Pathao error answers a fixed message; no token and no Pathao body text in the response or the logs", async () => {
      const order = await newOrder("INV-P-ERR");
      token();
      nock(PATHAO).post("/aladdin/api/v1/orders").reply(422, { message: BODY_CANARY, errors: { recipient_phone: [BODY_CANARY] } });
      const res = await book(order);
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.message).toBe("Failed to create Pathao order");
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(BODY_CANARY);
      expect(text).not.toContain(TOKEN_CANARY);
      expect(logs()).not.toContain(BODY_CANARY);
      expect(logs()).not.toContain(TOKEN_CANARY);
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.orderStatus).toBe("CourierPending");
      expect(stored.courier?.trackingId ?? null).toBeNull();
    });

    it("a 200 answer without code 200 is a fixed-message failure too", async () => {
      const order = await newOrder("INV-P-CODE");
      token();
      nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 400, message: BODY_CANARY });
      const res = await book(order);
      expect(res.body.message).toBe("Failed to create Pathao order");
      expect(JSON.stringify(res.body)).not.toContain(BODY_CANARY);
      expect(logs()).not.toContain(BODY_CANARY);
    });
  });
  describe("[BUG-076 follow-up] concurrent bookings of one order reach Pathao once (atomic per-order claim)", () => {
    const CREATE = "/aladdin/api/v1/orders";
    const book = (order) => as().post("/courier/pathao-create-order").send({ orderId: order._id.toString() });
    // The token is cached after the first issue; persist so two parallel requests can both get one
    const token = () => nock(PATHAO).post(/issue-token/).optionally().reply(200, { access_token: "t", refresh_token: "r", expires_in: 3600 }).persist();
    const claimOf = async (order) => {
      const stored = await inT(() => Order.findById(order._id).lean());
      return { at: stored.courier?.pathaoClaimAt ?? null, id: stored.courier?.pathaoClaimId ?? null, stored };
    };

    beforeEach(() => {
      jest.spyOn(console, "warn").mockImplementation(() => {});
    });

    it("two requests at the same moment: one 201, one 409, and Pathao is called exactly once", async () => {
      const order = await newOrder("INV-C-RACE");
      token();
      // Slow first answer, so the second request is in flight while the first holds the claim
      const first = nock(PATHAO).post(CREATE).once().delay(300).reply(200, { code: 200, data: { consignment_id: "PT-RACE-1", order_status: "Pending" } });
      const second = nock(PATHAO).post(CREATE).reply(200, { code: 200, data: { consignment_id: "PT-RACE-2", order_status: "Pending" } });

      const [a, b] = await Promise.all([book(order), book(order)]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const refused = a.status === 409 ? a : b;
      expect(["SHIPMENT_EXISTS", "BOOKING_IN_PROGRESS"]).toContain(refused.body.code);
      expect(first.isDone()).toBe(true);
      expect(second.isDone()).toBe(false);

      const { at, id, stored } = await claimOf(order);
      expect(stored.courier).toMatchObject({ name: "pathao", trackingId: "PT-RACE-1" });
      expect(at).toBeNull();
      expect(id).toBeNull();
    });

    it("while a live claim is held, a booking answers 409 BOOKING_IN_PROGRESS and Pathao is not called", async () => {
      const order = await newOrder("INV-C-LIVE");
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { "courier.pathaoClaimAt": new Date(), "courier.pathaoClaimId": "held-claim" } }));
      token();
      const pathao = nock(PATHAO).post(CREATE).reply(200, { code: 200, data: { consignment_id: "PT-NO", order_status: "Pending" } });
      const res = await book(order).expect(409);
      expect(res.body).toMatchObject({ code: "BOOKING_IN_PROGRESS", message: "A booking for this order is already in progress." });
      expect(pathao.isDone()).toBe(false);
      expect((await claimOf(order)).id).toBe("held-claim");
    });

    it("a Pathao failure releases the claim: a retry right after succeeds and calls Pathao once", async () => {
      const order = await newOrder("INV-C-RETRY");
      token();
      nock(PATHAO).post(CREATE).once().reply(500, { message: "down" });
      const res = await book(order);
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.message).toBe("Failed to create Pathao order");
      const released = await claimOf(order);
      expect(released.at).toBeNull();
      expect(released.id).toBeNull();

      const retry = nock(PATHAO).post(CREATE).once().reply(200, { code: 200, data: { consignment_id: "PT-RETRY", order_status: "Pending" } });
      const extra = nock(PATHAO).post(CREATE).reply(200, { code: 200, data: { consignment_id: "PT-EXTRA", order_status: "Pending" } });
      await book(order).expect(201);
      expect(retry.isDone()).toBe(true);
      expect(extra.isDone()).toBe(false);
      expect((await claimOf(order)).stored.courier.trackingId).toBe("PT-RETRY");
    });

    it("a non-200 Pathao code releases the claim too", async () => {
      const order = await newOrder("INV-C-CODE");
      token();
      nock(PATHAO).post(CREATE).once().reply(200, { code: 400, message: "bad" });
      await book(order);
      const { at, id } = await claimOf(order);
      expect(at).toBeNull();
      expect(id).toBeNull();
    });

    it("a stale claim (121 s old) does not block a new booking", async () => {
      const order = await newOrder("INV-C-STALE");
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { "courier.pathaoClaimAt": new Date(Date.now() - 121 * 1000), "courier.pathaoClaimId": "crashed" } }));
      token();
      const pathao = nock(PATHAO).post(CREATE).once().reply(200, { code: 200, data: { consignment_id: "PT-STALE", order_status: "Pending" } });
      await book(order).expect(201);
      expect(pathao.isDone()).toBe(true);
      const { at, id, stored } = await claimOf(order);
      expect(stored.courier.trackingId).toBe("PT-STALE");
      expect(at).toBeNull();
      expect(id).toBeNull();
    });

    it("an old request whose claim was replaced cannot release the newer claim", async () => {
      const order = await newOrder("INV-C-OLD");
      token();
      // While the old request waits on Pathao, its claim expires and a newer request takes over
      nock(PATHAO).post(CREATE).once().reply(async () => {
        await inT(() => Order.updateOne({ _id: order._id }, { $set: { "courier.pathaoClaimAt": new Date(), "courier.pathaoClaimId": "newer-claim" } }));
        return [500, { message: "down" }];
      });
      const res = await book(order);
      expect(res.status).toBeGreaterThanOrEqual(500);
      const { at, id } = await claimOf(order);
      expect(id).toBe("newer-claim");
      expect(at).not.toBeNull();
    });

    describe("(closeout2 review I1) the create call is bounded and the success write needs our claim", () => {
      const PathaoCourier = require("../../src/service/couriers/PathaoCourier");
      const axios = require("axios");
      afterEach(() => {
        PathaoCourier.createTimeoutMs = PathaoCourier.PATHAO_CREATE_TIMEOUT_MS;
      });

      it("the create call carries a 30 s timeout, well under the 120 s claim", async () => {
        expect(PathaoCourier.PATHAO_CREATE_TIMEOUT_MS).toBe(30000);
        expect(PathaoCourier.PATHAO_CREATE_TIMEOUT_MS).toBeLessThan(PathaoCourier.PATHAO_CLAIM_TTL_MS / 2);
        const order = await newOrder("INV-T-CFG");
        token();
        nock(PATHAO).post(CREATE).once().reply(200, { code: 200, data: { consignment_id: "PT-CFG", order_status: "Pending" } });
        const spy = jest.spyOn(axios, "post");
        await book(order).expect(201);
        const createCall = spy.mock.calls.find(([url]) => String(url).endsWith(CREATE));
        expect(createCall[2].timeout).toBe(30000);
      });

      it("a hanging Pathao call times out, releases the claim with a fixed error, and a retry books once", async () => {
        PathaoCourier.createTimeoutMs = 150; // stands in for 30 s
        const order = await newOrder("INV-T-HANG");
        token();
        nock(PATHAO).post(CREATE).once().delay(2000).reply(200, { code: 200, data: { consignment_id: "PT-HUNG", order_status: "Pending" } });
        const res = await book(order);
        expect(res.status).toBeGreaterThanOrEqual(500);
        expect(res.body.message).toBe("Failed to create Pathao order");
        const released = await claimOf(order);
        expect(released.at).toBeNull();
        expect(released.id).toBeNull();
        expect(released.stored.courier?.trackingId ?? null).toBeNull();
        const text = [console.log, console.error, console.warn].flatMap((m) => m.mock?.calls || []).map((c) => JSON.stringify(c)).join("\n");
        expect(text).not.toMatch(/timeout of|ECONNABORTED|PT-HUNG/);

        nock.cleanAll();
        token();
        PathaoCourier.createTimeoutMs = PathaoCourier.PATHAO_CREATE_TIMEOUT_MS;
        const retry = nock(PATHAO).post(CREATE).once().reply(200, { code: 200, data: { consignment_id: "PT-AFTER", order_status: "Pending" } });
        const extra = nock(PATHAO).post(CREATE).reply(200, { code: 200, data: { consignment_id: "PT-EXTRA", order_status: "Pending" } });
        await book(order).expect(201);
        expect(retry.isDone()).toBe(true);
        expect(extra.isDone()).toBe(false);
        expect((await claimOf(order)).stored.courier.trackingId).toBe("PT-AFTER");
      });

      it("a success after the claim was taken over does not overwrite the tracking id; one fixed warning names both ids", async () => {
        const order = await newOrder("INV-T-LOST");
        token();
        nock(PATHAO).post(CREATE).once().reply(async () => {
          // Another request took over and stored its own booking while this one waited
          await inT(() => Order.updateOne({ _id: order._id }, {
            $set: { "courier.name": "pathao", "courier.trackingId": "PT-WINNER" },
            $unset: { "courier.pathaoClaimAt": "", "courier.pathaoClaimId": "" },
          }));
          return [200, { code: 200, data: { consignment_id: "PT-LATE", order_status: "Pending" } }];
        });
        const res = await book(order);
        expect(res.status).toBe(409);
        const { stored } = await claimOf(order);
        expect(stored.courier.trackingId).toBe("PT-WINNER");
        expect(stored.orderStatus).toBe("CourierPending");
        expect(console.warn).toHaveBeenCalledWith(`[Courier:pathao] booking not stored, claim taken over order=${order._id} consignment=PT-LATE`);
      });
    });

    it("the claim and the booking keep the order's other courier fields", async () => {
      const order = await newOrder("INV-C-KEEP");
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { "courier.lastAutoStatus": "CourierPending" } }));
      token();
      nock(PATHAO).post(CREATE).once().reply(200, { code: 200, data: { consignment_id: "PT-KEEP", order_status: "Pending" } });
      await book(order).expect(201);
      const { stored } = await claimOf(order);
      expect(stored.courier).toMatchObject({ name: "pathao", trackingId: "PT-KEEP", lastAutoStatus: "CourierPending" });
    });
  });

  describe("(close-out review I1) the Pathao webhook and the booking log fixed strings only", () => {
    const PHONE = "01799988877";
    const ADDRESS = "ADDRESS-CANARY-House 9 Road 4";
    const BODY_FIELD = "PATHAO-HOOK-BODY-CANARY-55";
    const ERROR_TEXT = "MONGO-ERROR-CANARY-66";
    const SECRET = "pathao-hook-secret-1";
    const logged = () => [console.log, console.error, console.warn, console.info]
      .flatMap((m) => m.mock?.calls || [])
      .map((call) => JSON.stringify(call, (k, v) => (v instanceof Error ? `${v.name}:${v.message}` : v)))
      .join("\n");
    const hook = (body) => request(ctx.server).post(`/api/v1/hooks/pathao/${tenant.webhookKey}`).set("x-pathao-signature", SECRET).send(body);
    const booked = async (invoiceId, trackingId) => {
      const order = await inT(() => Order.create({
        items: [], totalAmount: 900, finalAmount: 960, paymentMethod: "cod", orderStatus: "Courier", invoiceId,
        shippingInfo: { fullName: "Canary Name", phone: PHONE, address: ADDRESS },
        courier: { name: "pathao", trackingId, status: "Pending" },
      }));
      return order;
    };

    beforeEach(async () => {
      await settings.updateSection(tenant._id, "pathao", { webhookSecret: SECRET });
      settings.clearSettingsCache();
      jest.spyOn(console, "warn").mockImplementation(() => {});
      jest.spyOn(console, "info").mockImplementation(() => {});
    });

    it("a matching webhook updates the courier status (capped) and logs no body, order document or customer detail", async () => {
      const order = await booked("INV-H-OK", "PT-H1");
      const longStatus = `Delivered-${"x".repeat(500)}`;
      await hook({ consignment_id: "PT-H1", order_status: longStatus, recipient_phone: PHONE, note: BODY_FIELD }).expect(202);
      await eventually(async () => {
        const stored = await inT(() => Order.findById(order._id).lean());
        expect(stored.courier.status.startsWith("Delivered-")).toBe(true);
      });
      const stored = await inT(() => Order.findById(order._id).lean());
      expect(stored.courier.status.length).toBeLessThanOrEqual(50);
      const text = logged();
      for (const canary of [PHONE, ADDRESS, BODY_FIELD, "Canary Name"]) expect(text).not.toContain(canary);
    });

    it("a failing webhook update logs a fixed string, not the error object or the body", async () => {
      await booked("INV-H-ERR", "PT-H2");
      jest.spyOn(Order, "findOneAndUpdate").mockRejectedValue(new Error(`${ERROR_TEXT} ${PHONE}`));
      await hook({ consignment_id: "PT-H2", order_status: "Delivered", recipient_address: ADDRESS, note: BODY_FIELD }).expect(202);
      await eventually(() => expect(console.error).toHaveBeenCalled());
      const text = logged();
      for (const canary of [PHONE, ADDRESS, BODY_FIELD, ERROR_TEXT]) expect(text).not.toContain(canary);
    });

    it("if storing the booking fails after Pathao accepted, one fixed warning names the order and consignment ids, and the answer is the fixed message", async () => {
      const order = await newOrder("INV-H-LOST");
      nock(PATHAO).post(/issue-token/).optionally().reply(200, { access_token: "t", refresh_token: "r", expires_in: 3600 });
      nock(PATHAO).post("/aladdin/api/v1/orders").reply(200, { code: 200, data: { consignment_id: "PT-LOST", order_status: "Pending" } });
      jest.spyOn(Order, "updateOne").mockRejectedValue(new Error(`${ERROR_TEXT} ${PHONE}`));
      const res = await as().post("/courier/pathao-create-order").send({ orderId: order._id.toString() });
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.message).toBe("Failed to create Pathao order");
      expect(console.warn).toHaveBeenCalledWith(`[Courier:pathao] booking not stored order=${order._id} consignment=PT-LOST`);
      const text = logged();
      for (const canary of [PHONE, ERROR_TEXT]) expect(text).not.toContain(canary);
    });
  });
});
