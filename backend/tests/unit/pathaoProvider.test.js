// Pathao provider (backend-design §1.3-§1.4, §4): the glue that implements the CourierProvider
// contract on top of the client, token manager, mapper, status table, webhook helpers and
// locations. Most cases run the real client and token manager against nock with an in-memory
// Redis; a few edge cases inject a stub client factory.
const nock = require("nock");
const { TEST_BASE_URL, TEST_CREDS, TEST_WEBHOOK, loadFixture, webhookFixture } = require("../fixtures/pathao");
const { CourierProvider } = require("../../src/service/couriers/providers/CourierProvider");
const { customError } = require("../../src/lib/CustomError");
const { networkFailure } = require("../../src/service/couriers/providers/pathao/pathaoResponse");
const {
  PathaoProvider,
  pathaoProvider,
} = require("../../src/service/couriers/providers/pathao/pathaoProvider");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { credHash } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

nock.disableNetConnect();

const P = "/aladdin/api/v1";
const ISSUED = "access-token-test-0000";
const SECRETS = [ISSUED, "refresh-token-test-0000", TEST_CREDS.clientSecret, TEST_CREDS.password, TEST_WEBHOOK.secret];
const LOG_LINE = /^\[Courier:pathao\] [a-z_]+ (\d{3}|ERR) \d+ms shipment=[^\s]+( code=[A-Z_]+)?( attempt=\d+)?$/;
const fx = (name) => loadFixture(name);
const STORE_ID = 130820;
const CTX = { tenantId: "tenant-1", environment: "sandbox", credentials: TEST_CREDS, storeId: STORE_ID, shipmentId: "shp-1" };

function fakeRedis() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async set(key, value, ...args) {
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, String(value));
      return "OK";
    },
    async del(key) {
      return store.delete(key) ? 1 : 0;
    },
  };
}

const input = (over = {}) => ({
  invoice: "ORD-TEST-0001",
  recipient: {
    name: "Test Recipient",
    phone: "+8801712345678",
    altPhone: "01812345678",
    email: null,
    address: "House 1, Road 2, Dhanmondi, Dhaka",
  },
  codAmount: 1250,
  note: "Handle with care",
  itemDescription: "1x Test item",
  deliveryType: "home",
  weightKg: 0.5,
  itemType: "parcel",
  deliverySpeed: "normal",
  itemQuantity: 1,
  destination: { cityId: 1, zoneId: 1, areaId: 1 },
  ...over,
});

const created = (cid, invoice) => ({
  message: "Order Created Successfully",
  type: "success",
  code: 200,
  data: { consignment_id: cid, merchant_order_id: invoice, order_status: "Pending", delivery_fee: 80 },
});

let redis;
let logs;
let provider;

function mockToken() {
  return nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(200, fx("token").body);
}

beforeEach(() => {
  process.env.PATHAO_SANDBOX_BASE_URL = TEST_BASE_URL;
  redis = fakeRedis();
  provider = new PathaoProvider({ redis, now: () => Date.now() });
  logs = [];
  for (const m of ["log", "warn", "error", "info"]) {
    jest.spyOn(console, m).mockImplementation((...args) => logs.push(args));
  }
});

afterEach(() => {
  for (const args of logs) {
    for (const a of args) {
      expect(typeof a).toBe("string");
      for (const s of SECRETS) expect(a).not.toContain(s);
    }
    if (String(args[0]).startsWith("[Courier:pathao] ") && !args[0].includes("cache")) expect(args[0]).toMatch(LOG_LINE);
  }
  jest.restoreAllMocks();
  nock.cleanAll();
  delete process.env.PATHAO_SANDBOX_BASE_URL;
});

describe("identity and capabilities", () => {
  it("is a CourierProvider named pathao", () => {
    expect(provider).toBeInstanceOf(CourierProvider);
    expect(provider.name).toBe("pathao");
    expect(pathaoProvider).toBeInstanceOf(PathaoProvider);
  });

  it("capabilities follow backend-design §1.4 and are a fresh copy", () => {
    const caps = provider.capabilities();
    expect(caps).toEqual({
      cancel: false,
      sandbox: true,
      bulk: "queued",
      bulkMax: 500,
      returnRequest: "none",
      chargeQuote: true,
      balance: false,
      payouts: false,
      webhookAuth: "sharedSecret",
      weightUnit: "kg",
      statusSource: "webhook",
      locations: true,
      stores: true,
      invoiceLookup: false,
    });
    caps.cancel = true;
    expect(provider.capabilities().cancel).toBe(false);
  });

  it.each([
    ["findByInvoice", [CTX, "INV-1"]],
    ["getTracking", [CTX, {}]],
    ["requestReturn", [CTX, {}, "why"]],
    ["getBalance", [CTX]],
    ["listPayouts", [CTX, {}]],
  ])("%s stays unsupported", async (method, args) => {
    await expect(provider[method](...args)).rejects.toMatchObject({ code: "ACTION_NOT_SUPPORTED" });
  });

  it("the module singleton is safe to require with no Redis connected", () => {
    jest.isolateModules(() => {
      const mod = require("../../src/service/couriers/providers/pathao/pathaoProvider");
      expect(mod.pathaoProvider.name).toBe("pathao");
      expect(mod.pathaoProvider.capabilities().stores).toBe(true);
      expect(mod.pathaoProvider.mapStatus("Pending").status).toBe("booked");
    });
  });
});

describe("validate", () => {
  it("merges ctx.storeId and passes a good input", () => {
    expect(provider.validate(input(), CTX)).toMatchObject({ ok: true, fields: {} });
  });

  it("an input storeId overrides ctx; no store anywhere is a field error", () => {
    expect(provider.validate(input({ storeId: 7 }), {}).ok).toBe(true);
    expect(provider.validate(input()).fields).toHaveProperty("storeId");
  });

  it("reports the mapper's field errors", () => {
    const r = provider.validate(input({ weightKg: 10.01, recipient: { ...input().recipient, phone: "123" } }), CTX);
    expect(r.ok).toBe(false);
    expect(Object.keys(r.fields)).toEqual(expect.arrayContaining(["weightKg", "recipient.phone"]));
  });

  it("a prepaid order passes even with a COD amount Pathao would refuse", () => {
    expect(provider.validate(input({ prepaid: true, codAmount: 999999 }), CTX).ok).toBe(true);
  });
});

