// Pathao HTTP client (backend-design §2): bearer token from the token manager, one repeat after a
// 401, 429 pause, read retries, single-attempt writes (uncertain on timeout/5xx), bulk limits,
// URL encoding and the one-line redacted log. Redis is an in-memory fake; sleep and now are
// injected, so the only real waits are the few short timeout tests.
const nock = require("nock");
const axios = require("axios");
const { TEST_BASE_URL, TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { credHash, pauseScope, createTokenManager } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const {
  createPathaoClient,
  issueToken,
  PATHAO_BASE_URLS,
  DEFAULT_TIMEOUTS,
  MAX_TOKEN_TIMEOUT_MS,
} = require("../../src/service/couriers/providers/pathao/pathaoClient");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

nock.disableNetConnect();

const P = "/aladdin/api/v1";
const TOKEN = "ACCESS-TOKEN-abc123";
const TOKEN_2 = "ACCESS-TOKEN-def456";
const SECRETS = [
  TOKEN,
  TOKEN_2,
  TEST_CREDS.clientSecret,
  TEST_CREDS.password,
  "access-token-test-0000",
  "refresh-token-test-0000",
  "REFRESH-old-999",
];
const LOG_LINE = /^\[Courier:pathao\] [a-z_]+ (\d{3}|ERR) \d+ms shipment=[^\s]+( code=[A-Z_]+)?( attempt=\d+)?$/;
const fx = (name) => loadFixture(name);

function fakeRedis(clock) {
  const store = new Map();
  const live = (key) => {
    const e = store.get(key);
    if (!e) return null;
    if (e.expiresAt !== null && e.expiresAt <= clock.t) {
      store.delete(key);
      return null;
    }
    return e;
  };
  return {
    store,
    async get(key) {
      const e = live(key);
      return e ? e.value : null;
    },
    async set(key, value, ...args) {
      let nx = false;
      let ttl = null;
      for (let i = 0; i < args.length; i += 1) {
        const a = String(args[i]).toUpperCase();
        if (a === "NX") nx = true;
        if (a === "PX") ttl = Number(args[(i += 1)]);
        if (a === "EX") ttl = Number(args[(i += 1)]) * 1000;
      }
      if (nx && live(key)) return null;
      store.set(key, { value: String(value), expiresAt: ttl === null ? null : clock.t + ttl });
      return "OK";
    },
    async del(key) {
      return store.delete(key) ? 1 : 0;
    },
  };
}

let clock;
let redis;
let pauseStore;
let sleep;
let tokenManager;
let logs;

const CTX = { tenantId: "tenant-1", environment: "sandbox", credentials: TEST_CREDS };
const HASH = credHash(CTX);
const SCOPE = pauseScope(CTX);

function fakeTokenManager(tokens = [TOKEN, TOKEN_2]) {
  let i = 0;
  return {
    getAccessToken: jest.fn(async () => tokens[Math.min(i, tokens.length - 1)]),
    invalidate: jest.fn(async () => {
      i += 1;
    }),
    forget: jest.fn(async () => {}),
  };
}

function build(extra = {}) {
  return createPathaoClient({
    environment: "sandbox",
    credentials: TEST_CREDS,
    tenantId: "tenant-1",
    shipmentId: "ship1",
    tokenManager,
    pauseStore,
    rateLimiter: { acquire: async () => {} },
    now: () => clock.t,
    sleep,
    random: () => 0,
    ...extra,
  });
}

// Counts requests that actually reached nock and records their headers and body.
function counted(status, body, headers) {
  const seen = [];
  const reply = function (uri, reqBody) {
    seen.push({ uri, headers: this.req.headers, body: reqBody });
    return [status, body, headers];
  };
  return { seen, reply };
}

// Network errors come from a spy on axios.request, not nock's replyWithError: under nock 14 +
// Node 24 that one can emit a second, unhandled socket error and crash the jest worker. The fake
// error carries the request config (bearer header, body) and a message with secrets, like a real
// AxiosError, so the tests prove only err.code is read.
function failRequests(n, code, message = "socket error") {
  const real = axios.request;
  let left = n;
  return jest.spyOn(axios, "request").mockImplementation((cfg) => {
    if (left <= 0) return real.call(axios, cfg);
    left -= 1;
    const err = new Error(message);
    err.code = code;
    err.config = cfg;
    err.request = { headers: cfg.headers };
    return Promise.reject(err);
  });
}

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected the call to reject");
}

function allLogged() {
  return logs.map((args) => args.join(" ")).join("\n");
}

beforeEach(() => {
  process.env.PATHAO_SANDBOX_BASE_URL = TEST_BASE_URL;
  delete process.env.PATHAO_LIVE_BASE_URL;
  clock = { t: Date.parse("2026-12-26T10:00:00Z") };
  redis = fakeRedis(clock);
  pauseStore = createPauseStore({ redis, now: () => clock.t });
  sleep = jest.fn(async () => {});
  tokenManager = fakeTokenManager();
  logs = [];
  for (const m of ["log", "warn", "error", "info", "debug"]) {
    jest.spyOn(console, m).mockImplementation((...args) => logs.push(args));
  }
});

afterEach(() => {
  // Every console argument is a string, every line has the fixed format, and no secret leaks.
  for (const args of logs) {
    for (const a of args) expect(typeof a).toBe("string");
    if (args[0].startsWith("[Courier:pathao] ")) expect(args.join(" ")).toMatch(LOG_LINE);
  }
  const text = allLogged();
  for (const s of SECRETS) expect(text).not.toContain(s);
  jest.restoreAllMocks();
  nock.cleanAll();
  delete process.env.PATHAO_SANDBOX_BASE_URL;
  delete process.env.PATHAO_LIVE_BASE_URL;
});

