const { normalizeResponse, networkFailure, parseBulkItems } = require("../../src/service/couriers/providers/steadfast/steadfastResponse");
const { loadFixture, htmlGatewayError } = require("../fixtures/steadfast");

const run = (name, operation = "create_order", over = {}) => {
  const f = loadFixture(name);
  return normalizeResponse({ operation, httpStatus: f.httpStatus, body: f.body, ...over });
};

describe("normalizeResponse", () => {
  it("1. create_order success", () => {
    const r = run("create_order.success");
    expect(r).toMatchObject({ ok: true, serviceAlert: null, uncertain: false, error: null });
    expect(r.data.consignment.consignment_id).toBe(1424107);
  });

  it("2. service_alert passes through on success", () => {
    const r = run("create_order.service_alert");
    expect(r.ok).toBe(true);
    expect(r.serviceAlert).toEqual({ code: "DELAYED_DELIVERY", message: "Deliveries may be delayed in your area." });
  });

  it("3. 400 with errors is a validation failure", () => {
    const r = run("create_order.400_errors");
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(r.error.fields.recipient_phone[0]).toBe("The recipient phone format is invalid.");
    expect(r.uncertain).toBe(false);
    expect(r.error.retryable).toBe(false);
  });

  it.each([
    ["create_order.401", "COURIER_AUTH_FAILED"],
    ["create_order.403_kyc", "COURIER_ACCOUNT_RESTRICTED"],
    ["create_order.429_lockout", "COURIER_RATE_LIMITED"],
  ])("4. %s -> %s, never retryable", (name, code) => {
    const r = run(name);
    expect(r.error.code).toBe(code);
    expect(r.error.retryable).toBe(false);
    expect(r.uncertain).toBe(false);
  });

  it("5. suspended is body-based", () => {
    const f = loadFixture("create_order.suspended");
    expect(normalizeResponse({ operation: "create_order", httpStatus: 503, body: f.body })).toMatchObject({
      error: { code: "COURIER_SUSPENDED" },
      uncertain: false,
    });
    const r200 = normalizeResponse({ operation: "create_order", httpStatus: 200, body: f.body });
    expect(r200.error.code).toBe("COURIER_SUSPENDED");
  });

  it("6. unavailable honours body retryable", () => {
    const r = run("create_order.unavailable_retryable");
    expect(r.error).toMatchObject({ code: "COURIER_UNAVAILABLE", providerCode: "SERVICE_AVAILABILITY_UNAVAILABLE", retryable: true });
    expect(r.uncertain).toBe(true);
    const f = loadFixture("create_order.unavailable_retryable");
    f.body.retryable = false;
    expect(normalizeResponse({ operation: "create_order", httpStatus: 503, body: f.body }).error.retryable).toBe(false);
  });

  it("7. duplicate invoice", () => {
    const r = run("create_order.duplicate");
    expect(r.error.code).toBe("COURIER_DUPLICATE_INVOICE");
    expect(r.uncertain).toBe(true);
    const r2 = normalizeResponse({
      operation: "create_order",
      httpStatus: 400,
      body: { status: 400, errors: { invoice: ["The invoice has already been taken."] } },
    });
    expect(r2.error.code).toBe("COURIER_DUPLICATE_INVOICE");
  });

  it("8. 422 keeps field errors", () => {
    const r = run("create_order.422");
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(r.error.fields.cod_amount).toBeDefined();
  });

  it("9. body status wins over HTTP 200", () => {
    const r = normalizeResponse({ operation: "create_order", httpStatus: 200, body: { status: 400, errors: { x: ["bad"] } } });
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
  });

  it("10. non-JSON bodies", () => {
    for (const [body, st] of [[htmlGatewayError(), 502], ["", 200], [null, 200], [undefined, 200]]) {
      const r = normalizeResponse({ operation: "create_order", httpStatus: st, body });
      expect(r.error).toMatchObject({ providerCode: "NON_JSON", retryable: true, code: "COURIER_UNAVAILABLE" });
      expect(r.uncertain).toBe(true);
      expect(r.data).toBeNull();
    }
  });

  it("11. 500 is unavailable and uncertain", () => {
    const r = normalizeResponse({ operation: "create_order", httpStatus: 500, body: { message: "Server Error" } });
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.uncertain).toBe(true);
  });

  it("12. payments status 1 only for payments", () => {
    const f = loadFixture("payments.list");
    expect(normalizeResponse({ operation: "payments", httpStatus: 200, body: f.body }).ok).toBe(true);
    const bad = normalizeResponse({ operation: "get_balance", httpStatus: 200, body: f.body });
    expect(bad.ok).toBe(false);
    expect(bad.error.providerCode).toBe("UNEXPECTED_BODY");
    expect(run("balance", "get_balance").ok).toBe(true);
  });

  it("13. return request", () => {
    expect(run("return.created", "create_return_request").ok).toBe(true);
    const r = run("return.422", "create_return_request");
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(r.error.message).toBe("A return request is not allowed for a delivered parcel.");
  });

  it("14. create_order 200 without consignment is unexpected", () => {
    const r = normalizeResponse({ operation: "create_order", httpStatus: 200, body: { status: 200, message: "ok" } });
    expect(r.error.providerCode).toBe("UNEXPECTED_BODY");
    expect(r.uncertain).toBe(true);
  });

  it("15. 404 is not found", () => {
    const r = normalizeResponse({ operation: "status_by_invoice", httpStatus: 404, body: { message: "Not found" } });
    expect(r.error.code).toBe("COURIER_NOT_FOUND");
  });

  it("16. networkFailure shape", () => {
    expect(networkFailure("ECONNABORTED")).toEqual({
      ok: false,
      httpStatus: null,
      data: null,
      error: {
        code: "COURIER_UNAVAILABLE",
        providerCode: "ECONNABORTED",
        message: "Steadfast did not answer (timeout or network error)",
        fields: null,
        retryable: true,
      },
      serviceAlert: null,
      uncertain: true,
    });
    expect(networkFailure().error.providerCode).toBe("NETWORK_ERROR");
  });

  it("19. echoed customer text never changes classification (ruling 1)", () => {
    const f = loadFixture("create_order.success");
    f.body.consignment.recipient_address = "SERVICE_TEMPORARILY_SUSPENDED";
    f.body.consignment.note = "THIS_INVOICE_ALREADY_EXISTS";
    f.body.consignment.recipient_name = "SERVICE_AVAILABILITY_UNAVAILABLE";
    const r = normalizeResponse({ operation: "create_order", httpStatus: 200, body: f.body });
    expect(r.ok).toBe(true);
    expect(r.error).toBeNull();
  });

  it("20. other 4xx are validation failures, 404 not found, duplicates still detected (ruling 14)", () => {
    const r = normalizeResponse({ operation: "create_order", httpStatus: 413, body: { message: "Too large" } });
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(r.uncertain).toBe(false);
    const d = normalizeResponse({ operation: "create_order", httpStatus: 405, body: { errors: { invoice: ["already exists"] } } });
    expect(d.error.code).toBe("COURIER_DUPLICATE_INVOICE");
    const n = normalizeResponse({ operation: "create_order", httpStatus: 404, body: { message: "x" } });
    expect(n.error.code).toBe("COURIER_NOT_FOUND");
  });

  it("21. array body accepted only for get_return_requests and parcel_states (ruling 14)", () => {
    const arr = [{ id: 1 }];
    for (const op of ["get_return_requests", "parcel_states"]) {
      const r = normalizeResponse({ operation: op, httpStatus: 200, body: arr });
      expect(r).toMatchObject({ ok: true, data: { items: arr }, uncertain: false });
    }
    const other = normalizeResponse({ operation: "create_order", httpStatus: 200, body: arr });
    expect(other.error.providerCode).toBe("NON_JSON");
    const bad = normalizeResponse({ operation: "parcel_states", httpStatus: 502, body: arr });
    expect(bad.ok).toBe(false);
  });
});