describe("book", () => {
  it("booked: sends the create-order payload and returns the consignment", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL)
      .post(`${P}/orders`, (body) => {
        sent = body;
        return true;
      })
      .matchHeader("authorization", `Bearer ${ISSUED}`)
      .reply(200, fx("create-order").body);

    const r = await provider.book(CTX, input());
    expect(sent).toEqual(fx("create-order").request);
    expect(r).toEqual({
      outcome: "booked",
      consignmentId: "DL0000000001",
      trackingCode: "DL0000000001",
      providerStatus: "Pending",
      deliveryFee: 80,
      warnings: [],
    });
  });

  it("rounds COD (codOverride) and raises a light parcel to 0.5 kg (warning)", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/orders`, (b) => { sent = b; return true; }).reply(200, fx("create-order").body);
    const r = await provider.book(CTX, input({ codAmount: 1249.5, weightKg: 0.3 }));
    expect(sent.amount_to_collect).toBe(1250);
    expect(sent.item_weight).toBe(0.5);
    expect(r.codOverride).toEqual({ original: 1249.5, reason: "rounded to integer" });
    expect(r.warnings).toEqual(["weight raised to Pathao's 0.5 kg minimum"]);
  });

  it("a prepaid order is sent with COD 0 and records the override", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/orders`, (b) => { sent = b; return true; }).reply(200, fx("create-order").body);
    const r = await provider.book(CTX, input({ prepaid: true, codAmount: 1250 }));
    expect(sent.amount_to_collect).toBe(0);
    expect(r.codOverride).toEqual({ original: 1250, reason: "prepaid" });
  });

  it("a prepaid order whose COD is already 0 records no override", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(200, fx("create-order").body);
    const r = await provider.book(CTX, input({ prepaid: true, codAmount: 0 }));
    expect(r.codOverride).toBeUndefined();
  });

  it("a digit-string ctx.storeId (as settings store it) is sent as an integer", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/orders`, (b) => { sent = b; return true; }).reply(200, fx("create-order").body);
    const r = await provider.book({ ...CTX, storeId: String(STORE_ID) }, input());
    expect(r.outcome).toBe("booked");
    expect(sent.store_id).toBe(STORE_ID);
    expect(provider.validate(input(), { storeId: "130820" }).ok).toBe(true);
  });

  it("a non-numeric ctx.storeId is still refused locally", async () => {
    const r = await provider.book({ ...CTX, storeId: "abc" }, input());
    expect(r).toMatchObject({ outcome: "rejected", error: { fieldSource: "local", fields: { storeId: expect.any(String) } } });
  });

  it("input.storeId overrides ctx.storeId", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/orders`, (b) => { sent = b; return true; }).reply(200, fx("create-order").body);
    await provider.book(CTX, input({ storeId: 555 }));
    expect(sent.store_id).toBe(555);
  });

  it("rejected locally: no HTTP call, local field errors", async () => {
    const r = await provider.book(CTX, input({ recipient: { ...input().recipient, name: "AB" } }));
    expect(r).toEqual({
      outcome: "rejected",
      error: {
        code: "COURIER_VALIDATION_FAILED",
        message: "Booking details break Pathao's limits",
        fields: { "recipient.name": "Recipient name must be 3 to 100 characters" },
        fieldSource: "local",
        httpStatus: null,
        retryable: false,
      },
    });
    expect(nock.pendingMocks()).toEqual([]);
  });

  it("rejected by Pathao: a 422 with field errors", async () => {
    mockToken();
    nock(TEST_BASE_URL)
      .post(`${P}/orders`)
      .reply(422, { message: "The given data was invalid.", type: "error", code: 422, errors: { recipient_phone: ["Invalid phone"] } });
    const r = await provider.book(CTX, input());
    expect(r).toEqual({
      outcome: "rejected",
      error: {
        code: "COURIER_VALIDATION_FAILED",
        message: "The given data was invalid.",
        fields: { recipient_phone: ["Invalid phone"] },
        fieldSource: "provider",
        httpStatus: 422,
        retryable: false,
      },
    });
  });

  it("rejected by Pathao without field errors (403)", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(403, { message: "Forbidden" });
    const r = await provider.book(CTX, input());
    expect(r.outcome).toBe("rejected");
    expect(r.error).toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED", httpStatus: 403, retryable: false, fields: null });
    expect(r.error).not.toHaveProperty("fieldSource");
  });

  it("unknown: a 5xx on create may have created the order", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(502, "<html>Bad gateway</html>");
    const r = await provider.book(CTX, input());
    expect(r).toEqual({
      outcome: "unknown",
      error: { code: "COURIER_UNAVAILABLE", message: "Pathao had a server error", fields: null, httpStatus: 502, retryable: false },
    });
  });

  it("unknown: a network error on create", async () => {
    // nock's replyWithError hangs jest on this Node version; the client's envelope is used instead.
    const createOrder = async () => networkFailure("ECONNRESET", "create_order");
    const r = await new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) }).book(CTX, input());
    expect(r.outcome).toBe("unknown");
    expect(r.error).toMatchObject({ code: "COURIER_UNAVAILABLE", httpStatus: null });
  });

  it("a 401 refreshes the token and repeats once", async () => {
    mockToken();
    nock(TEST_BASE_URL)
      .post(`${P}/orders`)
      .reply(401, { message: "Unauthenticated" })
      .post(`${P}/issue-token`)
      .reply(200, { ...fx("token").body, access_token: "access-token-test-0001" })
      .post(`${P}/orders`)
      .matchHeader("authorization", "Bearer access-token-test-0001")
      .reply(200, fx("create-order").body);
    const r = await provider.book(CTX, input());
    expect(r.outcome).toBe("booked");
    expect(nock.isDone()).toBe(true);
  });

  it("account-level errors propagate: a 429 pauses the credential", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(429, { message: "Too many" }, { "Retry-After": "30" });
    await expect(provider.book(CTX, input())).rejects.toMatchObject({ code: "COURIER_RATE_LIMITED" });
    // the next call is refused before any HTTP
    await expect(provider.book(CTX, input())).rejects.toMatchObject({ code: "COURIER_RATE_LIMITED" });
  });

  it("missing credentials propagate COURIER_NOT_CONFIGURED", async () => {
    await expect(provider.book({ ...CTX, credentials: { clientId: "x" } }, input())).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED" });
  });

  it("a booked answer without order_status defaults to Pending", async () => {
    const createOrder = jest.fn(async () => ({ ok: true, httpStatus: 200, data: { consignment_id: 42 }, error: null }));
    const p = new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) });
    const r = await p.book(CTX, input());
    expect(r).toMatchObject({ outcome: "booked", consignmentId: "42", trackingCode: "42", providerStatus: "Pending", deliveryFee: null });
  });
});