function expectNoSecrets(value) {
  const text = JSON.stringify(value, Object.getOwnPropertyNames(value || {})) + String(value && value.stack);
  for (const s of SECRETS) expect(text).not.toContain(s);
}

describe("construction", () => {
  it("throws COURIER_NOT_CONFIGURED when a credential is missing", () => {
    for (const key of ["clientId", "clientSecret", "username", "password"]) {
      const err = (() => {
        try {
          build({ credentials: { ...TEST_CREDS, [key]: "" } });
        } catch (e) {
          return e;
        }
        return null;
      })();
      expect(err).not.toBeNull();
      expect(err.code).toBe("COURIER_NOT_CONFIGURED");
      expect(err.statusCode).toBe(422);
      expectNoSecrets(err);
    }
    expect(() => build({ credentials: undefined })).toThrow(expect.objectContaining({ code: "COURIER_NOT_CONFIGURED" }));
  });

  it("throws COURIER_NOT_CONFIGURED for an environment outside sandbox/live", () => {
    for (const environment of ["staging", "", undefined, "LIVE"]) {
      expect(() => build({ environment })).toThrow(expect.objectContaining({ code: "COURIER_NOT_CONFIGURED" }));
    }
  });

  it("needs a token manager", () => {
    expect(() => build({ tokenManager: undefined })).toThrow(/tokenManager/);
  });

  it("has the S4 base URLs and timeouts (issue-token below the 5 s token wait)", () => {
    expect(PATHAO_BASE_URLS).toEqual({
      live: "https://api-hermes.pathao.com",
      sandbox: "https://courier-api-sandbox.pathao.com",
    });
    expect(DEFAULT_TIMEOUTS.token).toBe(4000);
    expect(DEFAULT_TIMEOUTS.token).toBeLessThan(5000);
  });
});

describe("base URL", () => {
  it("uses the S4 live default when no env override is set", async () => {
    nock(PATHAO_BASE_URLS.live).get(`${P}/city-list`).reply(200, fx("cities").body);
    const res = await build({ environment: "live" }).cities();
    expect(res.ok).toBe(true);
  });

  it("uses the S4 sandbox default when no env override is set", async () => {
    delete process.env.PATHAO_SANDBOX_BASE_URL;
    nock(PATHAO_BASE_URLS.sandbox).get(`${P}/city-list`).reply(200, fx("cities").body);
    expect((await build().cities()).ok).toBe(true);
  });

  it("lets the platform env var override the live URL (trailing slash trimmed)", async () => {
    process.env.PATHAO_LIVE_BASE_URL = "https://live.override.example/";
    nock("https://live.override.example").get(`${P}/city-list`).reply(200, fx("cities").body);
    expect((await build({ environment: "live" }).cities()).ok).toBe(true);
  });
});

