jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const nock = require("nock");
const { cache, __reset } = require("../mocks/redisCache");
const { TEST_BASE_URL, TEST_KEYS, loadFixture, statusFixture } = require("../fixtures/steadfast");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { createSteadfastClient } = require("../../src/service/couriers/providers/steadfast/steadfastClient");
const { SteadfastProvider, steadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");
const mapper = require("../../src/service/couriers/providers/steadfast/steadfastMapper");

const HOST = "https://steadfast.test.example";
const P = "/api/v1";
const ctx = { tenantId: "t1", credentials: TEST_KEYS, baseUrl: TEST_BASE_URL, shipmentId: "s1" };
const input = (over = {}) => ({ ...loadFixture("booking_input.sample").body, ...over });

let provider;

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
  const pauseStore = createPauseStore({ redis: cache });
  provider = new SteadfastProvider({
    clientFactory: (o) => createSteadfastClient({ ...o, pauseStore, sleep: async () => {}, random: () => 0, rateLimiter: { acquire: async () => {} } }),
  });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  nock.cleanAll();
  jest.restoreAllMocks();
});

const orderNock = (status, body) => nock(HOST).post(`${P}/create_order`).reply(status, body);

describe("SteadfastProvider.book", () => {
  it("1. books and maps the consignment", async () => {
    nock(HOST).post(`${P}/create_order`, loadFixture("create_order.request").body)
      .reply(200, loadFixture("create_order.success").body);
    const r = await provider.book(ctx, input());
    expect(r).toEqual({
      outcome: "booked", consignmentId: "1424107", trackingCode: "15BAEB8A",
      trackingLink: "https://steadfast.com.bd/tl/a1b2c3d4", providerStatus: "in_review", serviceAlert: null,
    });
  });

  it("2. rejects bad input locally with no request", async () => {
    const r = await provider.book(ctx, input({ recipient: { ...input().recipient, phone: "12345" } }));
    expect(r.outcome).toBe("rejected");
    expect(r.error.fields["recipient.phone"]).toBeDefined();
    expect(r.error.fieldSource).toBe("local");
    expect(r.error.httpStatus).toBeNull();
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(nock.isDone()).toBe(true);
  });

  it("3. rejects a Steadfast 400 with provider fields", async () => {
    orderNock(400, loadFixture("create_order.400_errors").body);
    const r = await provider.book(ctx, input());
    expect(r.outcome).toBe("rejected");
    expect(r.error.httpStatus).toBe(400);
    expect(r.error.fields.recipient_phone).toBeDefined();
    expect(r.error.fieldSource).toBe("provider");
    expect(r.error.retryable).toBe(false);
  });

  it("4. duplicate invoice is unknown", async () => {
    orderNock(400, loadFixture("create_order.duplicate").body);
    const r = await provider.book(ctx, input());
    expect(r.outcome).toBe("unknown");
    expect(r.error.code).toBe("COURIER_DUPLICATE_INVOICE");
  });

  it("5. retryable unavailable and 500 are unknown", async () => {
    orderNock(503, loadFixture("create_order.unavailable_retryable").body);
    const a = await provider.book(ctx, input());
    expect(a.outcome).toBe("unknown");
    expect(a.error.retryable).toBe(true);
    orderNock(500, { message: "boom" });
    const b = await provider.book(ctx, input());
    expect(b.outcome).toBe("unknown");
  });

  it("6. passes a service alert through on a booked parcel", async () => {
    orderNock(200, loadFixture("create_order.service_alert").body);
    const r = await provider.book(ctx, input());
    expect(r.outcome).toBe("booked");
    expect(r.serviceAlert.code).toBe("DELAYED_DELIVERY");
  });

  it("7. propagates account-level errors", async () => {
    orderNock(401, loadFixture("create_order.401").body);
    const err = await rejection(provider.book(ctx, input()));
    expect(err.code || err.errorCode).toBe("COURIER_AUTH_FAILED");
  });
});

describe("SteadfastProvider ctx hooks", () => {
  it("8. passes onCall and onAccountEvent from ctx to the client", async () => {
    const pauseStore = createPauseStore({ redis: cache });
    const p = new SteadfastProvider({
      clientFactory: (o) => createSteadfastClient({ ...o, pauseStore, sleep: async () => {}, random: () => 0, rateLimiter: { acquire: async () => {} } }),
    });
    const onCall = jest.fn();
    const onAccountEvent = jest.fn();
    orderNock(401, loadFixture("create_order.401").body);
    const err = await rejection(p.book({ ...ctx, onCall, onAccountEvent }, input()));
    expect(err.code || err.errorCode).toBe("COURIER_AUTH_FAILED");
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "auth_failed" });
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(onCall.mock.calls[0][0]).toMatchObject({ operation: "create_order", httpStatus: 401 });
  });
});