describe("bookMany", () => {
  function stubFactory(byInvoice) {
    const calls = [];
    let active = 0;
    let peak = 0;
    const createOrder = jest.fn(async (payload) => {
      calls.push(payload.merchant_order_id);
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setImmediate(r));
      active -= 1;
      const v = byInvoice[payload.merchant_order_id];
      if (v instanceof Error) throw v;
      return v;
    });
    return { factory: () => ({ createOrder }), calls, peak: () => peak, createOrder };
  }
  const okEnv = (cid) => ({ ok: true, httpStatus: 200, data: { consignment_id: cid, order_status: "Pending" }, error: null, uncertain: false });
  const rejectEnv = { ok: false, httpStatus: 422, data: null, error: { code: "COURIER_VALIDATION_FAILED", message: "bad", fields: null, retryable: false }, uncertain: false };
  const uncertainEnv = { ok: false, httpStatus: null, data: null, error: { code: "COURIER_UNAVAILABLE", message: "timeout", fields: null, retryable: false }, uncertain: true };

  it("mixed: booked, rejected by Pathao, uncertain, rejected locally, duplicate — keyed by invoice, concurrency 2", async () => {
    const s = stubFactory({ "INV-1": okEnv("C1"), "INV-2": rejectEnv, "INV-3": uncertainEnv, "INV-5": okEnv("C5") });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, [
      input({ invoice: "INV-1" }),
      input({ invoice: "INV-2" }),
      input({ invoice: "INV-3" }),
      input({ invoice: "INV-4", weightKg: 20 }),
      input({ invoice: "INV-1" }),
      input({ invoice: "INV-5" }),
      null,
    ]);
    expect(Object.keys(res)).toEqual(["INV-1", "INV-2", "INV-3", "INV-4", "#4", "INV-5", "#6"]);
    expect(res["INV-1"]).toMatchObject({ outcome: "booked", consignmentId: "C1" });
    expect(res["INV-2"]).toMatchObject({ outcome: "rejected", error: { code: "COURIER_VALIDATION_FAILED", httpStatus: 422 } });
    expect(res["INV-3"]).toMatchObject({ outcome: "unknown", error: { code: "COURIER_UNAVAILABLE" } });
    expect(res["INV-4"]).toMatchObject({ outcome: "rejected", error: { fieldSource: "local" } });
    expect(res["#4"]).toMatchObject({ outcome: "rejected", error: { fields: { invoice: "Duplicate invoice in batch" } } });
    expect(res["INV-5"]).toMatchObject({ outcome: "booked", consignmentId: "C5" });
    expect(res["#6"]).toMatchObject({ outcome: "rejected", error: { fieldSource: "local" } });
    expect(s.calls.sort()).toEqual(["INV-1", "INV-2", "INV-3", "INV-5"]);
    expect(s.peak()).toBe(2);
  });

  it("through the real client: one booked and one uncertain", async () => {
    mockToken();
    nock(TEST_BASE_URL)
      .post(`${P}/orders`, (b) => b.merchant_order_id === "INV-A")
      .reply(200, created("CA", "INV-A"))
      .post(`${P}/orders`, (b) => b.merchant_order_id === "INV-B")
      .reply(504, "gateway timeout");
    const res = await provider.bookMany(CTX, [input({ invoice: "INV-A" }), input({ invoice: "INV-B" })]);
    expect(res["INV-A"]).toMatchObject({ outcome: "booked", consignmentId: "CA" });
    expect(res["INV-B"]).toMatchObject({ outcome: "unknown" });
  });

  it("an account-level error stops the batch: the rest are rejected without being sent", async () => {
    const auth = new customError("Pathao refused the login.", 502, "COURIER_AUTH_FAILED");
    const s = stubFactory({ "INV-1": auth, "INV-2": okEnv("C2"), "INV-3": okEnv("C3"), "INV-4": okEnv("C4") });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, ["INV-1", "INV-2", "INV-3", "INV-4"].map((invoice) => input({ invoice })));
    expect(res["INV-1"]).toEqual({
      outcome: "rejected",
      error: { code: "COURIER_AUTH_FAILED", message: "Pathao refused the login.", fields: null, httpStatus: 502, retryable: false },
    });
    // INV-2 was already in flight next to INV-1; INV-3 and INV-4 were never sent.
    expect(res["INV-2"]).toMatchObject({ outcome: "booked" });
    expect(res["INV-3"]).toEqual(res["INV-1"]);
    expect(res["INV-4"]).toEqual(res["INV-1"]);
    expect(s.calls.sort()).toEqual(["INV-1", "INV-2"]);
  });

  it("a digit-string ctx.storeId books every item with the integer store id", async () => {
    const s = stubFactory({ "INV-1": okEnv("C1"), "INV-2": okEnv("C2") });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany({ ...CTX, storeId: "130820" }, [input({ invoice: "INV-1" }), input({ invoice: "INV-2" })]);
    expect(res["INV-1"]).toMatchObject({ outcome: "booked" });
    expect(res["INV-2"]).toMatchObject({ outcome: "booked" });
    expect(s.createOrder.mock.calls.map(([payload]) => payload.store_id)).toEqual([STORE_ID, STORE_ID]);
  });

  it("a restricted account (403 envelope) stops the rest of the batch", async () => {
    const restricted = { ok: false, httpStatus: 403, data: null, error: { code: "COURIER_ACCOUNT_RESTRICTED", message: "Pathao refused this account", fields: null, retryable: false }, uncertain: false };
    const s = stubFactory({ "INV-1": restricted, "INV-2": okEnv("C2"), "INV-3": okEnv("C3"), "INV-4": okEnv("C4") });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, ["INV-1", "INV-2", "INV-3", "INV-4"].map((invoice) => input({ invoice })));
    expect(res["INV-1"]).toMatchObject({ outcome: "rejected", error: { code: "COURIER_ACCOUNT_RESTRICTED", httpStatus: 403, retryable: false } });
    expect(res["INV-2"]).toMatchObject({ outcome: "booked" }); // already in flight
    expect(res["INV-3"]).toEqual(res["INV-1"]);
    expect(res["INV-4"]).toEqual(res["INV-1"]);
    expect(s.calls.sort()).toEqual(["INV-1", "INV-2"]);
  });

  it("an ordinary Pathao rejection does not stop the batch", async () => {
    const s = stubFactory({ "INV-1": rejectEnv, "INV-2": okEnv("C2"), "INV-3": okEnv("C3") });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, ["INV-1", "INV-2", "INV-3"].map((invoice) => input({ invoice })));
    expect(res["INV-3"]).toMatchObject({ outcome: "booked" });
    expect(s.calls).toHaveLength(3);
  });

  it("a rate limit carries retryAt and is retryable", async () => {
    const limited = new customError("Pathao is limiting requests", 503, "COURIER_RATE_LIMITED");
    limited.data = { retryAt: "2026-12-26T10:00:00.000Z" };
    const s = stubFactory({ "INV-1": limited });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, [input({ invoice: "INV-1" })]);
    expect(res["INV-1"]).toEqual({
      outcome: "rejected",
      error: { code: "COURIER_RATE_LIMITED", message: "Pathao is limiting requests", fields: null, httpStatus: 503, retryable: true, retryAt: "2026-12-26T10:00:00.000Z" },
    });
  });

  it("a coded non-account error rejects one item and the batch goes on", async () => {
    const tokenDown = new customError("Pathao could not issue a login token.", 502, "COURIER_UNAVAILABLE");
    const s = stubFactory({ "INV-1": tokenDown, "INV-2": okEnv("C2"), "INV-3": okEnv("C3") });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, ["INV-1", "INV-2", "INV-3"].map((invoice) => input({ invoice })));
    expect(res["INV-1"]).toMatchObject({ outcome: "rejected", error: { code: "COURIER_UNAVAILABLE", retryable: true } });
    expect(res["INV-3"]).toMatchObject({ outcome: "booked" });
  });

  it("an unexpected throw is uncertain, never failed", async () => {
    const s = stubFactory({ "INV-1": new TypeError("boom secret=" + TEST_CREDS.password) });
    const p = new PathaoProvider({ redis, clientFactory: s.factory });
    const res = await p.bookMany(CTX, [input({ invoice: "INV-1" })]);
    expect(res["INV-1"]).toEqual({
      outcome: "unknown",
      error: { code: "COURIER_UNAVAILABLE", message: "Pathao booking ended unexpectedly", fields: null, httpStatus: null, retryable: false },
    });
  });

  it("missing credentials: every item rejected with COURIER_NOT_CONFIGURED", async () => {
    const res = await provider.bookMany({ ...CTX, credentials: {} }, [input({ invoice: "A1" }), input({ invoice: "A2" })]);
    expect(res.A1).toMatchObject({ outcome: "rejected", error: { code: "COURIER_NOT_CONFIGURED", retryable: false } });
    expect(res.A2).toEqual(res.A1);
  });

  it("an empty or missing list is an empty map", async () => {
    expect(await provider.bookMany(CTX, [])).toEqual({});
    expect(await provider.bookMany(CTX)).toEqual({});
  });

  it("more than 500 items is refused before any call", async () => {
    const many = Array.from({ length: 501 }, (_, i) => input({ invoice: `I${i}` }));
    await expect(provider.bookMany(CTX, many)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
  });
});