describe("headers and success", () => {
  it("sends the bearer token from the token manager with JSON headers", async () => {
    const c = counted(200, fx("create-order").body);
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(c.reply);
    const res = await build().createOrder(fx("create-order").request);
    expect(res.ok).toBe(true);
    expect(res.uncertain).toBe(false);
    expect(res.data.consignment_id).toBeTruthy();
    expect(c.seen).toHaveLength(1);
    expect(c.seen[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(c.seen[0].headers["content-type"]).toMatch(/application\/json/);
    expect(c.seen[0].headers.accept).toMatch(/application\/json/);
    expect(c.seen[0].body).toEqual(fx("create-order").request);
    expect(tokenManager.getAccessToken).toHaveBeenCalledWith({
      tenantId: "tenant-1",
      environment: "sandbox",
      credentials: TEST_CREDS,
    });
    expect(logs).toEqual([[expect.stringMatching(/^\[Courier:pathao\] create_order 200 \d+ms shipment=ship1$/)]]);
    expectNoSecrets(res);
  });

  it("logs shipment=- when no shipment is given", async () => {
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, fx("cities").body);
    await build({ shipmentId: undefined }).cities();
    expect(logs[0][0]).toMatch(/shipment=-$/);
  });

  it("hits every documented path", async () => {
    const scope = nock(TEST_BASE_URL)
      .get(`${P}/stores`)
      .query({ page: "2" })
      .reply(200, fx("stores").body)
      .get(`${P}/stores`)
      .query({ page: "1" })
      .reply(200, fx("stores").body)
      .post(`${P}/stores`, { name: "Shop" })
      .reply(200, { type: "success", code: 200, message: "ok", data: { store_name: "Shop" } })
      .get(`${P}/city-list`)
      .reply(200, fx("cities").body)
      .get(`${P}/cities/1/zone-list`)
      .reply(200, fx("zones").body)
      .get(`${P}/zones/298/area-list`)
      .reply(200, fx("areas").body)
      .post(`${P}/merchant/price-plan`, { store_id: 1 })
      .reply(200, fx("price-plan").body)
      .get(`${P}/orders/DL0000000001/info`)
      .reply(200, fx("order-info").body);
    const client = build();
    const results = [
      await client.listStores({ page: 2 }),
      await client.listStores(),
      await client.createStore({ name: "Shop" }),
      await client.cities(),
      await client.zones(1),
      await client.areas(298),
      await client.pricePlan({ store_id: 1 }),
      await client.orderInfo("DL0000000001"),
    ];
    expect(results.every((r) => r.ok)).toBe(true);
    expect(scope.isDone()).toBe(true);
    const ops = logs.map((a) => a[0].split(" ")[1]);
    expect(ops).toEqual([
      "list_stores",
      "list_stores",
      "create_store",
      "city_list",
      "zone_list",
      "area_list",
      "price_plan",
      "order_info",
    ]);
  });

  it("accepts word/dash consignment ids and positive integer city and zone ids (numbers or digit strings)", async () => {
    const scope = nock(TEST_BASE_URL)
      .get(`${P}/orders/DL-2024_abc/info`)
      .reply(200, fx("order-info").body)
      .get(`${P}/orders/123/info`)
      .reply(200, fx("order-info").body)
      .get(`${P}/cities/7/zone-list`)
      .reply(200, fx("zones").body)
      .get(`${P}/zones/298/area-list`)
      .reply(200, fx("areas").body);
    const client = build();
    expect((await client.orderInfo("DL-2024_abc")).ok).toBe(true);
    expect((await client.orderInfo(123)).ok).toBe(true);
    expect((await client.zones("7")).ok).toBe(true);
    expect((await client.areas(298)).ok).toBe(true);
    expect(scope.isDone()).toBe(true);
  });

  it("rejects an unsafe or empty consignment id before any HTTP call", async () => {
    const bad = ["", null, undefined, "..", "../stores", "DL1/../../x", "DL 1", "a?b=1", "c#d", "%2e%2e", "DL1\n", {}];
    for (const cid of bad) {
      const err = await rejection(build().orderInfo(cid));
      expect(err.code).toBe("COURIER_VALIDATION_FAILED");
    }
    expect(tokenManager.getAccessToken).not.toHaveBeenCalled();
  });

  it("rejects a city or zone id that is not a positive integer before any HTTP call", async () => {
    const bad = [0, -1, 1.5, NaN, Infinity, "", " ", "1.0", "-3", "0x10", "1e3", "..", "a/b", "7/../x", null, undefined, [], {}, Number.MAX_SAFE_INTEGER + 2];
    for (const id of bad) {
      expect((await rejection(build().zones(id))).code).toBe("COURIER_VALIDATION_FAILED");
      expect((await rejection(build().areas(id))).code).toBe("COURIER_VALIDATION_FAILED");
    }
    expect(tokenManager.getAccessToken).not.toHaveBeenCalled();
  });

  it("returns a 403 as an envelope (no throw, no retry)", async () => {
    const c = counted(403, { message: "Forbidden" });
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).times(3).reply(c.reply);
    const res = await build().listStores();
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("COURIER_ACCOUNT_RESTRICTED");
    expect(c.seen).toHaveLength(1);
  });

  it("returns a 422 on create with the field errors", async () => {
    nock(TEST_BASE_URL)
      .post(`${P}/orders`)
      .reply(422, { message: "Invalid", errors: { recipient_phone: ["bad"] } });
    const res = await build().createOrder({});
    expect(res.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(res.error.fields).toEqual({ recipient_phone: ["bad"] });
    expect(res.uncertain).toBe(false);
  });
});

describe("issue token", () => {
  it("posts the password grant without a bearer header and never logs the body", async () => {
    const c = counted(200, fx("token").body);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(c.reply);
    const res = await issueToken({ grant: "password", environment: "sandbox", credentials: TEST_CREDS });
    expect(res.ok).toBe(true);
    expect(res.data.access_token).toBe("access-token-test-0000");
    expect(res.data.refresh_token).toBe("refresh-token-test-0000");
    expect(c.seen[0].headers.authorization).toBeUndefined();
    expect(c.seen[0].body).toEqual({
      client_id: TEST_CREDS.clientId,
      client_secret: TEST_CREDS.clientSecret,
      grant_type: "password",
      username: TEST_CREDS.username,
      password: TEST_CREDS.password,
    });
    expect(logs).toEqual([[expect.stringMatching(/^\[Courier:pathao\] issue_token 200 \d+ms shipment=-$/)]]);
    expect(allLogged()).not.toContain(TEST_CREDS.username);
  });

  it("posts the refresh grant with only the refresh token", async () => {
    const c = counted(200, fx("token").body);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(c.reply);
    await issueToken({
      grant: "refresh_token",
      environment: "sandbox",
      credentials: TEST_CREDS,
      refreshToken: "REFRESH-old-999",
    });
    expect(c.seen[0].body).toEqual({
      client_id: TEST_CREDS.clientId,
      client_secret: TEST_CREDS.clientSecret,
      grant_type: "refresh_token",
      refresh_token: "REFRESH-old-999",
    });
  });

  it("returns COURIER_TOKEN_FAILED with a fixed message on 401 (Pathao's text is not echoed)", async () => {
    nock(TEST_BASE_URL)
      .post(`${P}/issue-token`)
      .reply(401, { message: `bad secret ${TEST_CREDS.clientSecret}` });
    const res = await issueToken({ grant: "password", environment: "sandbox", credentials: TEST_CREDS });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("COURIER_TOKEN_FAILED");
    expect(res.httpStatus).toBe(401);
    expectNoSecrets(res);
    expect(logs[0][0]).toMatch(/issue_token 401 \d+ms shipment=- code=COURIER_TOKEN_FAILED$/);
  });

  it("turns a network error into COURIER_UNAVAILABLE with the issue_token operation", async () => {
    failRequests(1, "ECONNRESET", TEST_CREDS.password);
    const res = await issueToken({ grant: "password", environment: "sandbox", credentials: TEST_CREDS });
    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBeNull();
    expect(res.error.code).toBe("COURIER_UNAVAILABLE");
    expect(res.error.providerCode).toBe("ECONNRESET");
    expect(res.uncertain).toBe(false);
    expectNoSecrets(res);
    expect(logs[0][0]).toMatch(/issue_token ERR \d+ms shipment=- code=COURIER_UNAVAILABLE$/);
  });

  it("times out (one attempt) and reports COURIER_UNAVAILABLE", async () => {
    const c = counted(200, fx("token").body);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).delay(200).times(2).reply(c.reply);
    const res = await issueToken({ grant: "password", environment: "sandbox", credentials: TEST_CREDS, timeoutMs: 30 });
    expect(res.error.code).toBe("COURIER_UNAVAILABLE");
    expect(nock.pendingMocks()).toHaveLength(1);
  });

  it("refuses an unknown environment or grant without calling Pathao", async () => {
    let err = await rejection(issueToken({ grant: "password", environment: "prod", credentials: TEST_CREDS }));
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
    err = await rejection(issueToken({ grant: "client_credentials", environment: "sandbox", credentials: TEST_CREDS }));
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
    err = await rejection(issueToken({ grant: "refresh_token", environment: "sandbox", credentials: TEST_CREDS }));
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
    err = await rejection(issueToken({ grant: "password", environment: "sandbox", credentials: { clientId: "x" } }));
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
    const noPassword = { ...TEST_CREDS, password: "" };
    err = await rejection(issueToken({ grant: "password", environment: "sandbox", credentials: noPassword }));
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
    err = await rejection(issueToken());
    expect(err.code).toBe("COURIER_NOT_CONFIGURED");
  });

  it("the client exposes no token calls: tokens come only from the token manager", () => {
    const client = build();
    expect(client.issueToken).toBeUndefined();
    expect(client.refreshToken).toBeUndefined();
    for (const [key, value] of Object.entries(client)) {
      expect(key).not.toMatch(/token/i);
      if (typeof value === "function") expect(value.toString()).not.toMatch(/issueToken|refresh_token/);
    }
  });

  it("refresh grant sends the refresh token", async () => {
    const b = counted(200, fx("token").body);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(b.reply);
    const res = await issueToken({ grant: "refresh_token", environment: "sandbox", credentials: TEST_CREDS, refreshToken: "REFRESH-old-999", shipmentId: "ship1" });
    expect(res.ok).toBe(true);
    expect(b.seen[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "REFRESH-old-999" });
    expect(logs.every((l) => /shipment=ship1$/.test(l[0]))).toBe(true);
  });

  it("clamps the issue-token timeout to 4500 ms and defaults a bad one to 4000 ms", async () => {
    const seen = [];
    jest.spyOn(axios, "request").mockImplementation((cfg) => {
      seen.push(cfg.timeout);
      return Promise.resolve({ status: 200, headers: {}, data: fx("token").body });
    });
    const cases = [[undefined, 4000], [30, 30], [4500, 4500], [9000, 4500], [Infinity, 4000], [-5, 4000], [0, 4000], [NaN, 4000], ["2000", 4000]];
    for (const [timeoutMs] of cases) {
      await issueToken({ grant: "password", environment: "sandbox", credentials: TEST_CREDS, timeoutMs });
    }
    expect(seen).toEqual(cases.map(([, want]) => want));
    expect(MAX_TOKEN_TIMEOUT_MS).toBe(4500);
    expect(MAX_TOKEN_TIMEOUT_MS).toBeLessThan(5000);
  });
});

