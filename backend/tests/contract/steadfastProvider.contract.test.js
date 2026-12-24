jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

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
