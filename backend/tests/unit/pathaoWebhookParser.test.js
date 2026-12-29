const nock = require("nock");
const crypto = require("crypto");
const { verify, parse, dedupeKey, responseHeaders, HEADER, INTEGRATION_HEADER, PREVIOUS_SECRET_GRACE_MS } =
  require("../../src/service/couriers/providers/pathao/pathaoWebhook");
const { webhookNames, webhookFixture, TEST_WEBHOOK } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

beforeAll(() => nock.disableNetConnect());
afterAll(() => nock.enableNetConnect());

const { secret } = TEST_WEBHOOK;

describe("verify", () => {
  test("missing header fails", () => {
    expect(verify({}, { secret })).toBe(false);
    expect(verify(undefined, { secret })).toBe(false);
    expect(verify({ "x-pathao-signature": 5 }, { secret })).toBe(false);
  });
  test("wrong fails, right passes, name is case-insensitive", () => {
    expect(verify({ "x-pathao-signature": "nope" }, { secret })).toBe(false);
    expect(verify({ "x-pathao-signature": secret }, { secret })).toBe(true);
    expect(verify({ "X-PATHAO-Signature": secret }, { secret })).toBe(true);
  });
  test("no configured secret never passes", () => {
    expect(verify({ "x-pathao-signature": "" }, { secret: "" })).toBe(false);
    expect(verify({ "x-pathao-signature": "x" })).toBe(false);
    expect(verify({ "x-pathao-signature": "x" }, undefined)).toBe(false);
  });
  describe("previous secret", () => {
    const rotatedAt = new Date("2026-01-01T00:00:00Z");
    const previousUntil = new Date(rotatedAt.getTime() + PREVIOUS_SECRET_GRACE_MS);
    const h = { "x-pathao-signature": "old-secret" };
    test("accepted within 48 h", () => {
      const now = () => new Date(rotatedAt.getTime() + 47 * 3600000);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil, now })).toBe(true);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil: previousUntil.toISOString(), now: now() })).toBe(true);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil: previousUntil.getTime(), now })).toBe(true);
    });
    test("rejected once expired or without a valid expiry", () => {
      const now = () => new Date(rotatedAt.getTime() + 49 * 3600000);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil, now })).toBe(false);
      expect(verify(h, { secret, previousSecret: "old-secret", now })).toBe(false);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil: "garbage", now })).toBe(false);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil: {}, now })).toBe(false);
    });
    test("default clock is used", () => {
      const future = new Date(Date.now() + 3600000);
      expect(verify(h, { secret, previousSecret: "old-secret", previousUntil: future })).toBe(true);
    });
    test("an empty previous secret never matches", () => {
      expect(verify({ "x-pathao-signature": "x" }, { secret, previousSecret: "", previousUntil: new Date(Date.now() + 1e6) })).toBe(false);
    });
  });
});