describe("401 handling", () => {
  it("invalidates the token and repeats a read once with the new token", async () => {
    const first = counted(401, { message: "Unauthenticated." });
    const second = counted(200, fx("stores").body);
    nock(TEST_BASE_URL).get(`${P}/stores`).query(true).reply(first.reply).get(`${P}/stores`).query(true).reply(second.reply);
    const res = await build().listStores();
    expect(res.ok).toBe(true);
    expect(tokenManager.invalidate).toHaveBeenCalledTimes(1);
    expect(tokenManager.invalidate).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "tenant-1" }));
    expect(first.seen[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(second.seen[0].headers.authorization).toBe(`Bearer ${TOKEN_2}`);
    expect(sleep).not.toHaveBeenCalled();
    expect(logs.map((l) => l[0])).toEqual([
      expect.stringMatching(/list_stores 401 \d+ms shipment=ship1 code=COURIER_AUTH_FAILED$/),
      expect.stringMatching(/list_stores 200 \d+ms shipment=ship1 attempt=2$/),
    ]);
  });

  it("repeats a create once after a 401 (A-P4: refused before processing)", async () => {
    nock(TEST_BASE_URL)
      .post(`${P}/orders`)
      .reply(401, {})
      .post(`${P}/orders`)
      .reply(200, fx("create-order").body);
    const res = await build().createOrder(fx("create-order").request);
    expect(res.ok).toBe(true);
    expect(tokenManager.invalidate).toHaveBeenCalledTimes(1);
  });

  it("throws COURIER_AUTH_FAILED on a second 401, after exactly two requests", async () => {
    const c = counted(401, { message: "Unauthenticated." });
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).times(4).reply(c.reply);
    const err = await rejection(build().orderInfo("DL1"));
    expect(err.code).toBe("COURIER_AUTH_FAILED");
    expect(err.statusCode).toBe(502);
    expect(c.seen).toHaveLength(2);
    expect(tokenManager.invalidate).toHaveBeenCalledTimes(1);
    expectNoSecrets(err);
  });

  it("a second 401 on a data call pauses the credential for 10 minutes, then the next call is refused before HTTP", async () => {
    const c = counted(401, { message: "Unauthenticated." });
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).times(6).reply(c.reply);
    const first = await rejection(build().orderInfo("DL1"));
    expect(first.code).toBe("COURIER_AUTH_FAILED");
    expect(c.seen).toHaveLength(2);
    const pause = await pauseStore.getKeyPause("pathao", SCOPE);
    expect(pause).toMatchObject({ reason: "auth" });
    expect(pause.until.getTime()).toBe(clock.t + 10 * 60 * 1000);

    const again = await rejection(build().orderInfo("DL1"));
    expect(again.code).toBe("COURIER_AUTH_FAILED");
    expect(c.seen).toHaveLength(2);
    expect(tokenManager.getAccessToken).toHaveBeenCalledTimes(2);

    // Ten minutes later the pause is over and Pathao is asked again.
    clock.t += 10 * 60 * 1000 + 1;
    await rejection(build().orderInfo("DL1"));
    expect(c.seen).toHaveLength(4);
  });

  it("forget(tenantId, hash, ctx) clears the repeated-401 pause", async () => {
    const real = createTokenManager({ redis, issue: issueToken, pauseStore, now: () => clock.t, sleep });
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).times(2).reply(401, {});
    await rejection(build().orderInfo("DL1"));
    expect(await pauseStore.getKeyPause("pathao", SCOPE)).toMatchObject({ reason: "auth" });
    await real.forget("tenant-1", HASH, CTX);
    expect(await pauseStore.getKeyPause("pathao", SCOPE)).toBeNull();
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).reply(200, { type: "success", code: 200, data: { order_status_slug: "Pending" } });
    expect((await build().orderInfo("DL1")).ok).toBe(true);
  });

  it("with the real token manager, bad credentials give COURIER_AUTH_FAILED (never TOKEN_FAILED)", async () => {
    tokenManager = createTokenManager({ redis, issue: issueToken, pauseStore, now: () => clock.t, sleep });
    const tok = counted(401, { message: "invalid_client" });
    nock(TEST_BASE_URL).post(`${P}/issue-token`).times(3).reply(tok.reply);
    const err = await rejection(build().listStores());
    expect(err.code).toBe("COURIER_AUTH_FAILED");
    expect(err.code).not.toBe("COURIER_TOKEN_FAILED");
    expect(tok.seen).toHaveLength(1);
    expectNoSecrets(err);
    // Credentials now paused: the next call is refused before any HTTP.
    const again = await rejection(build().listStores());
    expect(again.code).toBe("COURIER_AUTH_FAILED");
    expect(tok.seen).toHaveLength(1);
  });

  it("with the real token manager, a call issues a token and sends it", async () => {
    tokenManager = createTokenManager({ redis, issue: issueToken, pauseStore, now: () => clock.t, sleep });
    const data = counted(200, fx("stores").body);
    nock(TEST_BASE_URL).post(`${P}/issue-token`).reply(200, fx("token").body).get(`${P}/stores`).query(true).reply(data.reply);
    expect((await build().listStores()).ok).toBe(true);
    expect(data.seen[0].headers.authorization).toBe("Bearer access-token-test-0000");
  });

  it("passes a token manager error through without calling Pathao", async () => {
    tokenManager.getAccessToken = jest.fn(async () => {
      const { customError } = require("../../src/lib/CustomError");
      throw new customError("Pathao could not issue a login token. Try again later.", 502, "COURIER_UNAVAILABLE");
    });
    const err = await rejection(build().cities());
    expect(err.code).toBe("COURIER_UNAVAILABLE");
  });
});