describe("getStatus", () => {
  it("reads order info and maps the slug", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/orders/DL0000000001/info`).reply(200, fx("order-info").body);
    const r = await provider.getStatus(CTX, { consignmentId: "DL0000000001" });
    expect(r).toMatchObject({
      providerStatus: "Pending",
      statusText: "Pending",
      status: "booked",
      bucket: "booked",
      recognised: true,
      updatedAt: "2026-01-01 12:00:00",
      invoiceId: null,
    });
  });

  it("an unknown slug changes nothing and is not recognised", async () => {
    mockToken();
    const body = fx("order-info").body;
    body.data.order_status_slug = "Mystery";
    body.data.invoice_id = 77;
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).reply(200, body);
    const r = await provider.getStatus(CTX, { consignmentId: "DL1" });
    expect(r).toMatchObject({ providerStatus: "Mystery", status: null, recognised: false, invoiceId: "77" });
  });

  it("a 404 means Pathao does not know the consignment", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/orders/DL404/info`).reply(404, { message: "Not found" });
    await expect(provider.getStatus(CTX, { consignmentId: "DL404" })).rejects.toMatchObject({ code: "COURIER_NOT_FOUND", statusCode: 404 });
  });

  it("other failures are unavailable", async () => {
    const orderInfo = async () => ({ ok: false, httpStatus: 500, error: { code: "COURIER_UNAVAILABLE" } });
    const p = new PathaoProvider({ redis, clientFactory: () => ({ orderInfo }) });
    await expect(p.getStatus(CTX, { consignmentId: "DL1" })).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE", statusCode: 502 });
  });

  it("there is no lookup by invoice: a consignment id is required", async () => {
    await expect(provider.getStatus(CTX, { invoice: "INV-1" })).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    await expect(provider.getStatus(CTX)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
  });

  it("missing optional fields come back as null", async () => {
    const orderInfo = async () => ({ ok: true, httpStatus: 200, data: {} });
    const p = new PathaoProvider({ redis, clientFactory: () => ({ orderInfo }) });
    expect(await p.getStatus(CTX, { consignmentId: 5 })).toMatchObject({ providerStatus: null, statusText: null, updatedAt: null, invoiceId: null, recognised: false });
  });
});