describe("parseBulkItems", () => {
  it("17. extended format", () => {
    const items = parseBulkItems(loadFixture("bulk_extended.mixed").body);
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.invoice === "SL-0001")).toEqual({
      invoice: "SL-0001",
      ok: true,
      consignmentId: "1424107",
      trackingCode: "15BAEB8A",
      trackingLink: "https://steadfast.com.bd/tl/a1b2c3d4",
      providerStatus: "in_review",
      errors: [],
      duplicate: false,
    });
    expect(items.find((i) => i.invoice === "SL-0002")).toMatchObject({
      ok: false,
      errors: ["The recipient phone format is invalid."],
      duplicate: false,
      providerStatus: null,
    });
  });

  it("18. legacy format and edge cases", () => {
    const items = parseBulkItems(loadFixture("bulk_legacy.mixed").body);
    expect(items.find((i) => i.invoice === "SL-0002")).toMatchObject({
      errors: ["THIS_INVOICE_ALREADY_EXISTS"],
      duplicate: true,
      ok: false,
    });
    expect(parseBulkItems({ data: [{ invoice: "A", error: "not json" }] })[0].errors).toEqual(["not json"]);
    expect(parseBulkItems({ data: [{ invoice: "A", error: "[\"x\"]" }] })[0].errors).toEqual(["x"]);
    expect(parseBulkItems({ data: [{ invoice: "A", error: "{\"a\":1}" }] })[0].errors).toEqual(["{\"a\":1}"]);
    expect(parseBulkItems({})).toEqual([]);
    expect(parseBulkItems(null)).toEqual([]);
  });
});
