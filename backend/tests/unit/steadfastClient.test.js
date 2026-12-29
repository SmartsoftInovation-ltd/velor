jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const nock = require("nock");
const { cache, __reset } = require("../mocks/redisCache");
const { TEST_BASE_URL: BASE, TEST_KEYS, loadFixture, statusFixture } = require("../fixtures/steadfast");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { createSteadfastClient } = require("../../src/service/couriers/providers/steadfast/steadfastClient");

const HOST = "https://steadfast.test.example";
const P = "/api/v1";
const fx = (name) => loadFixture(name);

let T;
let sleep;
let onAccountEvent;
let pauseStore;
let spies;
let logged;

function build(extra = {}) {
  return createSteadfastClient({
    baseUrl: BASE,
    ...TEST_KEYS,
    shipmentId: "ship1",
    pauseStore,
    sleep,
    random: () => 0,
    now: () => T,
    onAccountEvent,
    rateLimiter: { acquire: async () => {} },
    ...extra,
  });
}

// Counts requests that actually reached nock (a blocked request would not call this).
function counted(status, body, headers) {
  const hits = jest.fn();
  const reply = function () {
    hits();
    return [status, body, headers];
  };
  return { hits, reply };
}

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
  T = Date.parse("2026-12-22T10:00:00Z");
  sleep = jest.fn(async () => {});
  onAccountEvent = jest.fn();
  pauseStore = createPauseStore({ redis: cache, now: () => T });
  logged = [];
  spies = ["log", "warn", "error", "info", "debug"].map((m) =>
    jest.spyOn(console, m).mockImplementation((...args) => logged.push(...args)),
  );
});

afterEach(() => {
  nock.cleanAll();
  jest.restoreAllMocks();
});