describe("SteadfastProvider.bookMany", () => {
  const bulkInputs = () => [
    input({ invoice: "SL-0001" }),
    input({ invoice: "SL-0002" }),
    input({ invoice: "SL-0003", recipient: { ...input().recipient, address: "a".repeat(491) } }),
  ];
  const bulkNock = (status, body, check) =>
    nock(HOST).post(`${P}/create_order/bulk-order/extended`, check || (() => true)).reply(status, body);

  it("8. matches by invoice, rejects the invalid one locally, sends only valid ones", async () => {
    let sent;
    bulkNock(200, loadFixture("bulk_extended.mixed").body, (b) => {
      sent = b;
      return true;
    });
    const r = await provider.bookMany(ctx, bulkInputs());
    expect(Object.keys(r).sort()).toEqual(["SL-0001", "SL-0002", "SL-0003"]);
    expect(r["SL-0001"]).toMatchObject({ outcome: "booked", consignmentId: "1424107" });
    expect(r["SL-0002"].outcome).toBe("rejected");
    expect(r["SL-0002"].error.message).toBe("The recipient phone format is invalid.");
    expect(r["SL-0003"].outcome).toBe("rejected");
    expect(r["SL-0003"].error.fieldSource).toBe("local");
    expect(sent.data).toHaveLength(2);
  });

  it("9. missing invoice and bulk 500 are unknown", async () => {
    const body = loadFixture("bulk_extended.mixed").body;
    body.data = body.data.filter((d) => d.invoice !== "SL-0002");
    bulkNock(200, body);
    const r = await provider.bookMany(ctx, bulkInputs());
    expect(r["SL-0002"].outcome).toBe("unknown");
    expect(r["SL-0002"].error).toMatchObject({ code: "COURIER_UNAVAILABLE", retryable: true });
    bulkNock(500, { message: "boom" });
    const r2 = await provider.bookMany(ctx, bulkInputs());
    expect(r2["SL-0001"].outcome).toBe("unknown");
    expect(r2["SL-0002"].outcome).toBe("unknown");
    expect(r2["SL-0003"].outcome).toBe("rejected");
  });

  it("9b. success without a consignment id, or an error with no sentence, is unknown", async () => {
    const body = loadFixture("bulk_extended.mixed").body;
    body.data = [
      { invoice: "SL-0001", status: "success", consignment_id: null },
      { invoice: "SL-0002", status: "error", error: null, consignment_id: null },
    ];
    bulkNock(200, body);
    const r = await provider.bookMany(ctx, bulkInputs());
    expect(r["SL-0001"]).toMatchObject({ outcome: "unknown", error: { message: "Steadfast accepted this parcel without a consignment id" } });
    expect(r["SL-0002"]).toMatchObject({ outcome: "unknown", error: { message: "Steadfast did not give a reason" } });
  });

  it("makes no call when every input is invalid", async () => {
    const bad = (invoice) => input({ invoice, recipient: { ...input().recipient, phone: "1" } });
    const r = await provider.bookMany(ctx, [bad("A"), bad("B"), { ...bad("C"), invoice: undefined }]);
    expect(Object.keys(r).sort()).toEqual(["#2", "A", "B"]);
    Object.values(r).forEach((x) => expect(x.outcome).toBe("rejected"));
    expect(nock.isDone()).toBe(true);
  });

  it("rejects later duplicate invoices locally", async () => {
    let sent;
    bulkNock(200, loadFixture("bulk_extended.mixed").body, (b) => {
      sent = b;
      return true;
    });
    const r = await provider.bookMany(ctx, [input({ invoice: "SL-0001" }), input({ invoice: "SL-0001" }), input({ invoice: "SL-0002" })]);
    expect(sent.data).toHaveLength(2);
    expect(r["SL-0001"].outcome).toBe("booked");
    expect(r["SL-0002"].outcome).toBe("rejected");
  });

  it("throws before any call for more than 500 valid inputs", async () => {
    const many = Array.from({ length: 501 }, (_, i) => input({ invoice: `SL-${i}` }));
    const err = await rejection(provider.bookMany(ctx, many));
    expect(err.code || err.errorCode).toBe("COURIER_VALIDATION_FAILED");
    expect(err.statusCode).toBe(422);
  });
});