describe("parse", () => {
  test.each(webhookNames().map((n) => n.replace("webhooks/", "")))("fixture %s parses", (event) => {
    const { body } = webhookFixture(event);
    const p = parse(body);
    expect(p.event).toBe(event);
    expect(p.type).toBe(event.startsWith("store.") ? "store" : "order");
    expect(p.occurredAt).toEqual(new Date(body.timestamp));
    if (p.type === "order") {
      expect(p.consignmentId).toBe(body.consignment_id);
      expect(p.merchantOrderId).toBe(body.merchant_order_id);
      expect(p.store).toBeNull();
    } else {
      expect(p.consignmentId).toBeNull();
      expect(p.store).toEqual({ name: "Test Store", address: "House 1, Road 1, Test Area, Dhaka", isActive: true });
    }
    expect(p.storeId).toBe(130820);
  });

  test("extras are read", () => {
    const d = parse(webhookFixture("order.delivered").body);
    expect(d.collectedAmount).toEqual(expect.any(Number));
    const r = parse(webhookFixture("order.returned-to-merchant").body);
    expect(r).toMatchObject({ returnConsignmentId: "RL0000000001", returnType: "return", reason: "Customer refused" });
    expect(parse(webhookFixture("order.paid").body).invoiceId).not.toBeNull();
  });

  test.each(["paid-return", "exchange", "partial-delivery"])("return_type %s", (type) => {
    const body = webhookFixture("order.returned-to-merchant").body;
    body.return_type = type;
    expect(parse(body).returnType).toBe(type);
  });

  test("odd return_type is null; numeric strings and numbers coerce", () => {
    const body = { ...webhookFixture("order.delivered").body, return_type: "weird", collected_amount: "60.5", delivery_fee: "x", store_id: "130820" };
    const p = parse(body);
    expect(p.returnType).toBeNull();
    expect(p.collectedAmount).toBe(60.5);
    expect(p.deliveryFee).toBeNull();
    expect(p.storeId).toBe(130820);
    expect(parse({ event: "order.created", store_id: "  ", delivery_fee: 5, collected_amount: Infinity, invoice_id: 77 }))
      .toMatchObject({ storeId: null, deliveryFee: 5, collectedAmount: null, invoiceId: "77" });
  });

  test("bad timestamp, is_active variants", () => {
    expect(parse({ event: "order.created", timestamp: "nope" }).occurredAt).toBeNull();
    expect(parse({ event: "order.created", timestamp: 5 }).occurredAt).toBeNull();
    const s = (v) => parse({ event: "store.updated", is_active: v }).store.isActive;
    expect(s(0)).toBe(false);
    expect(s("0")).toBe(false);
    expect(s(true)).toBe(true);
    expect(s("1")).toBe(true);
    expect(s(undefined)).toBeNull();
    expect(s("maybe")).toBeNull();
  });

  test("unknown event and non-object bodies are unrecognised and never throw", () => {
    expect(parse({ event: "order.teleported", consignment_id: "X" })).toMatchObject({ type: "unrecognised", event: "order.teleported", consignmentId: "X" });
    expect(parse({ event: 5 })).toMatchObject({ type: "unrecognised", event: null });
    for (const bad of [null, undefined, "str", 5, [], true]) {
      expect(parse(bad)).toMatchObject({ type: "unrecognised", event: null, consignmentId: null, store: null });
    }
  });

  test("long text is capped", () => {
    expect(parse({ event: "order.on-hold", reason: "x".repeat(900) }).reason).toHaveLength(500);
    expect(parse({ event: "order.on-hold", reason: "   " }).reason).toBeNull();
  });
});

describe("dedupeKey", () => {
  const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
  test("hashes event|consignment|timestamp|return id", () => {
    const { body } = webhookFixture("order.returned-to-merchant");
    expect(dedupeKey(body)).toBe(sha(`order.returned-to-merchant|DL0000000001|${body.timestamp}|RL0000000001`));
  });
  test("store events use store_id; missing parts are empty", () => {
    const { body } = webhookFixture("store.created");
    expect(dedupeKey(body)).toBe(sha(`store.created|130820|${body.timestamp}|`));
    expect(dedupeKey({})).toBe(sha("|||"));
    expect(dedupeKey(null)).toBe(sha("|||"));
    expect(dedupeKey({ event: "e", consignment_id: 12 })).toBe(sha("e|12||"));
  });
  test("equal for re-ordered keys, different for a different timestamp", () => {
    const { body } = webhookFixture("order.delivered");
    const reordered = Object.fromEntries(Object.entries(body).reverse());
    expect(dedupeKey(reordered)).toBe(dedupeKey(body));
    expect(dedupeKey({ ...body, timestamp: "2027-01-01T00:00:00+00:00" })).not.toBe(dedupeKey(body));
  });
});

describe("responseHeaders", () => {
  test("integration secret wins, falls back to secret", () => {
    expect(responseHeaders({ integration: "int", secret })).toEqual({ [INTEGRATION_HEADER]: "int" });
    expect(responseHeaders({ integration: "", secret })).toEqual({ [INTEGRATION_HEADER]: secret });
    expect(responseHeaders({ secret })).toEqual({ [INTEGRATION_HEADER]: secret });
    expect(responseHeaders()).toEqual({});
    expect(INTEGRATION_HEADER).toBe("X-Pathao-Merchant-Webhook-Integration-Secret");
    expect(HEADER).toBe("X-PATHAO-Signature");
  });
});