describe("pause and rate limit", () => {
  it("429 stores a lockout pause (Retry-After) and the next call is refused before HTTP", async () => {
    const c = counted(429, { message: "Too Many Attempts." }, { "Retry-After": "120" });
    nock(TEST_BASE_URL).get(`${P}/city-list`).times(3).reply(c.reply);
    const client = build();
    const err = await rejection(client.cities());
    expect(err.code).toBe("COURIER_RATE_LIMITED");
    expect(err.statusCode).toBe(503);
    expect(err.data).toEqual({ retryAt: new Date(clock.t + 120000).toISOString() });
    expect(c.seen).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    const pause = await pauseStore.getKeyPause("pathao", SCOPE);
    expect(pause).toEqual({ reason: "lockout", until: new Date(clock.t + 120000) });

    const before = tokenManager.getAccessToken.mock.calls.length;
    const next = await rejection(client.createOrder({}));
    expect(next.code).toBe("COURIER_RATE_LIMITED");
    expect(next.data.retryAt).toBe(new Date(clock.t + 120000).toISOString());
    expect(c.seen).toHaveLength(1);
    expect(tokenManager.getAccessToken.mock.calls.length).toBe(before);

    // Once the pause is over, calls go through again.
    clock.t += 121000;
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(200, fx("create-order").body);
    expect((await client.createOrder({})).ok).toBe(true);
  });

  it("429 without Retry-After pauses for 60 s", async () => {
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(429, {});
    await rejection(build().createOrder({}));
    expect((await pauseStore.getKeyPause("pathao", SCOPE)).until).toEqual(new Date(clock.t + 60000));
  });

  it("an auth pause gives COURIER_AUTH_FAILED before HTTP", async () => {
    await pauseStore.setKeyPause("pathao", SCOPE, { reason: "auth", until: clock.t + 3600000 });
    const err = await rejection(build().listStores());
    expect(err.code).toBe("COURIER_AUTH_FAILED");
    expect(tokenManager.getAccessToken).not.toHaveBeenCalled();
  });

  it("acquires the rate limiter with the credential hash, and a local limit propagates", async () => {
    const acquire = jest.fn(async () => {});
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, fx("cities").body);
    await build({ rateLimiter: { acquire } }).cities();
    expect(acquire).toHaveBeenCalledWith(HASH);

    const { customError } = require("../../src/lib/CustomError");
    const limited = {
      acquire: jest.fn(async () => {
        throw new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL");
      }),
    };
    const err = await rejection(build({ rateLimiter: limited }).cities());
    expect(err.code).toBe("RATE_LIMITED_LOCAL");
    expect(tokenManager.getAccessToken).toHaveBeenCalledTimes(1);
  });

  it("ignores a pause whose time is already over", async () => {
    const stale = { getKeyPause: async () => ({ reason: "lockout", until: new Date(clock.t - 1) }), setKeyPause: jest.fn() };
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, fx("cities").body);
    expect((await build({ pauseStore: stale }).cities()).ok).toBe(true);
  });

  it("works with the default (no-op) rate limiter", async () => {
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, fx("cities").body);
    expect((await build({ rateLimiter: undefined }).cities()).ok).toBe(true);
  });
});

