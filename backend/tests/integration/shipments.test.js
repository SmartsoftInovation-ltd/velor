const util = require("util");
const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { eventually } = require("../helpers/wait");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const { auditQueue } = require("../../src/queues/audit.queue");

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

const DTO_KEYS = [
  "id", "orderId", "invoice", "provider", "status", "bucket", "providerStatus", "consignmentId", "trackingCode",
  "trackingUrl", "pendingConsignmentId", "recipient", "codAmount", "codCollected", "deliveryCharge", "deliveryType", "flags", "serviceAlert",
  "error", "actions", "returnReceivedAt", "lastSyncedAt", "createdAt", "createdBy",
  // P4: provider-neutral fees, payout, return progress and the last signed webhook
  "fees", "payout", "returnProgress", "lastWebhookAt",
].sort();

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

const containsKey = (text) => text.includes(TEST_KEYS.apiKey) || text.includes(TEST_KEYS.secretKey);

describe("/shipments routes (H1, H2, H3, H9, H10, H11, H13)", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const newOrder = (over) => inA(() => Order.create(fixtureOrder(over)));
  const shipmentsIn = (inT) => inT(() => Shipment.find({}).lean());
  const apiLogs = () => inA(() => CourierApiLog.countDocuments({}));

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

  const bookOk = async (orderId) => {
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.success"));
    const res = await asA().post("/shipments").send({ orderId: String(orderId) });
    expect(res.status).toBe(201);
    return res.body.data;
  };
  const bookFailed = async (orderId) => {
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.400_errors"));
    const res = await asA().post("/shipments").send({ orderId: String(orderId) });
    expect(res.status).toBe(422);
    return res.body.data.shipmentId;
  };
  const auditJobs = async () => (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
    .filter((j) => j.data.entity?.type === "shipment");
  const consoleText = () =>
    ["log", "error", "warn"].flatMap((m) => console[m].mock.calls.map((args) => args.map((a) => util.inspect(a, { depth: 6 })).join(" ")))
      .join("\n");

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
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    ["log", "error", "warn"].forEach((m) => console[m].mockClear?.());
  });
  afterEach(() => {
    nock.cleanAll();
  });

  // Validation runs before the gate (Global chain: authGuard, authorize, validate,
  // requireCourierV2), so these requests are valid: a flag-off store must answer 404.
  it("1. gate: with courierV2 off every route answers 404, even for the owner, and Steadfast is not called", async () => {
    await connect(A, { courierV2: false });
    const order = await newOrder();
    const oid = String(order._id);
    const sid = String(new mongoose.Types.ObjectId());
    const calls = [
      asA().get("/shipments/ready"),
      asA().post("/shipments/preview").send({ orderId: oid }),
      asA().post("/shipments").send({ orderId: oid }),
      asA().get(`/shipments/by-order/${oid}`),
      asA().get(`/shipments/${sid}`),
      asA().get(`/shipments/${sid}/events`),
      asA().post(`/shipments/${sid}/retry`).send({}),
    ];
    for (const req of calls) {
      const res = await req;
      expect(res.status).toBe(404);
      expectErrorEnvelope(res.body, 404);
      expect(res.body.message).toBe("Not found");
      expect(res.body.code).toBeUndefined();
    }
    expect(await shipmentsIn(inA)).toEqual([]);
    expect(await apiLogs()).toBe(0);
  });

  it("2. H3 happy path: 201 with the exact DTO, and one audit CREATE with no key in it", async () => {
    const order = await newOrder();
    const sf = nock(ORIGIN).post(CREATE, REQUEST_BODY).reply(...reply("create_order.success"));
    const res = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(res.status).toBe(201);
    expect(sf.isDone()).toBe(true);
    expect(res.body).toMatchObject({ status: "OK", statusCode: 201, message: "Shipment booked" });
    expect(Object.keys(res.body.data).sort()).toEqual(DTO_KEYS);
    expect(res.body.data).toMatchObject({
      status: "booked", trackingCode: "15BAEB8A", trackingUrl: "https://steadfast.com.bd/tl/a1b2c3d4",
      orderId: String(order._id), invoice: INVOICE, consignmentId: "1424107", codAmount: 1060,
      createdBy: { id: String(ownerA._id), name: "Owner A" },
    });
    expect(containsKey(JSON.stringify(res.body))).toBe(false);

    await eventually(async () => {
      const jobs = await auditJobs();
      expect(jobs).toHaveLength(1);
      expect(jobs[0].data).toMatchObject({
        action: "CREATE",
        entity: { type: "shipment", id: res.body.data.id, label: INVOICE },
        after: { status: "booked", invoice: INVOICE, consignmentId: "1424107", codAmount: 1060 },
      });
      expect(jobs[0].data.after.codOverride).toBeUndefined();
      expect(containsKey(JSON.stringify(jobs[0].data))).toBe(false);
    });
    expect(containsKey(consoleText())).toBe(false);
  });

  it("3. records the tracking code after a successful booking through POST /shipments [BUG-073]", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
    const res = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(res.status).toBe(201);

    const doc = await inA(() => Order.findById(order._id));
    expect(doc.courier.trackingId).toBe("15BAEB8A");
    expect(doc.courier.name).toBe("steadfast");
    expect(doc.orderStatus).toBe("Confirmed");
    // The legacy path failed exactly here: order.save() rejected an out-of-enum orderStatus
    await expect(inA(() => doc.save())).resolves.toBeTruthy();
  });

  it("4. H3 concurrency: two parallel bookings give [201, 409], one shipment, one Steadfast call", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).once().delay(300).reply(...reply("create_order.success"));
    const [r1, r2] = await Promise.all([
      asA().post("/shipments").send({ orderId: String(order._id) }),
      asA().post("/shipments").send({ orderId: String(order._id) }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const ok = r1.status === 201 ? r1 : r2;
    const conflict = r1.status === 409 ? r1 : r2;
    expect(conflict.body.code).toBe("SHIPMENT_EXISTS");
    expect(conflict.body.data.shipmentId).toBe(ok.body.data.id);
    expect(await shipmentsIn(inA)).toHaveLength(1);
    expect(nock.isDone()).toBe(true);
    expect(await apiLogs()).toBe(1);
  });

  describe("5. H3 422", () => {
    it("a bad phone is COURIER_VALIDATION_FAILED with no shipment and no HTTP", async () => {
      const order = await newOrder();
      const res = await asA().post("/shipments").send({ orderId: String(order._id), overrides: { phone: "12345" } });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("COURIER_VALIDATION_FAILED");
      expect(res.body.data.fields["recipient.phone"]).toEqual(expect.any(String));
      expect(await shipmentsIn(inA)).toEqual([]);
      expect(await apiLogs()).toBe(0);
    });

    it("a Pending order is SHIPMENT_NOT_ELIGIBLE with its reasons", async () => {
      const order = await newOrder({ orderStatus: "Pending" });
      const res = await asA().post("/shipments").send({ orderId: String(order._id) });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
      expect(res.body.data.reasons.map((r) => r.code)).toContain("ORDER_STATUS");
      expect(await shipmentsIn(inA)).toEqual([]);
    });

    it("a Steadfast 400 is 422 with the shipmentId, and the shipment shows failed with canRetry", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.400_errors"));
      const res = await asA().post("/shipments").send({ orderId: String(order._id) });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("COURIER_VALIDATION_FAILED");
      expect(res.body.data.shipmentId).toEqual(expect.any(String));
      const got = await asA().get(`/shipments/${res.body.data.shipmentId}`);
      expect(got.status).toBe(200);
      expect(got.body.data.status).toBe("failed");
      expect(got.body.data.actions.canRetry).toBe(true);
    });
  });

  it("6. H3 400 (Joi): missing or malformed orderId and a half-given COD override", async () => {
    const order = await newOrder();
    const oid = String(order._id);
    for (const body of [
      {},
      { orderId: "x" },
      { orderId: oid, overrides: { codAmount: 5 } },
      { orderId: oid, overrides: { codReason: "x" } },
    ]) {
      const res = await asA().post("/shipments").send(body);
      expect(res.status).toBe(400);
      expectErrorEnvelope(res.body, 400);
    }
    expect(await shipmentsIn(inA)).toEqual([]);
  });

  it("7. H3 401: COURIER_AUTH_FAILED, then the next order is refused with no HTTP", async () => {
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).once().reply(...reply("create_order.401"));
    const res = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("COURIER_AUTH_FAILED");
    expect(containsKey(JSON.stringify(res.body))).toBe(false);

    const other = await newOrder({ invoiceId: "SL-22222222" });
    const res2 = await asA().post("/shipments").send({ orderId: String(other._id) });
    expect(res2.status).toBe(502);
    expect(res2.body.code).toBe("COURIER_AUTH_FAILED");
    expect(await apiLogs()).toBe(1);
    expect(await shipmentsIn(inA)).toHaveLength(1);
    expect(containsKey(consoleText())).toBe(false);
  });

  it("8. H3 202 on a timeout, then reconcile adopts the parcel", async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    const order = await newOrder();
    nock(ORIGIN).post(CREATE).delay(500).reply(...reply("create_order.success"));
    const res = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(res.status).toBe(202);
    expect(res.body.message).toBe("Steadfast is slow to answer; we are checking the booking");
    expect(res.body.data.status).toBe("unknown_booking");
    expect(res.body.data.bucket).toBeNull();
    expect(containsKey(JSON.stringify(res.body))).toBe(false);
    nock.cleanAll();
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;

    nock(ORIGIN).get(STATUS).once().reply(...reply("status_by_invoice"));
    nock(ORIGIN).get(TRACKINGS).once().reply(...reply("trackings"));
    const out = await inA(() => shipmentService.reconcile(res.body.data.id));
    expect(out.result).toBe("adopted");

    const got = await asA().get(`/shipments/${res.body.data.id}`);
    expect(got.status).toBe(200);
    expect(got.body.data.consignmentId).toBe("1424107");
    await eventually(async () => {
      const jobs = await auditJobs();
      expect(jobs).toHaveLength(1);
      expect(containsKey(JSON.stringify(jobs[0].data))).toBe(false);
    });
    expect(containsKey(consoleText())).toBe(false);
  });

  it("9. H3 503: the kill switch answers COURIER_DISABLED", async () => {
    process.env.COURIER_STEADFAST_ENABLED = "false";
    const order = await newOrder();
    const res = await asA().post("/shipments").send({ orderId: String(order._id) });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("COURIER_DISABLED");
    expect(await shipmentsIn(inA)).toEqual([]);
  });

  describe("10. permissions", () => {
    it("courier-delivery:view reads H1 and H9 but cannot preview, book or retry", async () => {
      const order = await newOrder();
      const booked = await bookOk(order._id);
      const viewer = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view"] } }));
      const oid = String(order._id);
      expect((await asA(viewer).post("/shipments/preview").send({ orderId: oid })).status).toBe(403);
      expect((await asA(viewer).post("/shipments").send({ orderId: oid })).status).toBe(403);
      expect((await asA(viewer).post(`/shipments/${booked.id}/retry`).send({})).status).toBe(403);
      expect((await asA(viewer).get("/shipments/ready")).status).toBe(200);
      const one = await asA(viewer).get(`/shipments/${booked.id}`);
      expect(one.status).toBe(200);
      // The DTO's actions follow the viewer's own permissions
      expect(one.body.data.actions.canCancelRequest).toBe(false);
    });

    it("courier-delivery:view+add cannot change the COD amount, and books without it", async () => {
      const order = await newOrder();
      const staff = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view", "add"] } }));
      const denied = await asA(staff).post("/shipments")
        .send({ orderId: String(order._id), overrides: { codAmount: 900, codReason: "Discount agreed" } });
      expect(denied.status).toBe(403);
      expect(await shipmentsIn(inA)).toEqual([]);

      nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const ok = await asA(staff).post("/shipments").send({ orderId: String(order._id) });
      expect(ok.status).toBe(201);
    });

    it("order:view alone opens H11 but not H9", async () => {
      const order = await newOrder();
      const booked = await bookOk(order._id);
      const orderViewer = tokenFor(await createUserIn(A, { grants: { order: ["view"] } }));
      const list = await asA(orderViewer).get(`/shipments/by-order/${order._id}`);
      expect(list.status).toBe(200);
      expect(list.body.data.items.map((s) => s.id)).toEqual([booked.id]);
      expect((await asA(orderViewer).get(`/shipments/${booked.id}`)).status).toBe(403);
    });

    it("the owner's COD override is booked and audited with its original amount and reason", async () => {
      const order = await newOrder();
      nock(ORIGIN).post(CREATE).reply(...reply("create_order.success"));
      const res = await asA().post("/shipments")
        .send({ orderId: String(order._id), overrides: { codAmount: 1000, codReason: "Discount agreed" } });
      expect(res.status).toBe(201);
      expect(res.body.data.codAmount).toBe(1000);
      await eventually(async () => {
        const [job] = await auditJobs();
        expect(job.data.after.codOverride).toEqual({ original: 1060, reason: "Discount agreed" });
      });
    });
  });

  it("11. H2 preview: eligible, the fixture payload, and no HTTP", async () => {
    const order = await newOrder();
    const res = await asA().post("/shipments/preview").send({ orderId: String(order._id) });
    expect(res.status).toBe(200);
    expect(res.body.data.eligible).toBe(true);
    expect(res.body.data.payload).toEqual(REQUEST_BODY);
    expect(res.body.data.input).toBeUndefined();
    expect(await apiLogs()).toBe(0);
    expect(await shipmentsIn(inA)).toEqual([]);
  });

  it("11b. H2 preview takes a failed shipmentId for a retry preview; a bad id is a 400", async () => {
    const order = await newOrder();
    const failed = await inA(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: order.invoiceId, status: "failed", active: false,
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" }, codAmount: 1060,
    }));
    const res = await asA().post("/shipments/preview").send({ orderId: String(order._id), shipmentId: String(failed._id) });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ eligible: true, payload: REQUEST_BODY });
    const bad = await asA().post("/shipments/preview").send({ orderId: String(order._id), shipmentId: "nope" });
    expect(bad.status).toBe(400);
  });

  it("12. H1 ready: bookable orders without a shipment, cursor paging, limit capped", async () => {
    const booked = await newOrder();
    await bookOk(booked._id);
    await newOrder({ invoiceId: "SL-PENDING1", orderStatus: "Pending" });
    const first = await newOrder({ invoiceId: "SL-READY001" });
    const second = await newOrder({ invoiceId: "SL-READY002" });

    const all = await asA().get("/shipments/ready");
    expect(all.status).toBe(200);
    expect(all.body.data.items.map((i) => i.orderId)).toEqual([String(second._id), String(first._id)]);
    expect(all.body.data.nextCursor).toBeNull();
    expect(all.body.data.items[0]).toEqual({
      orderId: String(second._id),
      invoiceId: "SL-READY002",
      orderStatus: "Confirmed",
      paymentStatus: expect.anything(),
      recipient: { name: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060,
      itemsCount: 1,
      createdAt: expect.any(String),
      eligible: true,
      reasons: [],
      fields: {},
      retryShipmentId: null,
    });

    const page1 = await asA().get("/shipments/ready?limit=1");
    expect(page1.body.data.items.map((i) => i.orderId)).toEqual([String(second._id)]);
    expect(page1.body.data.nextCursor).toBe(String(second._id));
    const page2 = await asA().get(`/shipments/ready?limit=1&cursor=${page1.body.data.nextCursor}`);
    expect(page2.body.data.items.map((i) => i.orderId)).toEqual([String(first._id)]);
    expect(page2.body.data.nextCursor).toBeNull();

    expect((await asA().get("/shipments/ready?limit=101")).status).toBe(400);
    expect((await asA().get("/shipments/ready?cursor=nope")).status).toBe(400);
  });

  describe("13. H9 / H10 / H11", () => {
    it("H9 returns the DTO and H10 the stored events oldest first, with no HTTP", async () => {
      const order = await newOrder();
      const booked = await bookOk(order._id);
      const logsBefore = await apiLogs();

      const one = await asA().get(`/shipments/${booked.id}`);
      expect(one.status).toBe(200);
      // H9 alone carries orderDeleted (the order is checked here, not for every row of a list)
      expect(Object.keys(one.body.data).sort()).toEqual([...DTO_KEYS, "orderDeleted"].sort());
      expect(one.body.data).toEqual({ ...booked, orderDeleted: false });

      const ev = await asA().get(`/shipments/${booked.id}/events`);
      expect(ev.status).toBe(200);
      expect(ev.body.data.trackingFetchedAt).toBeNull();
      expect(ev.body.data.items.map((e) => e.status)).toEqual(["booking", "booked"]);
      const times = ev.body.data.items.map((e) => Date.parse(e.occurredAt));
      expect(times[0]).toBeLessThanOrEqual(times[1]);
      expect(Object.keys(ev.body.data.items[0]).sort())
        .toEqual(["actor", "id", "occurredAt", "providerStatus", "source", "status", "text", "type"]);
      expect(await apiLogs()).toBe(logsBefore);
    });

    it("H11 lists the failed attempt and the booked one, newest first", async () => {
      const order = await newOrder();
      const failedId = await bookFailed(order._id);
      // A later rebook on its own invoice (as after a Steadfast-side cancel)
      const later = await inA(() => Shipment.create({
        order: order._id, provider: "steadfast", invoice: `${INVOICE}-R1`, attempt: 2, status: "booked", active: true,
        consignmentId: "999", recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12" }, codAmount: 1060,
      }));
      const res = await asA().get(`/shipments/by-order/${order._id}`);
      expect(res.status).toBe(200);
      expect(res.body.data.items.map((s) => [s.id, s.status])).toEqual([[String(later._id), "booked"], [failedId, "failed"]]);
    });

    it("a malformed id is 400 and an unknown ObjectId is 404", async () => {
      expect((await asA().get("/shipments/not-an-id")).status).toBe(400);
      expect((await asA().get("/shipments/not-an-id/events")).status).toBe(400);
      expect((await asA().get("/shipments/by-order/not-an-id")).status).toBe(400);
      const unknown = String(new mongoose.Types.ObjectId());
      const res = await asA().get(`/shipments/${unknown}`);
      expect(res.status).toBe(404);
      expectErrorEnvelope(res.body, 404);
      expect((await asA().get(`/shipments/${unknown}/events`)).status).toBe(404);
      expect((await asA().post(`/shipments/${unknown}/retry`).send({})).status).toBe(404);
    });
  });

  it("14. H13 retry: a failed booking is rebooked on the same document and invoice; a booked one is not eligible", async () => {
    const order = await newOrder();
    const failedId = await bookFailed(order._id);
    nock(ORIGIN).post(CREATE, REQUEST_BODY).reply(...reply("create_order.success"));
    const res = await asA().post(`/shipments/${failedId}/retry`).send({});
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Shipment booked");
    expect(res.body.data).toMatchObject({ id: failedId, invoice: INVOICE, status: "booked" });

    await eventually(async () => {
      const jobs = await auditJobs();
      const update = jobs.find((j) => j.data.action === "UPDATE");
      expect(update.data.changes).toEqual([{ field: "status", before: "failed", after: "booked" }]);
    });

    const again = await asA().post(`/shipments/${failedId}/retry`).send({});
    expect(again.status).toBe(422);
    expect(again.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
  });

  it("15. tenant isolation: another store sees none of A's shipments or orders", async () => {
    const order = await newOrder();
    const booked = await bookOk(order._id);
    const logsBefore = await apiLogs();

    expect((await asB().get(`/shipments/${booked.id}`)).status).toBe(404);
    expect((await asB().get(`/shipments/${booked.id}/events`)).status).toBe(404);
    expect((await asB().post(`/shipments/${booked.id}/retry`).send({})).status).toBe(404);

    const other = await newOrder({ invoiceId: "SL-33333333" });
    const cross = await asB().post("/shipments").send({ orderId: String(other._id) });
    expect(cross.status).toBe(404);
    expect(await shipmentsIn(inB)).toEqual([]);
    expect((await shipmentsIn(inA)).map((s) => String(s.order))).toEqual([String(order._id)]);
    expect(await apiLogs()).toBe(logsBefore);
    expect(await inB(() => CourierApiLog.countDocuments({}))).toBe(0);

    const byOrder = await asB().get(`/shipments/by-order/${order._id}`);
    expect(byOrder.status).toBe(200);
    expect(byOrder.body.data).toEqual({ items: [] });
    const ready = await asB().get("/shipments/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.data.items).toEqual([]);
  });
  describe("R16 delete block and H9 orderDeleted", () => {
    const del = (id) => asA().delete(`/order/order-delete/${id}`);
    const rawShipment = (order, status, over = {}) => inA(() => Shipment.create({
      order: order._id, provider: "steadfast", invoice: order.invoiceId, status, active: !["failed", "cancelled"].includes(status),
      consignmentId: over.consignmentId ?? null, recipient: { name: "R", phone: "01712345678", address: "Addr" }, codAmount: 1060, ...over,
    }));

    it("7. an order with a live shipment cannot be deleted; failed, cancelled and delivered ones do not block", async () => {
      const live = await newOrder({ invoiceId: "SL-LIVE0001" });
      await bookOk(live._id);
      const res = await del(live._id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SHIPMENT_EXISTS");
      expect(await inA(() => Order.exists({ _id: live._id }))).toBeTruthy();

      for (const [invoiceId, status] of [["SL-FAILED001", "failed"], ["SL-CANCEL001", "cancelled"], ["SL-DELIV0001", "delivered"]]) {
        const order = await newOrder({ invoiceId });
        const shipment = await rawShipment(order, status);
        await del(order._id).expect(200);
        expect(await inA(() => Order.exists({ _id: order._id }))).toBeNull();
        if (status === "delivered") {
          const h9 = await asA().get(`/shipments/${shipment._id}`).expect(200);
          expect(h9.body.data.orderDeleted).toBe(true);
        }
      }
      // A shipped (booked, in transit) parcel still blocks
      const transit = await newOrder({ invoiceId: "SL-TRANSIT01" });
      await rawShipment(transit, "in_transit");
      expect((await del(transit._id)).status).toBe(409);
    });

    it("7b. a store without courierV2 can delete an order whose legacy shipment is in transit; flipping the flag on blocks it", async () => {
      await connect(A, { courierV2: false });
      const order = await newOrder({ invoiceId: "SL-LEGACYOFF1" });
      await rawShipment(order, "in_transit", { source: "legacy" });
      const kept = await newOrder({ invoiceId: "SL-LEGACYON01" });
      await rawShipment(kept, "in_transit", { source: "legacy" });
      await del(order._id).expect(200);
      await connect(A, { courierV2: true });
      const res = await del(kept._id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SHIPMENT_EXISTS");
    });

    it("8. H9 says orderDeleted false normally and true for an orphan; lists never carry it", async () => {
      const order = await newOrder({ invoiceId: "SL-ORPHAN001" });
      const booked = await bookOk(order._id);
      const normal = await asA().get(`/shipments/${booked.id}`).expect(200);
      expect(normal.body.data.orderDeleted).toBe(false);

      await inA(() => Order.collection.deleteOne({ _id: order._id }));
      const orphan = await asA().get(`/shipments/${booked.id}`).expect(200);
      expect(orphan.body.data.orderDeleted).toBe(true);

      const list = await asA().get(`/shipments/by-order/${order._id}`).expect(200);
      expect(list.body.data.items[0]).not.toHaveProperty("orderDeleted");
    });
  });
});