describe("steadfastClient", () => {
  it("1. sends both keys as headers and returns the balance", async () => {
    nock(HOST, { reqheaders: { "Api-Key": TEST_KEYS.apiKey, "Secret-Key": TEST_KEYS.secretKey } })
      .get(`${P}/get_balance`)
      .reply(200, fx("balance").body);
    const client = build();
    const env = await client.getBalance();
    expect(env.ok).toBe(true);
    expect(env.data.current_balance).toBe(12450);
    expect(client.keyHash).toMatch(/^[0-9a-f]{16}$/);
    expect(logged.some((l) => /^\[Courier:steadfast\] get_balance 200 \d+ms shipment=ship1$/.test(l))).toBe(true);
  });

  it("2. createOrder posts the payload", async () => {
    const req = fx("create_order.request").body;
    nock(HOST).post(`${P}/create_order`, req).reply(200, fx("create_order.success").body);
    const env = await build().createOrder(req);
    expect(env.ok).toBe(true);
  });

  it("2b. a customer-typed suspension string in a successful answer does not suspend anything", async () => {
    const body = fx("create_order.success").body;
    body.consignment.recipient_address = "SERVICE_TEMPORARILY_SUSPENDED";
    body.consignment.note = "THIS_INVOICE_ALREADY_EXISTS";
    nock(HOST).post(`${P}/create_order`).reply(200, body);
    const env = await build().createOrder(fx("create_order.request").body);
    expect(env.ok).toBe(true);
    expect(await pauseStore.getProviderSuspension("steadfast")).toBeNull();
  });

  it("3. a write is not retried on 5xx", async () => {
    const { hits, reply } = counted(500, { message: "Server Error" });
    nock(HOST).post(`${P}/create_order`).times(2).reply(reply);
    const env = await build().createOrder(fx("create_order.request").body);
    expect(env.ok).toBe(false);
    expect(env.uncertain).toBe(true);
    expect(env.error.code).toBe("COURIER_UNAVAILABLE");
    expect(env.error.providerCode).toBe("500");
    expect(hits).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("4. a write timeout is uncertain and not retried", async () => {
    const { hits, reply } = counted(200, fx("create_order.success").body);
    nock(HOST).post(`${P}/create_order`).delay(200).times(2).reply(reply);
    const client = build({ timeouts: { read: 50, write: 50, bulk: 50 } });
    const env = await client.createOrder(fx("create_order.request").body);
    expect(env.uncertain).toBe(true);
    expect(["ECONNABORTED", "ETIMEDOUT"]).toContain(env.error.providerCode);
    expect(hits).toHaveBeenCalledTimes(1);
  });

  it("5. a read retries with 500 then 1000 ms back-off", async () => {
    nock(HOST)
      .get(`${P}/status_by_cid/1424107`)
      .times(2)
      .reply(502, "<html>Bad Gateway</html>")
      .get(`${P}/status_by_cid/1424107`)
      .reply(200, statusFixture("pending").body);
    const env = await build().statusByCid(1424107);
    expect(env.ok).toBe(true);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([500, 1000]);
  });

  it("6. a read gives up after 3 attempts and is not uncertain", async () => {
    nock(HOST).get(`${P}/status_by_cid/1424107`).times(3).reply(503, { message: "down" });
    const env = await build().statusByCid(1424107);
    expect(env.ok).toBe(false);
    expect(env.uncertain).toBe(false);
    expect(env.error.code).toBe("COURIER_UNAVAILABLE");
    expect(nock.isDone()).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("7. honours Retry-After and caps it at 10 s", async () => {
    nock(HOST)
      .get(`${P}/get_balance`)
      .reply(503, { message: "down" }, { "Retry-After": "2" })
      .get(`${P}/get_balance`)
      .reply(200, fx("balance").body);
    await build().getBalance();
    expect(sleep).toHaveBeenCalledWith(2000);

    sleep.mockClear();
    nock(HOST)
      .get(`${P}/get_balance`)
      .reply(503, { message: "down" }, { "Retry-After": "60" })
      .get(`${P}/get_balance`)
      .reply(200, fx("balance").body);
    await build().getBalance();
    expect(sleep).toHaveBeenCalledWith(10000);
  });

  it("7b. honours a Retry-After HTTP date and falls back to backoff on an invalid header", async () => {
    nock(HOST)
      .get(`${P}/get_balance`)
      .reply(503, { message: "down" }, { "Retry-After": new Date(T + 3000).toUTCString() })
      .get(`${P}/get_balance`)
      .reply(200, fx("balance").body);
    await build().getBalance();
    expect(sleep).toHaveBeenCalledWith(3000);

    sleep.mockClear();
    nock(HOST)
      .get(`${P}/get_balance`)
      .reply(503, { message: "down" }, { "Retry-After": "soon-ish" })
      .get(`${P}/get_balance`)
      .reply(200, fx("balance").body);
    await build().getBalance();
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it("8. 401 is never retried", async () => {
    const { hits, reply } = counted(401, fx("create_order.401").body);
    nock(HOST).get(`${P}/get_balance`).times(3).reply(reply);
    const err = await rejection(build().getBalance());
    expect(err.code).toBe("COURIER_AUTH_FAILED");
    expect(err.statusCode).toBe(502);
    expect(hits).toHaveBeenCalledTimes(1);
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "auth_failed" });
  });

  it("9. 403 is never retried", async () => {
    const { hits, reply } = counted(403, fx("create_order.403_kyc").body);
    nock(HOST).get(`${P}/get_balance`).times(3).reply(reply);
    const err = await rejection(build().getBalance());
    expect(err.code).toBe("COURIER_ACCOUNT_RESTRICTED");
    expect(hits).toHaveBeenCalledTimes(1);
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "restricted" });
  });

  it("10. 429 pauses the key for 60 minutes", async () => {
    const first = counted(429, fx("create_order.429_lockout").body);
    nock(HOST).get(`${P}/get_balance`).times(3).reply(first.reply);
    const client = build();
    const err = await rejection(client.getBalance());
    expect(err.code).toBe("COURIER_RATE_LIMITED");
    expect(err.statusCode).toBe(503);
    expect(err.data.retryAt).toBe(new Date(T + 3600000).toISOString());
    expect(first.hits).toHaveBeenCalledTimes(1);
    expect(err.message).toContain("60 minutes");
    expect((await pauseStore.getKeyPause("steadfast", client.keyHash)).reason).toBe("lockout");
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "lockout", until: new Date(T + 3600000) });

    nock.cleanAll();
    const second = counted(200, fx("balance").body);
    nock(HOST).get(`${P}/get_balance`).reply(second.reply);
    const err2 = await rejection(client.getBalance());
    expect(err2.code).toBe("COURIER_RATE_LIMITED");
    expect(err2.data.retryAt).toBe(new Date(T + 3600000).toISOString());
    expect(second.hits).not.toHaveBeenCalled();

    T += 3600001;
    const env = await client.getBalance();
    expect(env.ok).toBe(true);
    expect(second.hits).toHaveBeenCalledTimes(1);
  });

  it("10b. the lock-out message uses the configured minutes", async () => {
    nock(HOST).get(`${P}/get_balance`).reply(429, fx("create_order.429_lockout").body);
    const err = await rejection(build({ lockoutMinutes: 15 }).getBalance());
    expect(err.message).toContain("15 minutes");
    expect(err.data.retryAt).toBe(new Date(T + 15 * 60000).toISOString());
  });

  it("11. a suspension stops writes but not reads", async () => {
    const client = build();
    const req = fx("create_order.request").body;
    const first = counted(503, fx("create_order.suspended").body);
    nock(HOST).post(`${P}/create_order`).reply(first.reply);
    const err = await rejection(client.createOrder(req));
    expect(err.code).toBe("COURIER_SUSPENDED");
    expect(err.statusCode).toBe(503);
    expect(err.data.alert).toBe("Parcel booking is temporarily suspended.");
    expect(onAccountEvent).toHaveBeenCalledWith({ type: "suspended", message: "Parcel booking is temporarily suspended." });

    const blocked = counted(200, fx("create_order.success").body);
    nock(HOST).post(`${P}/create_order`).reply(blocked.reply);
    const err2 = await rejection(client.createOrder(req));
    expect(err2.code).toBe("COURIER_SUSPENDED");
    expect(blocked.hits).not.toHaveBeenCalled();

    nock(HOST).get(`${P}/get_balance`).reply(200, fx("balance").body);
    expect((await client.getBalance()).ok).toBe(true);

    await pauseStore.clearProviderSuspension("steadfast");
    expect((await client.createOrder(req)).ok).toBe(true);
    expect(blocked.hits).toHaveBeenCalledTimes(1);
  });

  it("12. SERVICE_AVAILABILITY_UNAVAILABLE on a write resolves as retryable and uncertain", async () => {
    const { hits, reply } = counted(503, fx("create_order.unavailable_retryable").body);
    nock(HOST).post(`${P}/create_order`).times(2).reply(reply);
    const env = await build().createOrder(fx("create_order.request").body);
    expect(env.ok).toBe(false);
    expect(env.uncertain).toBe(true);
    expect(env.error.retryable).toBe(true);
    expect(env.error.providerCode).toBe("SERVICE_AVAILABILITY_UNAVAILABLE");
    expect(hits).toHaveBeenCalledTimes(1);
  });

  it("13. a service_alert on success is passed through", async () => {
    nock(HOST).post(`${P}/create_order`).reply(200, fx("create_order.service_alert").body);
    const env = await build().createOrder(fx("create_order.request").body);
    expect(env.ok).toBe(true);
    expect(env.serviceAlert.code).toBe("DELAYED_DELIVERY");
  });

  it("14. listPayments sends page and sort", async () => {
    nock(HOST).get(`${P}/payments`).query({ page: "2", sort: "desc" }).reply(200, fx("payments.list").body);
    const env = await build().listPayments({ page: 2 });
    expect(env.ok).toBe(true);
  });

  it("15. bulk posts {data} and validates the size", async () => {
    const a = fx("create_order.request").body;
    const b = { ...a, invoice: "SL-2" };
    nock(HOST).post(`${P}/create_order/bulk-order/extended`, { data: [a, b] }).reply(200, fx("bulk_extended.mixed").body);
    const client = build();
    expect((await client.createOrdersBulk([a, b])).ok).toBe(true);

    const { hits, reply } = counted(200, fx("bulk_extended.mixed").body);
    nock(HOST).post(`${P}/create_order/bulk-order/extended`).times(2).reply(reply);
    for (const bad of [[], new Array(501).fill(a), "nope"]) {
      const err = await rejection(client.createOrdersBulk(bad));
      expect(err.code).toBe("COURIER_VALIDATION_FAILED");
      expect(err.statusCode).toBe(422);
    }
    expect(hits).not.toHaveBeenCalled();
  });

  it("16. path parameters are encoded and the operation is logged", async () => {
    nock(HOST).get(`${P}/status_by_invoice/SL-1%2F2`).reply(200, fx("status_by_invoice").body);
    const env = await build().statusByInvoice("SL-1/2");
    expect(env.ok).toBe(true);
    expect(logged.some((l) => /^\[Courier:steadfast\] status_by_invoice 200 /.test(l))).toBe(true);
  });

  it("17. parcel state, return request and identifier checks", async () => {
    const { hits, reply } = counted(200, {});
    nock(HOST).get(/.*/).times(3).reply(reply);
    nock(HOST).post(/.*/).times(3).reply(reply);
    const client = build();
    const e1 = await rejection(client.getParcelStates("bogus"));
    expect(e1.statusCode).toBe(422);
    const e2 = await rejection(client.createReturnRequest({}));
    expect(e2.statusCode).toBe(422);
    expect(e2.code).toBe("COURIER_VALIDATION_FAILED");
    const e3 = await rejection(client.createReturnRequest({ consignmentId: 1, invoice: "x" }));
    expect(e3.statusCode).toBe(422);
    const e4 = await rejection(client.createReturnRequest({ consignmentId: 1, reason: "r".repeat(501) }));
    expect(e4.statusCode).toBe(422);
    expect(hits).not.toHaveBeenCalled();
    nock.cleanAll();

    const ret = fx("return.created");
    nock(HOST).post(`${P}/create_return_request`, { consignment_id: 1424107, reason: "x" }).reply(ret.httpStatus, ret.body);
    const env = await client.createReturnRequest({ consignmentId: 1424107, reason: "x" });
    expect(env.ok).toBe(true);
  });

  it("17b. parcel states and the other read endpoints use the right paths", async () => {
    nock(HOST)
      .get(`${P}/parcel_states/in_review`)
      .query({ sort: "desc", per_page: "20", page: "1" })
      .reply(200, [{ id: 1 }]);
    const env = await build().getParcelStates("in_review");
    expect(env.ok).toBe(true);
    expect(env.data.items).toHaveLength(1);

    nock(HOST).get(`${P}/get_return_requests`).query({ page: "1" }).reply(200, []);
    expect((await build().getReturnRequests()).ok).toBe(true);
    nock(HOST).get(`${P}/payments/SFC-1`).reply(200, { status: 1, payment: {} });
    expect((await build().getPayment("SFC-1")).ok).toBe(true);
    nock(HOST).get(`${P}/ping`).reply(200, fx("ping").body);
    expect((await build().ping()).ok).toBe(true);
    for (const [method, path, arg] of [
      ["statusByTrackingCode", "status_by_trackingcode/ABC", "ABC"],
      ["statusWithReturnByCid", "status_with_return_status_by_cid/9", 9],
      ["trackingsByInvoice", "trackings_by_invoice/INV", "INV"],
    ]) {
      nock(HOST).get(`${P}/${path}`).reply(200, { status: 200 });
      expect((await build()[method](arg)).ok).toBe(true);
    }
  });

  it("18. the rate-limiter hook can stop a call", async () => {
    const rateLimiter = { acquire: jest.fn().mockRejectedValue(Object.assign(new Error("slow"), { code: "RATE_LIMITED_LOCAL" })) };
    const { hits, reply } = counted(200, fx("balance").body);
    nock(HOST).get(`${P}/get_balance`).reply(reply);
    const err = await rejection(build({ rateLimiter }).getBalance());
    expect(err.code).toBe("RATE_LIMITED_LOCAL");
    expect(rateLimiter.acquire).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{16}$/));
    expect(hits).not.toHaveBeenCalled();
  });

  it("19. missing config throws COURIER_NOT_CONFIGURED", () => {
    let err;
    try {
      createSteadfastClient({ baseUrl: BASE, apiKey: "", secretKey: "x" });
    } catch (e) {
      err = e;
    }
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
    expect(err.statusCode).toBe(422);
    expect(() => createSteadfastClient({ baseUrl: "", apiKey: "a", secretKey: "b" })).toThrow();
  });

  it("20. no secrets reach the logs or thrown errors", async () => {
    const errors = [];
    const run = async (fn) => {
      try {
        await fn();
      } catch (e) {
        errors.push(e);
      }
    };
    const req = fx("create_order.request").body;

    nock(HOST).get(`${P}/get_balance`).reply(200, fx("balance").body);
    await run(() => build().getBalance());
    nock(HOST).get(`${P}/get_balance`).reply(401, fx("create_order.401").body);
    await run(() => build().getBalance());
    nock(HOST).get(`${P}/get_balance`).reply(429, fx("create_order.429_lockout").body);
    await run(() => build({ apiKey: "other-key-for-429" }).getBalance());
    nock(HOST).post(`${P}/create_order`).delay(200).reply(200, {});
    await run(() => build({ timeouts: { read: 50, write: 50, bulk: 50 } }).createOrder(req));
    nock(HOST).get(`${P}/get_balance`).reply(503, { message: "down" }).get(`${P}/get_balance`).reply(200, fx("balance").body);
    await run(() => build().getBalance());
    nock(HOST).post(`${P}/create_order`).reply(503, fx("create_order.suspended").body);
    await run(() => build().createOrder(req));
    await run(() => build().createOrder(req));

    expect(logged.length).toBeGreaterThan(0);
    expect(spies.some((s) => s.mock.calls.length > 0)).toBe(true);
    for (const arg of logged) expect(typeof arg).toBe("string");
    const text = logged.join("\n");
    for (const bad of [TEST_KEYS.apiKey, TEST_KEYS.secretKey, "Api-Key", "Secret-Key"]) {
      expect(text).not.toContain(bad);
    }
    for (const line of logged) {
      expect(line).toMatch(/^\[Courier:steadfast\] [a-z_]+ (\d{3}|ERR) \d+ms shipment=/);
    }
    expect(errors.length).toBeGreaterThan(0);
    for (const err of errors) {
      const blob = `${err.message} ${JSON.stringify(err.data)}`;
      expect(blob).not.toContain(TEST_KEYS.apiKey);
      expect(blob).not.toContain(TEST_KEYS.secretKey);
    }
  });

  it("21. a throwing onAccountEvent does not change the outcome", async () => {
    nock(HOST).get(`${P}/get_balance`).reply(401, fx("create_order.401").body);
    const boom = jest.fn(() => {
      throw new Error("handler broke");
    });
    const err = await rejection(build({ onAccountEvent: boom }).getBalance());
    expect(err.code).toBe("COURIER_AUTH_FAILED");
    expect(boom).toHaveBeenCalled();

    nock(HOST).get(`${P}/get_balance`).reply(401, fx("create_order.401").body);
    const err2 = await rejection(build({ onAccountEvent: async () => Promise.reject(new Error("async")) }).getBalance());
    expect(err2.code).toBe("COURIER_AUTH_FAILED");
  });
});

