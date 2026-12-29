const {
  NOTIFICATION_TYPES, WEBHOOK_STATUSES, PREVIOUS_TOKEN_GRACE_MS, parseDhakaTime, verifyWebhook, parseWebhook,
} = require("../../src/service/couriers/providers/steadfast/steadfastWebhook");
const { signWebhook, webhookHeaders, loadWebhookFixture } = require("../helpers/webhook");

const TOKEN = "test-webhook-token";
const OLD = "test-previous-token";
const raw = Buffer.from(JSON.stringify({ notification_type: "delivery_status", consignment_id: 1 }));
const HOUR = 3600000;

describe("constants", () => {
  it("exports the contract values", () => {
    expect(NOTIFICATION_TYPES).toHaveLength(9);
    expect(WEBHOOK_STATUSES).toEqual(["pending", "delivered", "partial_delivered", "cancelled", "unknown"]);
    expect(PREVIOUS_TOKEN_GRACE_MS).toBe(48 * HOUR);
  });
});

describe("verifyWebhook", () => {
  it("1. accepts a valid Bearer and signature", () => {
    expect(verifyWebhook(webhookHeaders(raw), raw, { token: TOKEN })).toEqual({ ok: true, matched: "current" });
  });

  it("1b. refuses a wrong Bearer, a wrong signature, a missing signature and a missing token", () => {
    expect(verifyWebhook(webhookHeaders(raw, { token: "wrong" }), raw, { token: TOKEN }))
      .toMatchObject({ ok: false, authOk: false, reason: "BAD_AUTH" });
    const badSig = webhookHeaders(raw, { signature: "0".repeat(64) });
    expect(verifyWebhook(badSig, raw, { token: TOKEN })).toMatchObject({ ok: false, authOk: true, signatureOk: false, reason: "BAD_SIGNATURE" });
    const noSig = webhookHeaders(raw);
    delete noSig["x-signature"];
    expect(verifyWebhook(noSig, raw, { token: TOKEN })).toMatchObject({ ok: false, authOk: true, reason: "NO_SIGNATURE" });
    expect(verifyWebhook(webhookHeaders(raw), raw, { token: null })).toMatchObject({ ok: false, authOk: false, reason: "NO_TOKEN" });
    expect(verifyWebhook(webhookHeaders(raw), raw, {})).toMatchObject({ ok: false, reason: "NO_TOKEN" });
    expect(verifyWebhook({}, raw, { token: TOKEN })).toMatchObject({ ok: false, authOk: false, reason: "BAD_AUTH" });
  });

  it("2. the previous token works inside 48 h and is checked with its own secret, not after", () => {
    const rotatedAt = new Date("2026-12-20T00:00:00Z");
    const at = (h) => () => new Date(rotatedAt.getTime() + h * HOUR);
    const headers = webhookHeaders(raw, { token: OLD });
    const secrets = (h) => ({ token: TOKEN, previousToken: OLD, rotatedAt, now: at(h) });
    expect(verifyWebhook(headers, raw, secrets(47))).toEqual({ ok: true, matched: "previous" });
    expect(verifyWebhook(headers, raw, secrets(49))).toMatchObject({ ok: false, authOk: false, reason: "BAD_AUTH" });
    // right Bearer for the previous token but signed with the current one
    const mixed = webhookHeaders(raw, { token: OLD, signature: signWebhook(raw, TOKEN) });
    expect(verifyWebhook(mixed, raw, secrets(47))).toMatchObject({ ok: false, authOk: true, reason: "BAD_SIGNATURE" });
    // no rotation time, no grace
    expect(verifyWebhook(headers, raw, { token: TOKEN, previousToken: OLD, rotatedAt: null })).toMatchObject({ ok: false, reason: "BAD_AUTH" });
    // the current token still works after the grace
    expect(verifyWebhook(webhookHeaders(raw), raw, secrets(100))).toEqual({ ok: true, matched: "current" });
  });

  it("3. the signature covers the raw bytes, tolerates uppercase hex and odd lengths", () => {
    const spaced = Buffer.from(JSON.stringify(JSON.parse(raw.toString()), null, 1));
    expect(verifyWebhook(webhookHeaders(raw), spaced, { token: TOKEN })).toMatchObject({ ok: false, reason: "BAD_SIGNATURE" });
    const upper = webhookHeaders(raw, { signature: `  ${signWebhook(raw, TOKEN).toUpperCase()} ` });
    expect(verifyWebhook(upper, raw, { token: TOKEN }).ok).toBe(true);
    const short = webhookHeaders(raw, { signature: "abcd" });
    expect(() => verifyWebhook(short, raw, { token: TOKEN })).not.toThrow();
    expect(verifyWebhook(short, raw, { token: TOKEN })).toMatchObject({ ok: false, reason: "BAD_SIGNATURE" });
  });

  it("3b. (F3) a body that is not a Buffer counts as empty and never throws", () => {
    for (const body of [{}, undefined, null, "text", 5, []]) {
      const headers = webhookHeaders(raw);
      expect(() => verifyWebhook(headers, body, { token: TOKEN })).not.toThrow();
      expect(verifyWebhook(headers, body, { token: TOKEN })).toMatchObject({ ok: false, reason: "BAD_SIGNATURE" });
      const noSig = webhookHeaders(raw);
      delete noSig["x-signature"];
      expect(verifyWebhook(noSig, body, { token: TOKEN })).toMatchObject({ ok: false, reason: "NO_SIGNATURE" });
    }
    // an empty body signed properly is the one empty body that passes
    const empty = Buffer.alloc(0);
    expect(verifyWebhook(webhookHeaders(empty), {}, { token: TOKEN }).ok).toBe(true);
  });

  it("3c. never throws on odd headers or secrets, and never echoes a secret", () => {
    for (const headers of [null, undefined, "x", { authorization: 5 }, { authorization: ["Bearer a"] }]) {
      expect(() => verifyWebhook(headers, raw, { token: TOKEN })).not.toThrow();
    }
    expect(() => verifyWebhook(webhookHeaders(raw), raw, undefined)).not.toThrow();
    expect(() => verifyWebhook(webhookHeaders(raw), raw, { token: 12 })).not.toThrow();
    const results = [
      verifyWebhook(webhookHeaders(raw, { token: "wrong" }), raw, { token: TOKEN }),
      verifyWebhook(webhookHeaders(raw, { signature: "00" }), raw, { token: TOKEN }),
    ];
    expect(JSON.stringify(results)).not.toContain(TOKEN);
  });
});