describe("pause scope and issue-token 429/403 (final review)", () => {
  it("the client checks the same scoped pause as the token manager", async () => {
    expect(SCOPE).toBe(pauseScope({ tenantId: "anything", environment: "sandbox", credentials: TEST_CREDS }));
    await pauseStore.setKeyPause("pathao", HASH, { reason: "auth", until: clock.t + 3600000 });
    nock(TEST_BASE_URL).get(`${P}/city-list`).reply(200, fx("cities").body);
    // A bare credHash pause (what a wrong password used to set) no longer blocks the owner.
    expect((await build().cities()).ok).toBe(true);
  });

  it("a wrong-password tenant pauses only its own credentials, not the owner's", async () => {
    tokenManager = createTokenManager({ redis, issue: issueToken, pauseStore, now: () => clock.t, sleep });
    const wrong = { ...TEST_CREDS, password: "PW-wrong-000" };
    nock(TEST_BASE_URL)
      .post(`${P}/issue-token`, (b) => b.password === wrong.password)
      .reply(401, { message: "invalid_credentials" })
      .post(`${P}/issue-token`, (b) => b.password === TEST_CREDS.password)
      .reply(200, fx("token").body)
      .get(`${P}/city-list`)
      .reply(200, fx("cities").body);
    const err = await rejection(build({ tenantId: "tenant-other", credentials: wrong }).cities());
    expect(err.code).toBe("COURIER_AUTH_FAILED");
    expect((await build().cities()).ok).toBe(true);
    const again = await rejection(build({ tenantId: "tenant-other", credentials: wrong }).cities());
    expect(again.code).toBe("COURIER_AUTH_FAILED");
  });

  it("a restricted pause gives COURIER_ACCOUNT_RESTRICTED before HTTP", async () => {
    await pauseStore.setKeyPause("pathao", SCOPE, { reason: "restricted", until: clock.t + 600000 });
    const err = await rejection(build().cities());
    expect(err).toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED", statusCode: 403 });
    expect(tokenManager.getAccessToken).not.toHaveBeenCalled();
  });

  it("issue-token 429 through the real token manager pauses and refuses later calls before HTTP", async () => {
    tokenManager = createTokenManager({ redis, issue: issueToken, pauseStore, now: () => clock.t, sleep });
    const tok = counted(429, { message: "Too Many Attempts." }, { "Retry-After": "30" });
    nock(TEST_BASE_URL).post(`${P}/issue-token`).times(3).reply(tok.reply);
    const err = await rejection(build().cities());
    expect(err).toMatchObject({ code: "COURIER_RATE_LIMITED", data: { retryAt: new Date(clock.t + 30000).toISOString() } });
    const again = await rejection(build().cities());
    expect(again.code).toBe("COURIER_RATE_LIMITED");
    expect(tok.seen).toHaveLength(1);
  });

  it("issue-token 403 through the real token manager gives COURIER_ACCOUNT_RESTRICTED", async () => {
    tokenManager = createTokenManager({ redis, issue: issueToken, pauseStore, now: () => clock.t, sleep });
    const tok = counted(403, { message: "Forbidden" });
    nock(TEST_BASE_URL).post(`${P}/issue-token`).times(3).reply(tok.reply);
    expect((await rejection(build().cities())).code).toBe("COURIER_ACCOUNT_RESTRICTED");
    expect((await rejection(build().cities())).code).toBe("COURIER_ACCOUNT_RESTRICTED");
    expect(tok.seen).toHaveLength(1);
  });
});