describe("SteadfastProvider lookups", () => {
  it("9c. getTracking maps rows, drops bad dates, [] on 404, throws on 503", async () => {
    const body = loadFixture("trackings").body;
    body.tracking.push({ text: "bad", created_at: "nope" }, { created_at: "2026-09-21T01:00:00Z" });
    nock(HOST).get(`${P}/trackings_by_invoice/SL-1`).reply(200, body);
    const rows = await provider.getTracking(ctx, { invoice: "SL-1" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ text: "Consignment created by Sender(API).", occurredAt: "2026-09-20T07:05:31.000Z", consignmentId: "1424107" });
    expect(rows[0].externalId).toMatch(/^[0-9a-f]{24}$/);
    expect(rows[1]).toMatchObject({ text: "", consignmentId: null });
    nock(HOST).get(`${P}/trackings_by_invoice/SL-1`).reply(200, { status: 200 });
    expect(await provider.getTracking(ctx, { invoice: "SL-1" })).toEqual([]);
    nock(HOST).get(`${P}/trackings_by_invoice/SL-1`).reply(404, { status: 404, message: "Not found" });
    expect(await provider.getTracking(ctx, { invoice: "SL-1" })).toEqual([]);
    nock(HOST).get(`${P}/trackings_by_invoice/SL-1`).times(3).reply(503, { message: "down" });
    const err = await rejection(provider.getTracking(ctx, { invoice: "SL-1" }));
    expect(err.code || err.errorCode).toBe("COURIER_UNAVAILABLE");
  });

  it("10. findByInvoice found, not found, could not tell", async () => {
    nock(HOST).get(`${P}/status_by_invoice/SL-1A2B3C4D`).reply(200, loadFixture("status_by_invoice").body);
    nock(HOST).get(`${P}/trackings_by_invoice/SL-1A2B3C4D`).reply(200, loadFixture("trackings").body);
    expect(await provider.findByInvoice(ctx, "SL-1A2B3C4D")).toEqual({ found: true, providerStatus: "pending", consignmentId: "1424107" });

    nock(HOST).get(`${P}/status_by_invoice/NOPE`).reply(404, { status: 404, message: "Not found" });
    expect(await provider.findByInvoice(ctx, "NOPE")).toEqual({ found: false });

    nock(HOST).get(`${P}/status_by_invoice/FLAKY`).times(3).reply(503, { message: "down" });
    const r = await provider.findByInvoice(ctx, "FLAKY");
    expect(r.found).toBeNull();
    expect(r.error).toBeDefined();
  });

  it("11. getStatus by consignment id and by invoice", async () => {
    nock(HOST).get(`${P}/status_by_cid/1424107`).reply(200, statusFixture("delivered_approval_pending").body);
    expect(await provider.getStatus(ctx, { consignmentId: "1424107" })).toMatchObject({
      status: "awaiting_approval", final: false, providerStatus: "delivered_approval_pending",
    });
    nock(HOST).get(`${P}/status_by_invoice/SL-1`).reply(200, statusFixture("pending").body);
    expect((await provider.getStatus(ctx, { invoice: "SL-1" })).providerStatus).toBe("pending");
  });

  it("getStatus throws COURIER_UNAVAILABLE (502) when Steadfast fails", async () => {
    nock(HOST).get(`${P}/status_by_cid/9`).times(3).reply(503, { message: "down" });
    const err = await rejection(provider.getStatus(ctx, { consignmentId: "9" }));
    expect(err.code || err.errorCode).toBe("COURIER_UNAVAILABLE");
    expect(err.statusCode).toBe(502);
  });

  it("12. getReturnProgress", async () => {
    nock(HOST).get(`${P}/status_with_return_status_by_cid/1`).reply(200, statusFixture("cancelled_return_received").body);
    const r = await provider.getReturnProgress(ctx, { consignmentId: "1" });
    expect(r.bucket).toBe("returned");
    expect(r.returnProgress.stage).toBe("received");
  });

  it("13. getBalance", async () => {
    nock(HOST).get(`${P}/get_balance`).reply(200, loadFixture("balance").body);
    expect(await provider.getBalance(ctx)).toEqual({ balance: 12450 });
    nock(HOST).get(`${P}/get_balance`).reply(200, loadFixture("balance.negative").body);
    expect(await provider.getBalance(ctx)).toEqual({ balance: -150 });
    nock(HOST).get(`${P}/get_balance`).times(3).reply(500, { message: "x" });
    const err = await rejection(provider.getBalance(ctx));
    expect(err.statusCode).toBe(502);
  });

  it("13b. a null, empty or non-numeric current_balance answers null, never 0 (F17)", async () => {
    for (const current_balance of [null, "", "n/a", {}, undefined]) {
      nock(HOST).get(`${P}/get_balance`).reply(200, { status: 200, current_balance });
      expect(await provider.getBalance(ctx)).toEqual({ balance: null });
    }
    nock(HOST).get(`${P}/get_balance`).reply(200, { status: 200, current_balance: "0" });
    expect(await provider.getBalance(ctx)).toEqual({ balance: 0 });
    nock(HOST).get(`${P}/get_balance`).reply(200, { status: 200, current_balance: "12.5" });
    expect(await provider.getBalance(ctx)).toEqual({ balance: 12.5 });
  });
});

