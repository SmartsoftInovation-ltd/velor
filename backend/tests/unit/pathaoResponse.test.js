const nock = require("nock");
const { normalizeResponse, networkFailure, stripTags } = require("../../src/service/couriers/providers/pathao/pathaoResponse");
const { loadFixture } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

nock.disableNetConnect();

const run = (name, operation, over = {}) => {
  const f = loadFixture(name);
  return normalizeResponse({ operation, httpStatus: f.httpStatus, body: f.body, ...over });
};
const call = (operation, httpStatus, body, extra = {}) => normalizeResponse({ operation, httpStatus, body, ...extra });

describe("stripTags", () => {
  it("strips <br> and other tags, collapses whitespace", () => {
    expect(stripTags("accepted,<br> please wait<br/>now")).toBe("accepted, please wait now");
    expect(stripTags("<p>Hi <b>there</b></p>")).toBe("Hi there");
  });
  it("returns empty string for non-strings", () => {
    expect(stripTags(null)).toBe("");
    expect(stripTags(5)).toBe("");
  });
});

describe("normalizeResponse success rows", () => {
  it("create_order 200 success", () => {
    const r = run("create-order", "create_order");
    expect(r).toMatchObject({ ok: true, httpStatus: 200, error: null, uncertain: false });
    expect(r.data.consignment_id).toBe("DL0000000001");
  });

  it("bulk_order 202 success with <br> stripped", () => {
    const r = run("bulk.202", "bulk_order");
    expect(r.ok).toBe(true);
    expect(r.httpStatus).toBe(202);
    expect(r.data).toBe(true);
    expect(r.message).toBe("Your bulk order creation request is accepted, please wait some time to complete order creation.");
  });

  it("order info and list reads succeed", () => {
    expect(run("order-info", "order_info").ok).toBe(true);
    expect(run("cities", "city_list").ok).toBe(true);
    expect(run("stores", "list_stores").ok).toBe(true);
    expect(run("price-plan", "price_plan").ok).toBe(true);
  });

  it("issue-token body without envelope is recognised", () => {
    const r = run("token", "issue_token");
    expect(r.ok).toBe(true);
    expect(r.data.access_token).toBe("access-token-test-0000");
    expect(r.uncertain).toBe(false);
  });

  it("issue-token 200 without access_token is a token failure", () => {
    const r = call("issue_token", 200, { token_type: "Bearer" });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("COURIER_TOKEN_FAILED");
  });

  it("create_store success with envelope", () => {
    const r = call("create_store", 200, { message: "ok", type: "success", code: 200, data: { store_name: "S" } });
    expect(r.ok).toBe(true);
  });
});

describe("2xx but missing expected data", () => {
  it("create 200 without consignment_id is uncertain COURIER_UNAVAILABLE", () => {
    const r = call("create_order", 200, { message: "ok", type: "success", code: 200, data: {} });
    expect(r).toMatchObject({ ok: false, uncertain: true });
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.error.retryable).toBe(false);
  });
  it("bulk 202 without data:true is uncertain", () => {
    const r = call("bulk_order", 202, { message: "x", type: "success", code: 202 });
    expect(r).toMatchObject({ ok: false, uncertain: true });
  });
  it("create_store without store_name is uncertain", () => {
    expect(call("create_store", 200, { type: "success", data: {} }).uncertain).toBe(true);
  });
  it("2xx without data on a read is unavailable but not uncertain", () => {
    const r = call("order_info", 200, { type: "success", code: 200 });
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.uncertain).toBe(false);
    expect(r.error.retryable).toBe(true);
  });
  it("2xx with type other than success is not ok", () => {
    const r = call("city_list", 200, { type: "error", message: "bad", data: {} });
    expect(r.ok).toBe(false);
  });
});

describe("400 / 422", () => {
  it.each([400, 422])("%i with Laravel errors gives fields", (status) => {
    const r = call("create_order", status, { message: "Invalid<br>data", errors: { recipient_phone: ["The phone is invalid."] } });
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(r.error.fields).toEqual({ recipient_phone: ["The phone is invalid."] });
    expect(r.error.message).toBe("Invalid data");
    expect(r.error.retryable).toBe(false);
    expect(r.uncertain).toBe(false);
  });
  it("without errors object falls back to message, fields null", () => {
    const r = call("create_order", 400, { message: "Bad thing" });
    expect(r.error.fields).toBeNull();
    expect(r.error.message).toBe("Bad thing");
  });
  it("errors that is not an object of arrays is ignored", () => {
    const r = call("create_order", 422, { message: "m", errors: ["x"] });
    expect(r.error.fields).toBeNull();
    const r2 = call("create_order", 422, { message: "m", errors: { a: "str" } });
    expect(r2.error.fields).toBeNull();
  });
  it("no message uses default text", () => {
    expect(call("create_order", 400, {}).error.message).toMatch(/Pathao/);
  });
  it("400 on issue_token is COURIER_TOKEN_FAILED", () => {
    const r = call("issue_token", 400, { message: "invalid_client" });
    expect(r.error.code).toBe("COURIER_TOKEN_FAILED");
    expect(r.error.retryable).toBe(false);
  });
});