describe("listStores", () => {
  it("normalises every store", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/stores`).query({ page: 1 }).reply(200, fx("stores").body);
    expect(await provider.listStores(CTX)).toEqual([
      {
        storeId: 130820,
        name: "Test Store",
        address: "House 1, Road 1, Test Area, Dhaka",
        active: true,
        cityId: 1,
        zoneId: 298,
        isDefault: true,
        isDefaultReturn: false,
      },
    ]);
  });

  it("reads every page until current_page reaches last_page", async () => {
    mockToken();
    const page = (n, rows) => ({ type: "success", data: { data: rows, current_page: n, last_page: 2 } });
    nock(TEST_BASE_URL)
      .get(`${P}/stores`).query({ page: 1 }).reply(200, page(1, [{ store_id: "11", store_name: " A ", is_active: 1, city_id: "1", zone_id: "2" }]))
      .get(`${P}/stores`).query({ page: 2 }).reply(200, page(2, [{ store_id: 12, store_name: "B", is_active: 0 }, { store_id: "bad" }, null]));
    const stores = await provider.listStores(CTX);
    expect(stores).toEqual([
      { storeId: 11, name: "A", address: null, active: true, cityId: 1, zoneId: 2, isDefault: false, isDefaultReturn: false },
      { storeId: 12, name: "B", address: null, active: false, cityId: null, zoneId: null, isDefault: false, isDefaultReturn: false },
    ]);
  });

  it("stops after a safety cap of pages even if Pathao never says it is the last", async () => {
    const listStores = jest.fn(async ({ page }) => ({ ok: true, httpStatus: 200, data: { data: [{ store_id: page, store_name: "S" }], current_page: page, last_page: 9999 } }));
    const p = new PathaoProvider({ redis, clientFactory: () => ({ listStores }) });
    const stores = await p.listStores(CTX);
    expect(listStores).toHaveBeenCalledTimes(20);
    expect(stores).toHaveLength(20);
  });

  it("a body without pagination is one page", async () => {
    const listStores = jest.fn(async () => ({ ok: true, httpStatus: 200, data: { data: [] } }));
    const p = new PathaoProvider({ redis, clientFactory: () => ({ listStores }) });
    expect(await p.listStores(CTX)).toEqual([]);
    expect(listStores).toHaveBeenCalledTimes(1);
  });

  it("a failed read throws: restricted account, or unavailable", async () => {
    const restricted = async () => ({ ok: false, httpStatus: 403, error: { code: "COURIER_ACCOUNT_RESTRICTED" } });
    const down = async () => ({ ok: false, httpStatus: 500, error: { code: "COURIER_UNAVAILABLE" } });
    await expect(new PathaoProvider({ redis, clientFactory: () => ({ listStores: restricted }) }).listStores(CTX)).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED", statusCode: 403 });
    await expect(new PathaoProvider({ redis, clientFactory: () => ({ listStores: down }) }).listStores(CTX)).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE", statusCode: 502 });
  });
});

describe("testConnection", () => {
  const storesBody = (rows) => ({ type: "success", data: { data: rows, current_page: 1, last_page: 1 } });

  it("store found: token issued through the token manager, then GET /stores", async () => {
    const tokenScope = mockToken();
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).reply(200, fx("stores").body);
    const r = await provider.testConnection(CTX);
    expect(tokenScope.isDone()).toBe(true);
    expect(r).toMatchObject({
      ok: true,
      status: "store_found",
      detail: { tokenIssued: true, storeFound: true, storeActive: true },
    });
    expect(r.detail.stores).toHaveLength(1);
    // the token is cached by the token manager for the next call
    expect([...redis.store.keys()].some((k) => k.startsWith("t:tenant-1:courier:pathao:token:"))).toBe(true);
  });

  it("store inactive", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).reply(200, storesBody([{ store_id: STORE_ID, store_name: "S", is_active: 0 }]));
    const r = await provider.testConnection(CTX);
    expect(r).toMatchObject({
      ok: false,
      status: "store_inactive",
      message: `Connected, but store ${STORE_ID} is not active on this Pathao account`,
      detail: { tokenIssued: true, storeFound: true, storeActive: false },
    });
  });

  it("store missing", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).reply(200, storesBody([{ store_id: 1, store_name: "Other", is_active: 1 }]));
    const r = await provider.testConnection(CTX);
    expect(r).toMatchObject({
      ok: false,
      status: "store_missing",
      message: `Connected, but store ${STORE_ID} is not on this Pathao account`,
      detail: { tokenIssued: true, storeFound: false, storeActive: false },
    });
  });

  it("no store selected yet counts as missing", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).reply(200, fx("stores").body);
    const r = await provider.testConnection({ ...CTX, storeId: undefined });
    expect(r).toMatchObject({ ok: false, status: "store_missing", message: "Connected. Choose a pickup store." });
  });

  it("refused login: no token, never throws", async () => {
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(401, { message: "Invalid credentials" });
    const r = await provider.testConnection(CTX);
    expect(r).toMatchObject({
      ok: false,
      status: "auth_failed",
      error: { code: "COURIER_AUTH_FAILED" },
      detail: { tokenIssued: false, storeFound: false, storeActive: false, stores: [] },
    });
  });

  it("stores unavailable after the token", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).times(3).reply(500, { message: "down" });
    const p = new PathaoProvider({ redis, sleep: async () => {} });
    const r = await p.testConnection(CTX);
    expect(r).toMatchObject({ ok: false, status: "unavailable", error: { code: "COURIER_UNAVAILABLE" }, detail: { tokenIssued: true } });
  });

  it("uses the injected token manager; issueToken is never called directly", async () => {
    const tokenManager = { getAccessToken: jest.fn(async () => "TM-TOKEN-1"), invalidate: jest.fn(), forget: jest.fn() };
    const issue = jest.fn();
    const p = new PathaoProvider({ redis, tokenManager, issue });
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).matchHeader("authorization", "Bearer TM-TOKEN-1").reply(200, fx("stores").body);
    const r = await p.testConnection(CTX);
    expect(r.status).toBe("store_found");
    expect(issue).not.toHaveBeenCalled();
    expect(tokenManager.getAccessToken).toHaveBeenCalled();
  });

  it("an uncoded error is rethrown", async () => {
    const tokenManager = { getAccessToken: jest.fn(async () => { throw new TypeError("bug"); }), invalidate: jest.fn(), forget: jest.fn() };
    await expect(new PathaoProvider({ redis, tokenManager }).testConnection(CTX)).rejects.toThrow(TypeError);
  });
});

describe("lookupLocations", () => {
  it("lists cities, zones and areas through the cache", async () => {
    mockToken();
    nock(TEST_BASE_URL)
      .get(`${P}/city-list`).reply(200, fx("cities").body)
      .get(`${P}/cities/1/zone-list`).reply(200, fx("zones").body)
      .get(`${P}/zones/298/area-list`).reply(200, fx("areas").body);
    expect(await provider.lookupLocations(CTX, "city")).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(await provider.lookupLocations(CTX, "zone", 1)).toEqual([{ id: 298, name: "60 feet" }]);
    expect(await provider.lookupLocations(CTX, "area", 298)).toEqual([{ id: 37, name: "Bonolota", homeDelivery: true, pickup: true }]);
    // second read is served from the platform cache: no HTTP mock left, none needed
    expect(await provider.lookupLocations(CTX, "city")).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(redis.store.has("p:courier:pathao:loc:sandbox:cities")).toBe(true);
  });

  it("refuses an unknown level", async () => {
    await expect(provider.lookupLocations(CTX, "district")).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
  });

  it("refuses an unconfigured environment", async () => {
    await expect(provider.lookupLocations({ ...CTX, environment: undefined }, "city")).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED" });
  });
});

describe("quoteCharge", () => {
  const q = (over = {}) => ({ itemType: "parcel", deliverySpeed: "normal", weightKg: 1, destination: { cityId: 1, zoneId: 298 }, ...over });

  it("sends the six price-plan inputs and maps the answer", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/merchant/price-plan`, (b) => { sent = b; return true; }).reply(200, fx("price-plan").body);
    const r = await provider.quoteCharge(CTX, q());
    expect(sent).toEqual({ store_id: STORE_ID, item_type: 2, delivery_type: 48, item_weight: 1, recipient_city: 1, recipient_zone: 298 });
    expect(r).toEqual({
      finalPrice: 80,
      price: 80,
      discount: 0,
      promoDiscount: 0,
      additionalCharge: 0,
      codPercentage: 0.01,
      codEnabled: true,
      planId: 69,
    });
  });

  it("defaults item type, speed and weight; raises a light parcel to 0.5 kg; storeId override", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/merchant/price-plan`, (b) => { sent = b; return true; }).reply(200, { type: "success", data: { cod_enabled: 0 } });
    const r = await provider.quoteCharge(CTX, { storeId: 9, itemType: "document", deliverySpeed: "on_demand", weightKg: 0.2, destination: { cityId: 1, zoneId: 2 } });
    expect(sent).toEqual({ store_id: 9, item_type: 1, delivery_type: 12, item_weight: 0.5, recipient_city: 1, recipient_zone: 2 });
    expect(r).toMatchObject({ finalPrice: null, codEnabled: false, planId: null });
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/merchant/price-plan`, (b) => { sent = b; return true; }).reply(200, fx("price-plan").body);
    await new PathaoProvider({ redis: fakeRedis() }).quoteCharge(CTX, { destination: { cityId: 1, zoneId: 2 } });
    expect(sent).toMatchObject({ item_type: 2, delivery_type: 48, item_weight: 0.5 });
  });

  it("refuses missing city/zone/store and bad values with field errors", async () => {
    let err;
    try {
      await provider.quoteCharge({ ...CTX, storeId: null }, { weightKg: 11, itemType: "box", deliverySpeed: "fast", destination: { cityId: 1 } });
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
    expect(Object.keys(err.data.fields).sort()).toEqual(["deliverySpeed", "destination.zoneId", "itemType", "storeId", "weightKg"]);
    await expect(provider.quoteCharge(CTX, { weightKg: "x", destination: {} })).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    await expect(provider.quoteCharge(CTX)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
  });

  it("a failed quote is unavailable", async () => {
    const pricePlan = async () => ({ ok: false, httpStatus: 500, error: { code: "COURIER_UNAVAILABLE" } });
    const p = new PathaoProvider({ redis, clientFactory: () => ({ pricePlan }) });
    await expect(p.quoteCharge(CTX, q())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE", statusCode: 502 });
  });
});

describe("final review: token 429/403, 403 envelopes, digit-string input.storeId", () => {
  it("a 500-item bookMany with issue-token 429 makes one issue call, not 500", async () => {
    let issues = 0;
    nock(TEST_BASE_URL)
      .post(`${P}/issue-token`)
      .times(500)
      .reply(() => {
        issues += 1;
        return [429, { message: "Too Many Attempts." }, { "Retry-After": "90" }];
      });
    const orders = nock(TEST_BASE_URL).post(`${P}/orders`).times(500).reply(200, created("C", "X"));
    const list = Array.from({ length: 500 }, (_, i) => input({ invoice: `INV-${i}` }));
    const res = await provider.bookMany(CTX, list);
    expect(issues).toBe(1);
    expect(orders.isDone()).toBe(false);
    const values = Object.values(res);
    expect(values).toHaveLength(500);
    for (const r of values) expect(r).toMatchObject({ outcome: "rejected", error: { code: "COURIER_RATE_LIMITED", retryable: true } });
  });

  it("issue-token 403 stops the batch as COURIER_ACCOUNT_RESTRICTED after one issue call", async () => {
    let issues = 0;
    nock(TEST_BASE_URL)
      .post(`${P}/issue-token`)
      .times(50)
      .reply(() => {
        issues += 1;
        return [403, { message: "Forbidden" }];
      });
    const list = Array.from({ length: 50 }, (_, i) => input({ invoice: `INV-${i}` }));
    const res = await provider.bookMany(CTX, list);
    expect(issues).toBe(1);
    for (const r of Object.values(res)) {
      expect(r).toMatchObject({ outcome: "rejected", error: { code: "COURIER_ACCOUNT_RESTRICTED", httpStatus: 403, retryable: false } });
    }
  });

  it("a thrown COURIER_ACCOUNT_RESTRICTED stops the batch through the account stop set", async () => {
    const restricted = new customError("Pathao refused this account", 403, "COURIER_ACCOUNT_RESTRICTED");
    const calls = [];
    const createOrder = jest.fn(async (payload) => {
      calls.push(payload.merchant_order_id);
      await new Promise((r) => setImmediate(r));
      if (payload.merchant_order_id === "INV-1") throw restricted;
      return { ok: true, httpStatus: 200, data: { consignment_id: "C", order_status: "Pending" }, error: null, uncertain: false };
    });
    const p = new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) });
    const res = await p.bookMany(CTX, ["INV-1", "INV-2", "INV-3", "INV-4"].map((invoice) => input({ invoice })));
    expect(res["INV-3"]).toEqual(res["INV-1"]);
    expect(res["INV-4"]).toEqual(res["INV-1"]);
    expect(calls.sort()).toEqual(["INV-1", "INV-2"]);
  });

  it("getStatus maps a 403 envelope to COURIER_ACCOUNT_RESTRICTED", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/orders/DL403/info`).reply(403, { message: "Forbidden" });
    await expect(provider.getStatus(CTX, { consignmentId: "DL403" })).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED", statusCode: 403 });
  });

  it("quoteCharge maps a 403 envelope to COURIER_ACCOUNT_RESTRICTED", async () => {
    const pricePlan = async () => ({ ok: false, httpStatus: 403, error: { code: "COURIER_ACCOUNT_RESTRICTED" } });
    const p = new PathaoProvider({ redis, clientFactory: () => ({ pricePlan }) });
    const q = { destination: { cityId: 1, zoneId: 2 } };
    await expect(p.quoteCharge(CTX, q)).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED", statusCode: 403 });
  });

  it("book: a digit-string input.storeId is used (as an integer), not replaced by ctx.storeId", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/orders`, (b) => { sent = b; return true; }).reply(200, fx("create-order").body);
    await provider.book(CTX, input({ storeId: "555" }));
    expect(sent.store_id).toBe(555);
    expect(provider.validate(input({ storeId: "555" }), {}).ok).toBe(true);
  });

  it("book: a non-numeric input.storeId is refused locally, never replaced by ctx.storeId", async () => {
    const r = await provider.book(CTX, input({ storeId: "abc" }));
    expect(r).toMatchObject({ outcome: "rejected", error: { fieldSource: "local", fields: { storeId: expect.any(String) } } });
  });

  it("quoteCharge: a digit-string input.storeId is used; a non-numeric one is refused", async () => {
    mockToken();
    let sent;
    nock(TEST_BASE_URL).post(`${P}/merchant/price-plan`, (b) => { sent = b; return true; }).reply(200, fx("price-plan").body);
    await provider.quoteCharge(CTX, { storeId: "777", destination: { cityId: 1, zoneId: 2 } });
    expect(sent.store_id).toBe(777);
    const err = await provider.quoteCharge(CTX, { storeId: "abc", destination: { cityId: 1, zoneId: 2 } }).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    expect(err.data.fields).toHaveProperty("storeId");
  });
});