describe("steadfastClient onCall hook", () => {
  it("hook 1. reports a create_order success once, without headers or keys", async () => {
    const onCall = jest.fn();
    const req = fx("create_order.request").body;
    nock(HOST).post(`${P}/create_order`).reply(200, fx("create_order.success").body);
    await build({ onCall }).createOrder(req);
    expect(onCall).toHaveBeenCalledTimes(1);
    const entry = onCall.mock.calls[0][0];
    expect(entry).toMatchObject({
      provider: "steadfast",
      operation: "create_order",
      method: "POST",
      path: "/create_order",
      httpStatus: 200,
      ok: true,
      attempt: 1,
      errorCode: null,
      params: null,
    });
    expect(entry.request).toEqual(req);
    expect(entry.response.consignment.consignment_id).toBe(1424107);
    expect(typeof entry.durationMs).toBe("number");
    const json = JSON.stringify(entry);
    expect(json).not.toContain(TEST_KEYS.apiKey);
    expect(json).not.toContain(TEST_KEYS.secretKey);
    expect(json).not.toMatch(/api-key|secret-key/i);
  });

  it("hook 2. reports every attempt of a retried read", async () => {
    const onCall = jest.fn();
    nock(HOST).get(`${P}/get_balance`).times(2).reply(502, { message: "Bad Gateway" });
    nock(HOST).get(`${P}/get_balance`).reply(200, fx("balance").body);
    await build({ onCall }).getBalance();
    expect(onCall.mock.calls.map(([e]) => e.attempt)).toEqual([1, 2, 3]);
    expect(onCall.mock.calls.map(([e]) => e.httpStatus)).toEqual([502, 502, 200]);
  });

  it("hook 3. reports a 401 before the rejection", async () => {
    const onCall = jest.fn();
    nock(HOST).post(`${P}/create_order`).reply(401, fx("create_order.401").body);
    const err = await rejection(build({ onCall }).createOrder(fx("create_order.request").body));
    expect(err.code || err.errorCode).toBe("COURIER_AUTH_FAILED");
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(onCall.mock.calls[0][0]).toMatchObject({ httpStatus: 401, errorCode: "COURIER_AUTH_FAILED", ok: false });
  });

  it("hook 4. a paused key stops before HTTP and reports nothing", async () => {
    const onCall = jest.fn();
    const client = build({ onCall });
    await pauseStore.setKeyPause("steadfast", client.keyHash, { reason: "lockout", until: new Date(T + 60000) });
    await rejection(client.getBalance());
    expect(onCall).not.toHaveBeenCalled();
  });

  it("hook 5. a throwing hook does not change the result", async () => {
    const onCall = jest.fn(async () => {
      throw new Error("boom");
    });
    nock(HOST).get(`${P}/get_balance`).reply(200, fx("balance").body);
    const env = await build({ onCall }).getBalance();
    expect(env.ok).toBe(true);
    expect(onCall).toHaveBeenCalledTimes(1);
  });
});