describe("401 / 403", () => {
  it("401 on data call is COURIER_AUTH_FAILED, retryable once", () => {
    const r = call("order_info", 401, { message: "Unauthenticated." });
    expect(r.error.code).toBe("COURIER_AUTH_FAILED");
    expect(r.error.retryable).toBe(true);
    expect(r.uncertain).toBe(false);
  });
  it("401 on create is not uncertain", () => {
    expect(call("create_order", 401, {}).uncertain).toBe(false);
  });
  it("401 on issue_token is COURIER_TOKEN_FAILED", () => {
    expect(call("issue_token", 401, { message: "x" }).error.code).toBe("COURIER_TOKEN_FAILED");
  });
  it("403 is COURIER_ACCOUNT_RESTRICTED", () => {
    const r = call("create_order", 403, { message: "Forbidden" });
    expect(r.error.code).toBe("COURIER_ACCOUNT_RESTRICTED");
    expect(r.error.retryable).toBe(false);
  });
});

describe("404", () => {
  it("order info 404 is COURIER_NOT_FOUND", () => {
    expect(call("order_info", 404, { message: "nf" }).error.code).toBe("COURIER_NOT_FOUND");
  });
  it.each(["city_list", "zone_list", "area_list"])("%s 404 is validation failure", (op) => {
    const r = call(op, 404, {});
    expect(r.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(r.error.message).toMatch(/unknown city\/zone/i);
  });
  it("404 elsewhere is COURIER_NOT_FOUND", () => {
    expect(call("price_plan", 404, {}).error.code).toBe("COURIER_NOT_FOUND");
  });
});

describe("429", () => {
  it("is COURIER_RATE_LIMITED with default 60s pause", () => {
    const r = call("order_info", 429, { message: "slow" });
    expect(r.error.code).toBe("COURIER_RATE_LIMITED");
    expect(r.error.retryAfterSeconds).toBe(60);
    expect(r.error.retryable).toBe(true);
  });
  it("honours Retry-After header", () => {
    const r = call("order_info", 429, {}, { headers: { "retry-after": "12" } });
    expect(r.error.retryAfterSeconds).toBe(12);
  });
  it("ignores a bad Retry-After", () => {
    expect(call("order_info", 429, {}, { headers: { "Retry-After": "soon" } }).error.retryAfterSeconds).toBe(60);
    expect(call("order_info", 429, {}, { headers: { "retry-after": "0" } }).error.retryAfterSeconds).toBe(60);
  });
  it("write 429 is not uncertain", () => {
    expect(call("create_order", 429, {}).uncertain).toBe(false);
  });
});

describe("5xx and network", () => {
  it("502 HTML gateway page is COURIER_UNAVAILABLE, no HTML leaks", () => {
    const html = "<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>";
    const r = call("create_order", 502, html);
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.uncertain).toBe(true);
    expect(r.error.retryable).toBe(false);
    expect(r.error.message).not.toMatch(/</);
  });
  it("500 JSON on a read is retryable, not uncertain", () => {
    const r = call("order_info", 500, { message: "boom" });
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.error.retryable).toBe(true);
    expect(r.uncertain).toBe(false);
  });
  it.each(["create_order", "bulk_order", "create_store"])("%s 503 is uncertain", (op) => {
    expect(call(op, 503, { message: "x" }).uncertain).toBe(true);
  });
  it("2xx with a non-JSON body on a write is uncertain", () => {
    const r = call("create_order", 200, "<html>ok</html>");
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.uncertain).toBe(true);
  });
  it("networkFailure on a write is uncertain", () => {
    const r = networkFailure("ECONNRESET", "create_order");
    expect(r).toMatchObject({ ok: false, httpStatus: null, uncertain: true });
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
    expect(r.error.providerCode).toBe("ECONNRESET");
  });
  it("networkFailure on a read is retryable, not uncertain", () => {
    const r = networkFailure("ETIMEDOUT", "order_info");
    expect(r.uncertain).toBe(false);
    expect(r.error.retryable).toBe(true);
  });
  it("networkFailure with no args defaults", () => {
    const r = networkFailure();
    expect(r.error.providerCode).toBe("NETWORK_ERROR");
    expect(r.uncertain).toBe(false);
  });
});

describe("other statuses and hygiene", () => {
  it("unexpected 3xx/other status is COURIER_UNAVAILABLE", () => {
    const r = call("order_info", 302, { message: "m" });
    expect(r.error.code).toBe("COURIER_UNAVAILABLE");
  });
  it("null httpStatus with a body is unavailable", () => {
    expect(call("order_info", undefined, {}).httpStatus).toBeNull();
  });
  it("never echoes secrets or the raw body", () => {
    const r = call("issue_token", 401, { message: "bad", client_secret: "csecret-test-0000", password: "pw-test-0000" });
    expect(JSON.stringify(r)).not.toMatch(/csecret-test|pw-test/);
  });
  it("failure envelope has the shared shape", () => {
    const r = call("order_info", 404, {});
    expect(Object.keys(r).sort()).toEqual(["data", "error", "httpStatus", "message", "ok", "uncertain"]);
    expect(Object.keys(r.error).sort()).toEqual(expect.arrayContaining(["code", "fields", "message", "retryable"]));
  });
});