describe("SteadfastProvider static surface", () => {
  it("14. capabilities and validate", () => {
    expect(provider.name).toBe("steadfast");
    expect(provider.capabilities()).toEqual({
      cancel: false, sandbox: false, bulk: "sync", bulkMax: 500, returnRequest: "recall",
      chargeQuote: false, balance: true, payouts: true, webhookAuth: "hmac", weightUnit: null,
      statusSource: "poll", locations: false, stores: false, invoiceLookup: true,
    });
    const bad = input({ invoice: "bad invoice!" });
    expect(provider.validate(bad)).toEqual(mapper.validate(bad));
    expect(provider.mapStatus("delivered").final).toBe(true);
  });

  it("15. registry returns the singleton", () => {
    jest.isolateModules(() => {
      const reg = require("../../src/service/couriers/providers");
      const mod = require("../../src/service/couriers/providers/steadfast/steadfastProvider");
      expect(reg.getProvider("steadfast")).toBe(mod.steadfastProvider);
      expect(reg.listProviders()).toContain("steadfast");
    });
    expect(steadfastProvider).toBeInstanceOf(SteadfastProvider);
  });

  it("registerProvider ignores prototype keys like constructor", () => {
    jest.isolateModules(() => {
      const reg = require("../../src/service/couriers/providers");
      const { CourierProvider } = require("../../src/service/couriers/providers/CourierProvider");
      class Odd extends CourierProvider {
        get name() { return "constructor"; }
      }
      expect(() => reg.registerProvider(new Odd())).not.toThrow();
      expect(reg.getProvider("constructor").name).toBe("constructor");
    });
  });

  it("16. Steadfast now overrides every contract method (none is left unsupported)", () => {
    const { CourierProvider } = require("../../src/service/couriers/providers/CourierProvider");
    for (const m of ["requestReturn", "listCancelRequests", "listReturns", "listPayouts", "getPayout", "verifyWebhook", "parseWebhook", "listParcels"]) {
      expect(typeof provider[m]).toBe("function");
      expect(provider[m]).not.toBe(CourierProvider.prototype[m]);
    }
  });
});

describe("Sprint 3 provider contract", () => {
  // The body bookingInput.snapshotFromPayload had before it moved into the provider.
  const oldSnapshot = (payload, inp) => ({
    recipient: {
      name: payload.recipient_name,
      phone: payload.recipient_phone,
      altPhone: payload.alternative_phone ?? null,
      email: payload.recipient_email ?? null,
      address: payload.recipient_address,
    },
    codAmount: payload.cod_amount,
    note: payload.note ?? null,
    itemDescription: payload.item_description ?? null,
    totalLot: payload.total_lot ?? null,
    deliveryType: inp.deliveryType ?? "home",
  });

  it("label is Steadfast", () => {
    expect(provider.label).toBe("Steadfast");
  });

  it("toPayload equals steadfastMapper.toCreateOrderPayload for the fixture order", () => {
    expect(provider.toPayload(input(), ctx)).toEqual(mapper.toCreateOrderPayload(input()));
    expect(provider.toPayload(input(), ctx).ok).toBe(true);
  });

  it("snapshot deep-equals the old snapshotFromPayload; bookingInput still exports it", () => {
    const { payload } = mapper.toCreateOrderPayload(input());
    expect(provider.snapshot(payload, input())).toEqual(oldSnapshot(payload, input()));
    const { snapshotFromPayload } = require("../../src/service/couriers/bookingInput");
    expect(snapshotFromPayload(payload, input())).toEqual(oldSnapshot(payload, input()));
  });

  it("accountMessages are the texts the integration state used", () => {
    expect(provider.accountMessages()).toEqual({
      auth_failed: "Steadfast rejected the API key or secret key. Check both in Courier Settings, then test the connection.",
      restricted: "Your Steadfast account is inactive or its KYC needs to be submitted.",
      lockout: "Steadfast has paused this key after too many attempts. Try again later.",
    });
  });

  it("suggestCity is null and invoiceLookup true", async () => {
    await expect(provider.suggestCity(ctx, "Dhaka")).resolves.toBeNull();
    expect(provider.capabilities().invoiceLookup).toBe(true);
  });
});
