jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const fs = require("fs");
const path = require("path");
const nock = require("nock");
const { cache, __reset } = require("../mocks/redisCache");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { createSteadfastClient } = require("../../src/service/couriers/providers/steadfast/steadfastClient");
const { SteadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");

const HOST = "https://steadfast.test.example";
const P = "/api/v1";
const BULK = `${P}/create_order/bulk-order/extended`;
const input = (over = {}) => ({ ...loadFixture("booking_input.sample").body, ...over });
const two = () => [input({ invoice: "SL-0001" }), input({ invoice: "SL-0002" })];
const one = () => [input({ invoice: "SL-0001" })];

let provider;
let onAccountEvent;
let ctx;

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected the call to reject");
}

beforeAll(() => nock.disableNetConnect());
afterAll(() => nock.enableNetConnect());

beforeEach(() => {
  __reset();
  onAccountEvent = jest.fn();
  const pauseStore = createPauseStore({ redis: cache });
  provider = new SteadfastProvider({
    clientFactory: (o) => createSteadfastClient({ ...o, pauseStore, sleep: async () => {}, random: () => 0, rateLimiter: { acquire: async () => {} } }),
  });
  ctx = { tenantId: "t1", credentials: TEST_KEYS, baseUrl: TEST_BASE_URL, shipmentId: "s1", onAccountEvent };
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  nock.cleanAll();
  delete process.env.COURIER_HTTP_BULK_TIMEOUT_MS;
  delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
  jest.restoreAllMocks();
});

describe("Steadfast extended bulk contract", () => {
  it("1. sends one POST with the data wrapper, keys and the extended per-order fields", async () => {
    let sent;
    nock(HOST, { reqheaders: { "Api-Key": TEST_KEYS.apiKey, "Secret-Key": TEST_KEYS.secretKey } })
      .post(BULK, (b) => { sent = b; return true; })
      .reply(200, loadFixture("bulk_extended.mixed").body);
    const recipient = { ...input().recipient, email: "rahim@example.com", altPhone: "01812345678" };
    await provider.bookMany(ctx, [input({ invoice: "SL-0001", recipient }), input({ invoice: "SL-0002", recipient })]);
    expect(Object.keys(sent)).toEqual(["data"]);
    expect(sent.data).toHaveLength(2);
    sent.data.forEach((item) => {
      expect(item).toEqual(expect.objectContaining({
        invoice: expect.any(String),
        recipient_email: "rahim@example.com",
        alternative_phone: "01812345678",
        item_description: "2x T-Shirt (L)",
        total_lot: 2,
      }));
    });
    expect(nock.isDone()).toBe(true);
  });

  it("2. a duplicate invoice item is unknown", async () => {
    nock(HOST).post(BULK).reply(200, loadFixture("bulk_extended.duplicate").body);
    const r = await provider.bookMany(ctx, one());
    expect(r["SL-0001"].outcome).toBe("unknown");
    expect(r["SL-0001"].error.code).toBe("COURIER_DUPLICATE_INVOICE");
  });

  it("3. a success item with no consignment id is unknown, never rejected", async () => {
    nock(HOST).post(BULK).reply(200, loadFixture("bulk_extended.success_without_id").body);
    const r = await provider.bookMany(ctx, one());
    expect(r["SL-0001"].outcome).toBe("unknown");
    expect(r["SL-0001"].error).toMatchObject({
      code: "COURIER_UNAVAILABLE",
      message: "Steadfast accepted this parcel without a consignment id",
      retryable: true,
    });
  });

  it("3b. a success item with no id is unknown even when it carries an error sentence", async () => {
    const body = loadFixture("bulk_extended.success_without_id").body;
    body.data[0].error = ["Something odd"];
    nock(HOST).post(BULK).reply(200, body);
    const r = await provider.bookMany(ctx, one());
    expect(r["SL-0001"].outcome).toBe("unknown");
    expect(r["SL-0001"].error).toMatchObject({ code: "COURIER_UNAVAILABLE", retryable: true });
  });

  it("4. an error item with no sentence is unknown (F11)", async () => {
    const body = loadFixture("bulk_extended.duplicate").body;
    body.data[0].error = null;
    nock(HOST).post(BULK).reply(200, body);
    const r = await provider.bookMany(ctx, one());
    expect(r["SL-0001"].outcome).toBe("unknown");
    expect(r["SL-0001"].error).toMatchObject({ code: "COURIER_UNAVAILABLE", message: "Steadfast did not give a reason" });
  });

  it("5. a JSON-encoded error string still gives every sentence", async () => {
    const body = loadFixture("bulk_extended.mixed").body;
    body.data[0].error = "[\"E1\",\"E2\"]";
    nock(HOST).post(BULK).reply(200, body);
    const r = await provider.bookMany(ctx, two());
    expect(r["SL-0002"].outcome).toBe("rejected");
    expect(r["SL-0002"].error.message).toBe("E1; E2");
  });

  it("6. a timeout makes every invoice unknown", async () => {
    process.env.COURIER_HTTP_BULK_TIMEOUT_MS = "100";
    nock(HOST).post(BULK).times(3).delay(500).reply(200, loadFixture("bulk_extended.mixed").body);
    const r = await provider.bookMany(ctx, two());
    expect(r["SL-0001"].outcome).toBe("unknown");
    expect(r["SL-0002"].outcome).toBe("unknown");
  });

  it("7. a 401 throws COURIER_AUTH_FAILED and records the account event", async () => {
    nock(HOST).post(BULK).reply(401, loadFixture("create_order.401").body);
    const err = await rejection(provider.bookMany(ctx, two()));
    expect(err.code || err.errorCode).toBe("COURIER_AUTH_FAILED");
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "auth_failed" });
  });

  it("8. more than 500 valid inputs throw 422 with no HTTP call", async () => {
    const many = Array.from({ length: 501 }, (_, i) => input({ invoice: `SL-${i}` }));
    const err = await rejection(provider.bookMany(ctx, many));
    expect(err.code || err.errorCode).toBe("COURIER_VALIDATION_FAILED");
    expect(err.statusCode).toBe(422);
    expect(nock.pendingMocks()).toEqual([]);
  });
});