describe("webhooks, status and polling", () => {
  it("verifyWebhook checks the shared secret, including the previous one within its window", () => {
    const now = new Date("2026-12-26T00:00:00Z").getTime();
    const p = new PathaoProvider({ redis, now: () => now });
    const h = (v) => ({ "x-pathao-signature": v });
    expect(p.verifyWebhook(h(TEST_WEBHOOK.secret), Buffer.from("{}"), { secret: TEST_WEBHOOK.secret })).toBe(true);
    expect(p.verifyWebhook(h("wrong"), Buffer.from("{}"), { secret: TEST_WEBHOOK.secret })).toBe(false);
    expect(p.verifyWebhook({}, Buffer.from("{}"), { secret: TEST_WEBHOOK.secret })).toBe(false);
    const prev = { secret: "new-secret", previousSecret: "old-secret", previousUntil: new Date(now + 1000) };
    expect(p.verifyWebhook(h("old-secret"), "", prev)).toBe(true);
    expect(p.verifyWebhook(h("old-secret"), "", { ...prev, previousUntil: new Date(now - 1) })).toBe(false);
    expect(p.verifyWebhook(h("x"), "")).toBe(false);
  });

  it("parseWebhook parses the body and adds the dedupe key", () => {
    const body = webhookFixture("order.delivered").body;
    const r = provider.parseWebhook({}, body);
    expect(r).toMatchObject({ type: "order", event: "order.delivered" });
    expect(r.dedupeKey).toMatch(/^[0-9a-f]{64}$/);
    expect(provider.parseWebhook({}, null)).toMatchObject({ type: "unrecognised" });
  });

  it("webhookResponseHeaders carries the integration secret", () => {
    expect(provider.webhookResponseHeaders({ integration: TEST_WEBHOOK.integration })).toEqual({
      "X-Pathao-Merchant-Webhook-Integration-Secret": TEST_WEBHOOK.integration,
    });
    expect(provider.webhookResponseHeaders()).toEqual({});
  });

  it("mapStatus maps order-info slugs", () => {
    expect(provider.mapStatus("pending")).toMatchObject({ status: "booked", recognised: true });
    expect(provider.mapStatus("whatever")).toMatchObject({ status: null, recognised: false });
  });

  describe("nextPollDelay", () => {
    const H = 3600000;
    const now = Date.parse("2026-12-26T12:00:00Z");
    const p = () => new PathaoProvider({ redis, now: () => now });
    afterEach(() => {
      delete process.env.PATHAO_POLL_STALE_HOURS;
    });

    it("a recent webhook: poll once it turns stale (12 h)", () => {
      expect(p().nextPollDelay({ sync: { lastWebhookAt: new Date(now - 2 * H) } }, {})).toBe(10 * H);
    });

    it("stale: every 6 h", () => {
      expect(p().nextPollDelay({ sync: { lastWebhookAt: new Date(now - 13 * H).toISOString() } }, {})).toBe(6 * H);
    });

    it("no webhook yet: counts from createdAt", () => {
      expect(p().nextPollDelay({ createdAt: new Date(now - 1 * H) }, null)).toBe(11 * H);
    });

    it("red webhook health: every 2 h once stale, but never before the shipment is stale", () => {
      expect(p().nextPollDelay({ sync: { lastWebhookAt: new Date(now - 1 * H) } }, "red")).toBe(11 * H);
      expect(p().nextPollDelay({ sync: { lastWebhookAt: new Date(now - 13 * H) } }, "red")).toBe(2 * H);
      expect(p().nextPollDelay({ createdAt: new Date(now - 20 * H) }, { webhook: "red" })).toBe(2 * H);
      expect(p().nextPollDelay({}, { status: "red" })).toBe(2 * H);
      expect(p().nextPollDelay({ createdAt: new Date(now - 20 * H) }, { status: "green" })).toBe(6 * H);
    });

    it("no usable date: every 6 h", () => {
      expect(p().nextPollDelay({ createdAt: "garbage" })).toBe(6 * H);
      expect(p().nextPollDelay(null)).toBe(6 * H);
    });

    it("PATHAO_POLL_STALE_HOURS overrides the 12 h; a bad value falls back", () => {
      process.env.PATHAO_POLL_STALE_HOURS = "4";
      expect(p().nextPollDelay({ createdAt: new Date(now - 1 * H) })).toBe(3 * H);
      process.env.PATHAO_POLL_STALE_HOURS = "-1";
      expect(p().nextPollDelay({ createdAt: new Date(now - 1 * H) })).toBe(11 * H);
    });
  });
});

describe("rate limiter wiring", () => {
  it("passes a pathao rate limiter with acquire to the client factory", () => {
    const factory = jest.fn(() => ({}));
    new PathaoProvider({ redis: fakeRedis(), clientFactory: factory }).client(CTX);
    expect(typeof factory.mock.calls[0][0].rateLimiter.acquire).toBe("function");
  });

  it("uses an injected limiter as given", () => {
    const rateLimiter = { acquire: jest.fn() };
    const factory = jest.fn(() => ({}));
    new PathaoProvider({ redis: fakeRedis(), clientFactory: factory, rateLimiter }).client(CTX);
    expect(factory.mock.calls[0][0].rateLimiter).toBe(rateLimiter);
  });
});