describe("writes", () => {
  it("a create timeout is uncertain and only one request is made", async () => {
    const c = counted(200, fx("create-order").body);
    nock(TEST_BASE_URL).post(`${P}/orders`).delay(200).times(2).reply(c.reply);
    const res = await build({ timeouts: { read: 30, write: 30, bulk: 30, token: 30 } }).createOrder({});
    expect(res.ok).toBe(false);
    expect(res.uncertain).toBe(true);
    expect(res.error.code).toBe("COURIER_UNAVAILABLE");
    expect(res.httpStatus).toBeNull();
    // The second interceptor is still pending: exactly one request reached Pathao.
    expect(nock.pendingMocks()).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(logs[0][0]).toMatch(/create_order ERR \d+ms shipment=ship1 code=COURIER_UNAVAILABLE$/);
  });

  it("a 5xx on create is uncertain and not retried", async () => {
    const c = counted(503, "<html>down</html>");
    nock(TEST_BASE_URL).post(`${P}/orders`).times(3).reply(c.reply);
    const res = await build().createOrder({});
    expect(res.uncertain).toBe(true);
    expect(c.seen).toHaveLength(1);
  });

  it("createOrdersBulk rejects 0, 51 or a non-array before calling Pathao", async () => {
    const one = fx("create-order").request;
    for (const items of [[], Array(51).fill(one), null, "x"]) {
      const err = await rejection(build().createOrdersBulk(items));
      expect(err.code).toBe("COURIER_VALIDATION_FAILED");
      expect(err.statusCode).toBe(422);
    }
    expect(tokenManager.getAccessToken).not.toHaveBeenCalled();
  });

  it("createOrdersBulk sends 50 items as {orders} and accepts the 202", async () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ ...fx("create-order").request, merchant_order_id: `ORD-${i}` }));
    const c = counted(202, fx("bulk.202").body);
    nock(TEST_BASE_URL).post(`${P}/orders/bulk`).reply(c.reply);
    const res = await build().createOrdersBulk(items);
    expect(res.ok).toBe(true);
    expect(res.httpStatus).toBe(202);
    expect(c.seen[0].body).toEqual({ orders: items });
    expect(logs[0][0]).toMatch(/bulk_order 202 /);
  });

  it("a bulk timeout is uncertain and not retried", async () => {
    nock(TEST_BASE_URL).post(`${P}/orders/bulk`).delay(200).times(2).reply(202, fx("bulk.202").body);
    const res = await build({ timeouts: { read: 30, write: 30, bulk: 30, token: 30 } }).createOrdersBulk([{}]);
    expect(res.uncertain).toBe(true);
    expect(nock.pendingMocks()).toHaveLength(1);
  });
});