describe("SteadfastProvider.getTracking", () => {
  const TRACK = `${P}/trackings_by_invoice/SL-0001`;

  it("9. maps rows to a stable event shape", async () => {
    nock(HOST).get(TRACK).times(2).reply(200, loadFixture("trackings").body);
    const a = await provider.getTracking(ctx, { invoice: "SL-0001" });
    const b = await provider.getTracking(ctx, { invoice: "SL-0001" });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      text: "Consignment created by Sender(API).",
      occurredAt: "2026-09-20T07:05:31.000Z",
      consignmentId: "1424107",
    });
    expect(a[0].externalId).toMatch(/^[0-9a-f]{24}$/);
    expect(b[0].externalId).toBe(a[0].externalId);
  });

  it("10. drops rows with an invalid date and tolerates missing fields", async () => {
    const body = loadFixture("trackings").body;
    body.tracking.push({ text: "bad", created_at: "nope", consignment_id: 1 });
    body.tracking.push({ created_at: "2026-09-21T01:00:00Z" });
    nock(HOST).get(TRACK).reply(200, body);
    const rows = await provider.getTracking(ctx, { invoice: "SL-0001" });
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ text: "", consignmentId: null });
  });

  it("11. an answer with no tracking list gives []", async () => {
    nock(HOST).get(TRACK).reply(200, { status: 200 });
    expect(await provider.getTracking(ctx, { invoice: "SL-0001" })).toEqual([]);
  });

  it("12. a 404 gives [] and a 503 throws COURIER_UNAVAILABLE", async () => {
    nock(HOST).get(TRACK).reply(404, { status: 404, message: "Not found" });
    expect(await provider.getTracking(ctx, { invoice: "SL-0001" })).toEqual([]);
    nock(HOST).get(TRACK).times(3).reply(503, { message: "down" });
    const err = await rejection(provider.getTracking(ctx, { invoice: "SL-0001" }));
    expect(err.code || err.errorCode).toBe("COURIER_UNAVAILABLE");
  });
});