describe("auth-failure events", () => {
  // An expired token with a refresh token, so both grants are tried and both are refused.
  function seedExpiredToken() {
    redis.store.set(
      `t:tenant-1:courier:pathao:token:${credHash(CTX)}`,
      JSON.stringify({ accessToken: "old-access-0000", refreshToken: "old-refresh-0000", expiresAt: Date.now() - 1000, issuedAt: Date.now() - 1e6 }),
    );
  }

  it("publishes one failed-auth integration status when both grants are refused", async () => {
    const publish = jest.spyOn(courierEvents, "publish").mockResolvedValue(true);
    seedExpiredToken();
    const issue = nock(TEST_BASE_URL).post(`${P}/issue-token`).times(2).reply(401, { message: "Invalid credentials" });
    await expect(provider.listStores(CTX)).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(issue.isDone()).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
    const [tenant, event, payload] = publish.mock.calls[0];
    expect(tenant).toBe("tenant-1");
    expect(typeof tenant).toBe("string");
    expect(event).toBe(courierEvents.EVENTS.INTEGRATION_STATUS);
    expect(payload).toMatchObject({ provider: "pathao", authStatus: "failed", pauseReason: "auth", pausedUntil: null, providerSuspended: null, alerts: [] });
    expect(JSON.stringify(payload)).not.toContain(credHash(CTX));
  });

  it("an ObjectId-like tenant id is published as a string", async () => {
    const publish = jest.spyOn(courierEvents, "publish").mockResolvedValue(true);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(401, {});
    const tenantId = { toString: () => "64b7f0c2a1b2c3d4e5f60718" };
    await provider.testConnection({ ...CTX, tenantId });
    expect(publish.mock.calls[0][0]).toBe("64b7f0c2a1b2c3d4e5f60718");
  });

  it("a publish that throws still gives COURIER_AUTH_FAILED", async () => {
    jest.spyOn(courierEvents, "publish").mockRejectedValue(new Error("redis down"));
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(401, {});
    await expect(provider.listStores(CTX)).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
  });

  it("an injected onAuthFailed replaces the default publisher", async () => {
    const publish = jest.spyOn(courierEvents, "publish").mockResolvedValue(true);
    const onAuthFailed = jest.fn(async () => {});
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(401, {});
    await expect(new PathaoProvider({ redis, onAuthFailed }).listStores(CTX)).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(onAuthFailed).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe("settings hooks", () => {
  const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
  const { pauseScope } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");

  it("accountKey equals credHash, differs between sandbox and live, null when incomplete", () => {
    expect(provider.accountKey(CTX)).toBe(credHash(CTX));
    expect(provider.accountKey({ ...CTX, environment: "live" })).not.toBe(provider.accountKey(CTX));
    expect(provider.accountKey({ ...CTX, credentials: { ...TEST_CREDS, clientId: "" } })).toBeNull();
    expect(provider.accountKey({ ...CTX, credentials: { ...TEST_CREDS, username: undefined } })).toBeNull();
    expect(provider.accountKey({ tenantId: "t" })).toBeNull();
  });

  it("forgetCredentials deletes the token and the scoped pause", async () => {
    const tokenKey = `t:${CTX.tenantId}:courier:pathao:token:${credHash(CTX)}`;
    redis.store.set(tokenKey, JSON.stringify({ accessToken: "x", expiresAt: Date.now() + 1000 }));
    const pauses = createPauseStore({ redis });
    await pauses.setKeyPause("pathao", pauseScope(CTX), { reason: "auth", until: Date.now() + 60000 });
    expect(await pauses.getKeyPause("pathao", pauseScope(CTX))).not.toBeNull();
    const p = new PathaoProvider({ redis, pauseStore: pauses });
    await expect(p.forgetCredentials(CTX)).resolves.toBeUndefined();
    expect(redis.store.has(tokenKey)).toBe(false);
    expect(await pauses.getKeyPause("pathao", pauseScope(CTX))).toBeNull();
  });

  it("forgetCredentials is a no-op for incomplete credentials", async () => {
    const del = jest.spyOn(redis, "del");
    await expect(provider.forgetCredentials({ tenantId: "t", credentials: {} })).resolves.toBeUndefined();
    expect(del).not.toHaveBeenCalled();
  });

  it("tokenExpiresAt is null on a miss and an ISO string on a hit", async () => {
    await expect(provider.tokenExpiresAt(CTX)).resolves.toBeNull();
    const at = Date.now() + 3600000;
    redis.store.set(`t:${CTX.tenantId}:courier:pathao:token:${credHash(CTX)}`, JSON.stringify({ accessToken: "x", refreshToken: "y", expiresAt: at }));
    await expect(provider.tokenExpiresAt(CTX)).resolves.toBe(new Date(at).toISOString());
    await expect(provider.tokenExpiresAt({ tenantId: "t", credentials: {} })).resolves.toBeNull();
  });
});

describe("Sprint 3 provider contract", () => {
  const req = () => fx("create-order").request;
  const inputNoStore = () => {
    const i = input();
    delete i.storeId;
    return i;
  };

  it("label is Pathao; invoiceLookup is false", () => {
    expect(provider.label).toBe("Pathao");
    expect(provider.capabilities().invoiceLookup).toBe(false);
  });

  it("toPayload with no input storeId uses ctx.storeId \"130820\" as an integer", () => {
    const r = provider.toPayload(inputNoStore(), { ...CTX, storeId: "130820" });
    expect(r.ok).toBe(true);
    expect(r.payload.store_id).toBe(130820);
    expect(r.payload).toEqual(req());
    expect(r.warnings).toEqual([]);
  });

  it("toPayload without a destination has no recipient_city/zone/area keys", () => {
    const r = provider.toPayload(input({ destination: null }), CTX);
    expect(r.ok).toBe(true);
    expect(r.payload).not.toHaveProperty("recipient_city");
    expect(r.payload).not.toHaveProperty("recipient_zone");
    expect(r.payload).not.toHaveProperty("recipient_area");
  });

  it("toPayload of a prepaid order collects 0 and carries the override", () => {
    const r = provider.toPayload(input({ prepaid: true }), CTX);
    expect(r.payload.amount_to_collect).toBe(0);
    expect(r.codOverride).toEqual({ original: 1250, reason: "prepaid" });
  });

  it("toPayload refuses locally with field errors", () => {
    const r = provider.toPayload(input({ weightKg: 11 }), CTX);
    expect(r.ok).toBe(false);
    expect(r.fields.weightKg).toMatch(/10 kg/);
  });

  it("snapshot of the create-order request", () => {
    const snap = provider.snapshot(req(), input());
    expect(snap).toEqual({
      recipient: {
        name: "Test Recipient",
        phone: "01712345678",
        altPhone: "01812345678",
        email: null,
        address: "House 1, Road 2, Dhanmondi, Dhaka",
      },
      codAmount: 1250,
      note: "Handle with care",
      itemDescription: "1x Test item",
      totalLot: null,
      deliveryType: "home",
      storeId: "130820",
      destination: { cityId: 1, zoneId: 1, areaId: 1, cityName: null, zoneName: null, areaName: null, source: "pathao" },
      weightKg: 0.5,
      itemType: "parcel",
      deliverySpeed: "normal",
      itemQuantity: 1,
    });
  });

  it("snapshot takes names and source from input.destination; document/on_demand map back; no destination is null ids", () => {
    const payload = { ...req(), item_type: 1, delivery_type: 12 };
    delete payload.recipient_secondary_phone;
    delete payload.special_instruction;
    delete payload.item_description;
    const snap = provider.snapshot(payload, input({ destination: { cityId: 1, zoneId: 1, areaId: 1, cityName: "Dhaka", zoneName: "60 feet", areaName: "Bonolota", source: "staff" } }));
    expect(snap.itemType).toBe("document");
    expect(snap.deliverySpeed).toBe("on_demand");
    expect(snap.recipient.altPhone).toBeNull();
    expect(snap.note).toBeNull();
    expect(snap.itemDescription).toBeNull();
    expect(snap.destination).toEqual({ cityId: 1, zoneId: 1, areaId: 1, cityName: "Dhaka", zoneName: "60 feet", areaName: "Bonolota", source: "staff" });

    const bare = { ...req() };
    delete bare.recipient_city;
    delete bare.recipient_zone;
    delete bare.recipient_area;
    expect(provider.snapshot(bare, input({ destination: null })).destination).toEqual({
      cityId: null, zoneId: null, areaId: null, cityName: null, zoneName: null, areaName: null, source: "pathao",
    });
  });

  it("accountMessages are Pathao's own texts", () => {
    expect(provider.accountMessages()).toEqual({
      auth_failed: "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings.",
      restricted: "Pathao has restricted this account.",
      lockout: "Pathao is limiting requests for this account. Try again later.",
    });
  });

  it("suggestCity matches a messy name against the city list", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, fx("cities").body);
    await expect(provider.suggestCity(CTX, "  dhaka ")).resolves.toEqual({ id: 1, name: "Dhaka" });
  });

  it("suggestCity follows a spelling alias", async () => {
    const body = fx("cities").body;
    body.data.data.push({ city_id: 2, city_name: "Chittagong" });
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, body);
    await expect(provider.suggestCity(CTX, " Chattogram")).resolves.toEqual({ id: 2, name: "Chittagong" });
  });

  it("suggestCity: no match or a failed city list → null", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(500, {});
    await expect(provider.suggestCity(CTX, "Dhaka")).resolves.toBeNull();
    const stub = new PathaoProvider({ redis, locations: { list: async () => [{ id: 1, name: "Dhaka" }] } });
    await expect(stub.suggestCity(CTX, "Gotham")).resolves.toBeNull();
    await expect(stub.suggestCity(CTX, "")).resolves.toBeNull();
    const broken = new PathaoProvider({ redis, locations: { list: async () => { throw new Error("boom"); } } });
    await expect(broken.suggestCity(CTX, "Dhaka")).resolves.toBeNull();
  });
});