describe("read retries", () => {
  it("retries a read 3 times on 503 and returns the failure (not uncertain)", async () => {
    const c = counted(503, { message: "Service Unavailable" });
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).times(4).reply(c.reply);
    const res = await build().orderInfo("DL1");
    expect(c.seen).toHaveLength(3);
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("COURIER_UNAVAILABLE");
    expect(res.uncertain).toBe(false);
    expect(sleep.mock.calls).toEqual([[500], [1000]]);
    expect(logs.map((l) => l[0])).toEqual([
      expect.stringMatching(/order_info 503 \d+ms shipment=ship1 code=COURIER_UNAVAILABLE$/),
      expect.stringMatching(/order_info 503 \d+ms shipment=ship1 code=COURIER_UNAVAILABLE attempt=2$/),
      expect.stringMatching(/order_info 503 \d+ms shipment=ship1 code=COURIER_UNAVAILABLE attempt=3$/),
    ]);
  });

  it("a read retried 3 times on 503 takes one rate-limit slot", async () => {
    const rateLimiter = { acquire: jest.fn(async () => {}) };
    nock(TEST_BASE_URL).get(`${P}/orders/DL1/info`).times(3).reply(503, {});
    await build({ rateLimiter }).orderInfo("DL1");
    expect(rateLimiter.acquire).toHaveBeenCalledTimes(1);
    expect(rateLimiter.acquire).toHaveBeenCalledWith(HASH);
  });

  it("succeeds when a retry answers 200", async () => {
    nock(TEST_BASE_URL)
      .get(`${P}/city-list`)
      .reply(502, {})
      .get(`${P}/city-list`)
      .reply(200, fx("cities").body);
    const res = await build().cities();
    expect(res.ok).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("retries a read after a network error and honours Retry-After (capped at 10 s)", async () => {
    failRequests(1, "ECONNRESET");
    nock(TEST_BASE_URL)
      .get(`${P}/stores`).query(true)
      .reply(503, {}, { "Retry-After": "3" })
      .get(`${P}/stores`).query(true)
      .reply(200, fx("stores").body);
    expect((await build().listStores()).ok).toBe(true);
    expect(sleep.mock.calls).toEqual([[500], [3000]]);

    nock(TEST_BASE_URL)
      .get(`${P}/stores`).query(true)
      .reply(503, {}, { "Retry-After": "600" })
      .get(`${P}/stores`).query(true)
      .reply(200, fx("stores").body);
    sleep.mockClear();
    await build().listStores();
    expect(sleep.mock.calls).toEqual([[10000]]);
  });

  it("reads Retry-After as an HTTP date", async () => {
    const at = new Date(clock.t + 2000).toUTCString();
    nock(TEST_BASE_URL)
      .get(`${P}/stores`).query(true)
      .reply(503, {}, { "Retry-After": at })
      .get(`${P}/stores`).query(true)
      .reply(200, fx("stores").body);
    await build().listStores();
    expect(sleep.mock.calls).toEqual([[2000]]);
  });

  it("falls back to backoff on an unusable Retry-After", async () => {
    nock(TEST_BASE_URL)
      .get(`${P}/stores`).query(true)
      .reply(503, {}, { "Retry-After": "soon" })
      .get(`${P}/stores`).query(true)
      .reply(200, fx("stores").body);
    await build().listStores();
    expect(sleep.mock.calls).toEqual([[500]]);
  });

  it("a read timeout is retried and never uncertain", async () => {
    nock(TEST_BASE_URL)
      .get(`${P}/city-list`)
      .delay(200)
      .reply(200, fx("cities").body)
      .get(`${P}/city-list`)
      .reply(200, fx("cities").body);
    const res = await build({ timeouts: { read: 30, write: 30, bulk: 30, token: 30 } }).cities();
    expect(res.ok).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("takes the read timeout from COURIER_HTTP_READ_TIMEOUT_MS when none is injected", async () => {
    process.env.COURIER_HTTP_READ_TIMEOUT_MS = "30";
    try {
      const c = counted(200, fx("cities").body);
      nock(TEST_BASE_URL).get(`${P}/city-list`).delay(200).times(3).reply(c.reply);
      const res = await build({ timeouts: undefined }).cities();
      expect(res.error.code).toBe("COURIER_UNAVAILABLE");
      expect(res.error.providerCode).toBe("ECONNABORTED");
    } finally {
      delete process.env.COURIER_HTTP_READ_TIMEOUT_MS;
    }
  });

  it.each([["-30"], ["abc"], ["0"], [""], ["  "]])("ignores COURIER_HTTP_READ_TIMEOUT_MS=%j and uses the default", async (value) => {
    process.env.COURIER_HTTP_READ_TIMEOUT_MS = value;
    const seen = [];
    jest.spyOn(axios, "request").mockImplementation((cfg) => {
      seen.push(cfg.timeout);
      return Promise.resolve({ status: 200, headers: {}, data: fx("cities").body });
    });
    try {
      expect((await build({ timeouts: undefined }).cities()).ok).toBe(true);
      expect(seen).toEqual([DEFAULT_TIMEOUTS.read]);
    } finally {
      delete process.env.COURIER_HTTP_READ_TIMEOUT_MS;
    }
  });

  it("does not retry a 404 or a 422", async () => {
    const c = counted(404, { message: "Not found" });
    nock(TEST_BASE_URL).get(`${P}/orders/X/info`).times(3).reply(c.reply);
    const res = await build().orderInfo("X");
    expect(res.error.code).toBe("COURIER_NOT_FOUND");
    expect(c.seen).toHaveLength(1);

    nock(TEST_BASE_URL).post(`${P}/merchant/price-plan`).reply(422, { message: "bad", errors: { store_id: ["x"] } });
    const pp = await build().pricePlan({});
    expect(pp.error.code).toBe("COURIER_VALIDATION_FAILED");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("the price plan (a quote) is retried like a read", async () => {
    const c = counted(503, {});
    nock(TEST_BASE_URL).post(`${P}/merchant/price-plan`).times(3).reply(c.reply);
    const res = await build().pricePlan({ store_id: 1 });
    expect(c.seen).toHaveLength(3);
    expect(res.uncertain).toBe(false);
  });
});

describe("no leaks", () => {
  it("errors and envelopes never carry the token, credentials or axios internals", async () => {
    failRequests(3, "ETIMEDOUT", `Bearer ${TOKEN} ${TEST_CREDS.password}`);
    const res = await build().listStores();
    expectNoSecrets(res);
    expect(Object.keys(res).sort()).toEqual(["data", "error", "httpStatus", "message", "ok", "uncertain"]);
    expect(JSON.stringify(res)).not.toMatch(/config|request|headers/i);
  });
});

describe("upstream error text is scrubbed of credentials", () => {
  const REFRESH = "REFRESH-old-999";
  const echo = () => `bad Bearer ${TOKEN} ${REFRESH} ${TEST_CREDS.clientId} ${TEST_CREDS.clientSecret} ` +
    `${TEST_CREDS.username} ${TEST_CREDS.password}`;
  const withRefresh = () => {
    tokenManager = { ...fakeTokenManager(), secretsFor: jest.fn(async () => [TOKEN, REFRESH]) };
  };
  const expectScrubbed = (res) => {
    const text = JSON.stringify(res);
    for (const s of [TOKEN, REFRESH, TEST_CREDS.clientId, TEST_CREDS.clientSecret, TEST_CREDS.username, TEST_CREDS.password]) {
      expect(text).not.toContain(s);
    }
    expect(res.error.message).toContain("[redacted]");
    expect(res.message).toBe(res.error.message);
  };

  it("a 500 on a write: message and error.message hold none of the token or credentials", async () => {
    withRefresh();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(500, { message: echo() });
    const res = await build().createOrder({ merchant_order_id: "X" });
    expect(res.uncertain).toBe(true);
    expectScrubbed(res);
  });

  it("a 422: message and every field message are scrubbed", async () => {
    withRefresh();
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(422, {
      message: echo(), type: "error", code: 422, errors: { recipient_address: [echo(), "too short"] },
    });
    const res = await build().createOrder({ merchant_order_id: "X" });
    expect(res.error.code).toBe("COURIER_VALIDATION_FAILED");
    expectScrubbed(res);
    expect(res.error.fields.recipient_address[0]).toContain("[redacted]");
    expect(res.error.fields.recipient_address[1]).toBe("too short");
  });

  it("works without secretsFor on the token manager (the bearer token is still scrubbed)", async () => {
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(500, { message: `oops ${TOKEN} ${TEST_CREDS.password}` });
    const res = await build().createOrder({ merchant_order_id: "X" });
    expect(res.error.message).toBe("oops [redacted] [redacted]");
  });

  it("caps a long upstream message", async () => {
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(422, { message: "x".repeat(5000), errors: { a: ["y".repeat(5000)] } });
    const res = await build().createOrder({ merchant_order_id: "X" });
    expect(res.error.message.length).toBeLessThanOrEqual(300);
    expect(res.message.length).toBeLessThanOrEqual(300);
    expect(res.error.fields.a[0].length).toBeLessThanOrEqual(300);
  });

  it("leaves an ordinary message alone", async () => {
    nock(TEST_BASE_URL).post(`${P}/orders`).reply(422, { message: "Please fix the given errors", errors: { a: ["short"] } });
    const res = await build().createOrder({ merchant_order_id: "X" });
    expect(res.error.message).toBe("Please fix the given errors");
    expect(res.error.fields).toEqual({ a: ["short"] });
  });
});