describe("parseDhakaTime", () => {
  it("4. reads Dhaka wall time, keeps explicit zones and rejects the rest", () => {
    expect(parseDhakaTime("2025-03-02 12:45:30").toISOString()).toBe("2025-03-02T06:45:30.000Z");
    expect(parseDhakaTime("2026-09-20T07:05:31.000000Z").toISOString()).toBe("2026-09-20T07:05:31.000Z");
    expect(parseDhakaTime("2026-09-20T07:05:31+06:00").toISOString()).toBe("2026-09-20T01:05:31.000Z");
    for (const bad of ["bad", null, 42, undefined, "", "2025-13-45 99:99:99", {}]) expect(parseDhakaTime(bad)).toBeNull();
  });
});

describe("parseWebhook", () => {
  it("5. delivery_status", () => {
    const p = parseWebhook(loadWebhookFixture("delivery_status").body);
    expect(p).toMatchObject({
      notificationType: "delivery_status", recognised: true, consignmentId: "12345", invoice: "SL-1A2B3C4D",
      status: "delivered", deliveryCharge: 100, codAmount: 1060, cancelRequest: null, returnRequest: null, paymentRequestId: null,
    });
    expect(p.updatedAt.toISOString()).toBe("2025-03-02T06:45:30.000Z");
    expect(p.trackingMessage).toBe("Parcel delivered to the customer.");
  });

  it("5b. tracking_update gives the message", () => {
    const p = parseWebhook(loadWebhookFixture("tracking_update").body);
    expect(p).toMatchObject({ notificationType: "tracking_update", recognised: true, status: null, trackingMessage: "Rider is on the way to the customer." });
  });

  it("5c. consignment_update gives field names and never an address value", () => {
    const body = loadWebhookFixture("consignment_update").body;
    body.values = { cus_address: "House 99, Road 7, Dhaka" };
    body.cus_address = "House 99, Road 7, Dhaka";
    const p = parseWebhook(body);
    expect(p.changed).toEqual(["cus_address"]);
    expect(JSON.stringify(p)).not.toMatch(/House 99|Road 7/);
    // names only, even when changed is given as an object of values
    const asObject = parseWebhook({ notification_type: "consignment_update", changed: { cus_phone: "01712345678" } });
    expect(asObject.changed).toEqual(["cus_phone"]);
    expect(JSON.stringify(asObject)).not.toContain("01712345678");
    // non-string entries are dropped
    expect(parseWebhook({ notification_type: "consignment_update", changed: ["a", 5, null, { x: 1 }] }).changed).toEqual(["a"]);
  });

  it("5d. cancel_request, return_request and payment_request fill their parts", () => {
    expect(parseWebhook(loadWebhookFixture("cancel_request").body).cancelRequest)
      .toEqual({ externalId: "77", reasonId: 3, note: "Customer refused", verifyStatus: "pending" });
    expect(parseWebhook(loadWebhookFixture("return_request").body).returnRequest)
      .toEqual({ externalId: "5", status: "approved", reason: "Customer changed their mind" });
    expect(parseWebhook(loadWebhookFixture("payment_request").body).paymentRequestId).toBe("SFC-88213");
    expect(parseWebhook(loadWebhookFixture("pickup_request").body)).toMatchObject({ notificationType: "pickup_request", recognised: true, cancelRequest: null });
  });

  it("5d2. the documented id names map to externalId, and the older names still work", () => {
    expect(parseWebhook({ notification_type: "cancel_request", cancel_request_id: 41 }).cancelRequest.externalId).toBe("41");
    expect(parseWebhook({ notification_type: "return_request", return_request_id: "R-9" }).returnRequest.externalId).toBe("R-9");
    expect(parseWebhook({ notification_type: "cancel_request", request_id: 7 }).cancelRequest.externalId).toBe("7");
    expect(parseWebhook({ notification_type: "return_request", id: 8 }).returnRequest.externalId).toBe("8");
  });

  it("5e. an unknown type is not recognised but is kept", () => {
    const p = parseWebhook(loadWebhookFixture("unknown_type").body);
    expect(p).toMatchObject({ recognised: false, notificationType: "something_new", consignmentId: "12345" });
  });

  it("5f. numbers and strings are cleaned", () => {
    const p = parseWebhook({
      notification_type: "delivery_status", consignment_id: " 9 ", delivery_charge: "abc", cod_amount: "1,5",
      status: "weird", tracking_message: ` ${"x".repeat(600)} `, invoice: "  SL-1 ",
    });
    expect(p).toMatchObject({ consignmentId: "9", deliveryCharge: null, codAmount: null, status: "unknown", invoice: "SL-1" });
    expect(p.trackingMessage).toHaveLength(500);
    expect(parseWebhook({ notification_type: "delivery_status", delivery_charge: "12.5", cod_amount: null }))
      .toMatchObject({ deliveryCharge: 12.5, codAmount: null });
    expect(parseWebhook({ notification_type: "delivery_status", delivery_charge: "" }).deliveryCharge).toBeNull();
  });

  it("6. garbage never throws and is not recognised", () => {
    for (const bad of [null, undefined, [], "x", 5, { notification_type: 5 }, {}]) {
      let p;
      expect(() => { p = parseWebhook(bad); }).not.toThrow();
      expect(p.recognised).toBe(false);
      expect(p.changed).toEqual([]);
      expect(p.cancelRequest).toBeNull();
    }
    expect(parseWebhook({ notification_type: 5 }).notificationType).toBeNull();
  });
});