describe("Sprint 3: account stops reported through ctx.onAccountEvent", () => {
  const withEvents = () => {
    const events = [];
    return { events, ctx: { ...CTX, onAccountEvent: (e) => events.push(e) } };
  };

  it("book: both token grants refused (401) → one auth_failed event and COURIER_AUTH_FAILED", async () => {
    jest.spyOn(courierEvents, "publish").mockResolvedValue(true);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).times(2).reply(401, { message: "Unauthenticated" });
    const { events, ctx } = withEvents();
    await expect(provider.book(ctx, input())).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(events).toEqual([{ type: "auth_failed" }]);
  });

  it("book: a 403 envelope → restricted event, outcome rejected", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(403, { message: "Forbidden" });
    const { events, ctx } = withEvents();
    const r = await provider.book(ctx, input());
    expect(r.outcome).toBe("rejected");
    expect(r.error.code).toBe("COURIER_ACCOUNT_RESTRICTED");
    expect(events).toEqual([{ type: "restricted" }]);
  });

  it("book: a thrown COURIER_ACCOUNT_RESTRICTED → restricted event and rethrown", async () => {
    const createOrder = async () => { throw new customError("Pathao refused this account", 403, "COURIER_ACCOUNT_RESTRICTED"); };
    const p = new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) });
    const { events, ctx } = withEvents();
    await expect(p.book(ctx, input())).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED" });
    expect(events).toEqual([{ type: "restricted" }]);
  });

  it("book: a 429 → lockout event with an ISO until", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(429, { message: "Too many" }, { "Retry-After": "30" });
    const { events, ctx } = withEvents();
    const err = await provider.book(ctx, input()).catch((e) => e);
    expect(err.code).toBe("COURIER_RATE_LIMITED");
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("lockout");
    expect(events[0].until).toBe(err.data.retryAt);
    expect(new Date(events[0].until).toISOString()).toBe(events[0].until);
  });

  it("a rate limit without retryAt reports nothing", async () => {
    const createOrder = async () => { throw new customError("slow down", 503, "COURIER_RATE_LIMITED"); };
    const p = new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) });
    const { events, ctx } = withEvents();
    await expect(p.book(ctx, input())).rejects.toMatchObject({ code: "COURIER_RATE_LIMITED" });
    expect(events).toEqual([]);
  });

  it("an onAccountEvent that throws never changes the outcome", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(403, { message: "Forbidden" });
    const ctx = { ...CTX, onAccountEvent: () => { throw new Error("listener broke"); } };
    const r = await provider.book(ctx, input());
    expect(r).toMatchObject({ outcome: "rejected", error: { code: "COURIER_ACCOUNT_RESTRICTED" } });

    const createOrder = async () => { throw new customError("Pathao refused the login", 401, "COURIER_AUTH_FAILED"); };
    const p = new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) });
    const rejecting = { ...CTX, onAccountEvent: async () => { throw new Error("async listener broke"); } };
    await expect(p.book(rejecting, input())).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
  });

  it("bookMany reports through book, once for a stopped batch", async () => {
    const createOrder = jest.fn(async () => ({ ok: false, httpStatus: 403, error: { code: "COURIER_ACCOUNT_RESTRICTED", message: "Forbidden" }, uncertain: false }));
    const p = new PathaoProvider({ redis, clientFactory: () => ({ createOrder }) });
    const { events, ctx } = withEvents();
    await p.bookMany(ctx, ["INV-1", "INV-2", "INV-3"].map((invoice) => input({ invoice })));
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.length).toBe(createOrder.mock.calls.length);
    expect(events.every((e) => e.type === "restricted")).toBe(true);
  });

  it("getStatus: a 403 envelope → restricted event; a thrown auth failure → auth_failed", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/orders/DL403/info`).reply(403, { message: "Forbidden" });
    const { events, ctx } = withEvents();
    await expect(provider.getStatus(ctx, { consignmentId: "DL403" })).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED" });
    const orderInfo = async () => { throw new customError("Pathao refused the login", 401, "COURIER_AUTH_FAILED"); };
    const p = new PathaoProvider({ redis, clientFactory: () => ({ orderInfo }) });
    await expect(p.getStatus(ctx, { consignmentId: "DL1" })).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    expect(events).toEqual([{ type: "restricted" }, { type: "auth_failed" }]);
  });

  it("quoteCharge: a 403 envelope → restricted; a 429 → lockout", async () => {
    const pricePlan = async () => ({ ok: false, httpStatus: 403, error: { code: "COURIER_ACCOUNT_RESTRICTED" } });
    const p = new PathaoProvider({ redis, clientFactory: () => ({ pricePlan }) });
    const q = { destination: { cityId: 1, zoneId: 2 } };
    const { events, ctx } = withEvents();
    await expect(p.quoteCharge(ctx, q)).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED" });
    const limited = new customError("slow down", 503, "COURIER_RATE_LIMITED");
    limited.data = { retryAt: "2026-12-29T10:00:00.000Z" };
    const p2 = new PathaoProvider({ redis, clientFactory: () => ({ pricePlan: async () => { throw limited; } }) });
    await expect(p2.quoteCharge(ctx, q)).rejects.toBe(limited);
    expect(events).toEqual([{ type: "restricted" }, { type: "lockout", until: "2026-12-29T10:00:00.000Z" }]);
  });

  it("getStatus returns the consignment id and merchant order id from order info", async () => {
    mockToken();
    nock(TEST_BASE_URL).get(`${P}/orders/DL0000000001/info`).reply(200, fx("order-info").body);
    const r = await provider.getStatus(CTX, { consignmentId: "DL0000000001" });
    expect(r).toMatchObject({ merchantOrderId: "ORD-TEST-0001", consignmentId: "DL0000000001" });
  });

  it("book on create-order.json keeps deliveryFee 80", async () => {
    mockToken();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(200, fx("create-order").body);
    const r = await provider.book(CTX, input());
    expect(r.deliveryFee).toBe(80);
  });
});
