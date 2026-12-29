// Branch coverage for the parser's fallbacks: blank text, non-finite numbers, id fallbacks, changed-field sources.
const { parseWebhook } = require("../../src/service/couriers/providers/steadfast/steadfastWebhook");

describe("parseWebhook fallbacks", () => {
  it("reads a blank text as null and a non-finite number as null", () => {
    const parsed = parseWebhook({ notification_type: "cancel_request", invoice: "   ", note: "", reason_id: NaN, cancel_request_id: 7 });
    expect(parsed.invoice).toBeNull();
    expect(parsed.cancelRequest).toMatchObject({ externalId: "7", reasonId: null, note: null });
  });

  it("falls back from cancel_request_id to request_id to id", () => {
    expect(parseWebhook({ notification_type: "cancel_request", request_id: 8 }).cancelRequest.externalId).toBe("8");
    expect(parseWebhook({ notification_type: "cancel_request", id: "9" }).cancelRequest.externalId).toBe("9");
  });

  it("falls back from return_request_id to request_id to id, and from payment_request_id to payment_id to id", () => {
    expect(parseWebhook({ notification_type: "return_request", return_request_id: 1 }).returnRequest.externalId).toBe("1");
    expect(parseWebhook({ notification_type: "return_request", request_id: 2 }).returnRequest.externalId).toBe("2");
    expect(parseWebhook({ notification_type: "return_request", id: 3 }).returnRequest.externalId).toBe("3");
    expect(parseWebhook({ notification_type: "payment_request", payment_request_id: 4 }).paymentRequestId).toBe("4");
    expect(parseWebhook({ notification_type: "payment_request", payment_id: 5 }).paymentRequestId).toBe("5");
    expect(parseWebhook({ notification_type: "payment_request", id: 6 }).paymentRequestId).toBe("6");
  });

  it("takes changed field names from `changed`, else from `values`, and ignores a scalar `changed`", () => {
    expect(parseWebhook({ notification_type: "user_update", changed: ["a", " b "] }).changed).toEqual(["a", "b"]);
    expect(parseWebhook({ notification_type: "user_update", changed: { x: 1 } }).changed).toEqual(["x"]);
    expect(parseWebhook({ notification_type: "user_update", values: { y: 1 } }).changed).toEqual(["y"]);
    expect(parseWebhook({ notification_type: "user_update", changed: "nope", values: { z: 1 } }).changed).toEqual(["z"]);
    expect(parseWebhook({ notification_type: "user_update", changed: "nope" }).changed).toEqual([]);
  });
});