describe("SteadfastProvider recall, cancel-request, return and payout reads", () => {
  const RETURN = `${P}/create_return_request`;

  it("7. requestReturn sends exactly consignment_id and reason and reports requested", async () => {
    let sent;
    nock(HOST, { reqheaders: { "Api-Key": TEST_KEYS.apiKey } })
      .post(RETURN, (b) => { sent = b; return true; })
      .reply(201, loadFixture("return.created").body);
    const r = await provider.requestReturn(ctx, { consignmentId: "1424107" }, "Customer changed their mind");
    expect(sent).toEqual({ consignment_id: 1424107, reason: "Customer changed their mind" });
    expect(r).toEqual({ outcome: "requested", externalId: "1", status: "pending" });
  });

  it("7b. a non-numeric id is sent as given", async () => {
    let sent;
    nock(HOST).post(RETURN, (b) => { sent = b; return true; }).reply(201, loadFixture("return.created").body);
    await provider.requestReturn(ctx, { consignmentId: "CN-9" }, "x");
    expect(sent.consignment_id).toBe("CN-9");
  });

  it("7c. a 422 is refused with Steadfast's sentence, a 400 too", async () => {
    nock(HOST).post(RETURN).reply(422, loadFixture("return.422").body);
    expect(await provider.requestReturn(ctx, { consignmentId: "1424107" }, "x"))
      .toEqual({ outcome: "refused", reason: "A return request is not allowed for a delivered parcel." });
    nock(HOST).post(RETURN).reply(400, { status: 400, message: "Bad request sentence" });
    expect(await provider.requestReturn(ctx, { consignmentId: "1424107" }, "x"))
      .toEqual({ outcome: "refused", reason: "Bad request sentence" });
  });

  it("7d. a timeout, a 5xx and a non-JSON body are unknown", async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    nock(HOST).post(RETURN).delay(500).reply(201, loadFixture("return.created").body);
    expect(await provider.requestReturn(ctx, { consignmentId: "1424107" }, "x")).toEqual({ outcome: "unknown" });
    nock(HOST).post(RETURN).reply(503, { message: "down" });
    expect(await provider.requestReturn(ctx, { consignmentId: "1424107" }, "x")).toEqual({ outcome: "unknown" });
    nock(HOST).post(RETURN).reply(200, "<html>gateway</html>");
    expect(await provider.requestReturn(ctx, { consignmentId: "1424107" }, "x")).toEqual({ outcome: "unknown" });
  });

  it("7e. a 401 throws COURIER_AUTH_FAILED", async () => {
    nock(HOST).post(RETURN).reply(401, { status: 401, message: "Unauthorized" });
    const err = await rejection(provider.requestReturn(ctx, { consignmentId: "1424107" }, "x"));
    expect(err.errorCode || err.code).toBe("COURIER_AUTH_FAILED");
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "auth_failed" });
  });

  it("8. listCancelRequests reads the request and its consignment and sends per_page=100", async () => {
    let query;
    nock(HOST).get(`${P}/parcel_states/return_requests`).query((q) => { query = q; return true; })
      .reply(200, loadFixture("parcel_states.return_requests").body);
    const r = await provider.listCancelRequests(ctx, {});
    expect(query).toEqual(expect.objectContaining({ per_page: "100", page: "1" }));
    expect(r.lastPage).toBe(1);
    expect(r.items).toEqual([{
      externalId: "77", consignmentId: "1424107", reasonId: 3, reason: "Customer refused", note: null,
      requestedAt: new Date("2026-12-21T10:00:00.000Z"),
    }]);
  });

  it("8b. listCancelRequests: a 404 is empty and a 500 is unavailable", async () => {
    nock(HOST).get(`${P}/parcel_states/return_requests`).query(true).reply(404, { status: 404, message: "none" });
    expect(await provider.listCancelRequests(ctx, { page: 2 })).toEqual({ items: [], lastPage: 2 });
    nock(HOST).get(`${P}/parcel_states/return_requests`).query(true).times(3).reply(500, { message: "x" });
    const err = await rejection(provider.listCancelRequests(ctx, {}));
    expect(err.errorCode || err.code).toBe("COURIER_UNAVAILABLE");
  });

  it("9. listPayouts reads payments with Dhaka dates", async () => {
    let query;
    nock(HOST).get(`${P}/payments`).query((q) => { query = q; return true; }).reply(200, loadFixture("payments.list").body);
    const r = await provider.listPayouts(ctx, {});
    expect(query).toEqual({ page: "1", sort: "desc" });
    expect(r.hasMore).toBe(false);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      paymentId: "SFC-88213", amount: 12450, charges: 124, total: 12450, dueBills: 0, paidBills: 3200,
      method: "bKash", statusLabel: "Paid",
    });
    expect(r.items[0].paidAt.toISOString()).toBe("2026-09-19T04:31:07.000Z");
    expect(r.items[0].providerCreatedAt.toISOString()).toBe("2026-09-18T05:04:22.000Z");
    expect(r.items[0].readyAt.toISOString()).toBe("2026-09-18T06:00:00.000Z");
  });

  it("9b. ten payments mean there may be another page, and a 500 is unavailable", async () => {
    const row = loadFixture("payments.list").body.payments[0];
    nock(HOST).get(`${P}/payments`).query(true).reply(200, { status: 1, payments: Array.from({ length: 10 }, (_, i) => ({ ...row, payment_id: `P${i}` })) });
    expect((await provider.listPayouts(ctx, { page: 2 })).hasMore).toBe(true);
    nock(HOST).get(`${P}/payments`).query(true).times(3).reply(500, { message: "x" });
    const err = await rejection(provider.listPayouts(ctx, {}));
    expect(err.errorCode || err.code).toBe("COURIER_UNAVAILABLE");
  });

  it("10. getPayout reads parcels tolerantly and counts dropped rows", async () => {
    nock(HOST).get(`${P}/payments/SFC-88213`).reply(200, loadFixture("payment.detail").body);
    expect(await provider.getPayout(ctx, "SFC-88213")).toEqual({
      paymentId: "SFC-88213",
      parcels: [
        { consignmentId: "1424107", invoice: "SL-1A2B3C4D", codAmount: 1060, charge: 100 },
        { consignmentId: "1424108", invoice: "SL-5E6F7A8B", codAmount: 2400, charge: 130 },
      ],
      dropped: 0,
    });
    nock(HOST).get(`${P}/payments/SFC-1`).reply(200, {
      status: 1,
      data: { consignments: [{ consignment_id: 5, cod_amount: "300" }, { invoice: "SL-9" }, { cod_amount: 1 }, null] },
    });
    expect(await provider.getPayout(ctx, "SFC-1")).toEqual({
      paymentId: "SFC-1",
      parcels: [
        { consignmentId: "5", invoice: null, codAmount: 300, charge: null },
        { consignmentId: null, invoice: "SL-9", codAmount: null, charge: null },
      ],
      dropped: 2,
    });
    nock(HOST).get(`${P}/payments/SFC-2`).reply(200, { status: 200, data: [{ invoice: "SL-3" }] });
    expect((await provider.getPayout(ctx, "SFC-2")).parcels).toHaveLength(1);
    nock(HOST).get(`${P}/payments/SFC-3`).reply(200, { status: 1 });
    expect(await provider.getPayout(ctx, "SFC-3")).toEqual({ paymentId: "SFC-3", parcels: [], dropped: 0 });
  });

  it("10b. getPayout: 404 is null, 500 is unavailable", async () => {
    nock(HOST).get(`${P}/payments/NOPE`).reply(404, { status: 404, message: "none" });
    expect(await provider.getPayout(ctx, "NOPE")).toBeNull();
    nock(HOST).get(`${P}/payments/X`).times(3).reply(500, { message: "x" });
    const err = await rejection(provider.getPayout(ctx, "X"));
    expect(err.errorCode || err.code).toBe("COURIER_UNAVAILABLE");
  });

  it("11. listReturns reads items; a 404 is empty", async () => {
    nock(HOST).get(`${P}/get_return_requests`).query({ page: "1" }).reply(200, loadFixture("return_requests.list").body);
    const r = await provider.listReturns(ctx, {});
    expect(r.hasMore).toBe(false);
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({ externalId: "1", consignmentId: "1424107", invoice: "SL-1A2B3C4D", status: "pending", reason: "Customer changed their mind" });
    expect(r.items[0].updatedAt.toISOString()).toBe("2026-09-21T03:00:00.000Z");
    expect(r.items[1].updatedAt.toISOString()).toBe("2026-09-22T03:00:00.000Z");
    expect(r.items[1].reason).toBeNull();
    nock(HOST).get(`${P}/get_return_requests`).query(true).reply(404, { status: 404, message: "none" });
    expect(await provider.listReturns(ctx, { page: 3 })).toEqual({ items: [], hasMore: false });
  });

  it("11b. a bare array body and ten rows (hasMore)", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, consignment_id: 100 + i, status: "pending" }));
    nock(HOST).get(`${P}/get_return_requests`).query(true).reply(200, rows);
    const r = await provider.listReturns(ctx, {});
    expect(r.items).toHaveLength(10);
    expect(r.hasMore).toBe(true);
    nock(HOST).get(`${P}/get_return_requests`).query(true).times(3).reply(500, { message: "x" });
    const err = await rejection(provider.listReturns(ctx, {}));
    expect(err.errorCode || err.code).toBe("COURIER_UNAVAILABLE");
  });

  it("12. listParcels reads tracking_code by consignment_id", async () => {
    let query;
    nock(HOST).get(`${P}/parcel_states/in_review`).query((q) => { query = q; return true; })
      .reply(200, loadFixture("parcel_states.in_review").body);
    const r = await provider.listParcels(ctx, "in_review", { page: 1 });
    expect(query).toEqual(expect.objectContaining({ per_page: "100", page: "1" }));
    expect(r).toEqual({
      items: [
        { consignmentId: "1424107", invoice: "SL-1A2B3C4D", trackingCode: "15BAEB8A" },
        { consignmentId: "1424108", invoice: "SL-5E6F7A8B", trackingCode: "25CAEB9B" },
      ],
      lastPage: 1,
    });
    nock(HOST).get(`${P}/parcel_states/delivery_processing`).query(true).reply(404, { status: 404, message: "none" });
    expect(await provider.listParcels(ctx, "delivery_processing", { page: 1 })).toEqual({ items: [], lastPage: 1 });
    nock(HOST).get(`${P}/parcel_states/in_review`).query(true).times(3).reply(500, { message: "x" });
    const err = await rejection(provider.listParcels(ctx, "in_review", {}));
    expect(err.errorCode || err.code).toBe("COURIER_UNAVAILABLE");
  });

  it("13. capabilities", () => {
    expect(provider.capabilities()).toMatchObject({ returnRequest: "recall", payouts: true, webhookAuth: "hmac" });
  });

  it("13b. the provider delegates webhook verify and parse", () => {
    const { webhookHeaders } = require("../helpers/webhook");
    const raw = Buffer.from(JSON.stringify({ notification_type: "tracking_update", consignment_id: 4 }));
    expect(provider.verifyWebhook(webhookHeaders(raw), raw, { token: "test-webhook-token" })).toEqual({ ok: true, matched: "current" });
    expect(provider.parseWebhook({}, JSON.parse(raw.toString()))).toMatchObject({ recognised: true, consignmentId: "4" });
  });

  it("14. no provider file requires a model", () => {
    const dir = path.join(__dirname, "../../src/service/couriers/providers");
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const file of walk(dir)) expect(fs.readFileSync(file, "utf8")).not.toMatch(/models\//);
  });
});
