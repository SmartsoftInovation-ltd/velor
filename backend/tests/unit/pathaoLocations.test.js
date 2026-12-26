// Pathao locations (backend-design §4, locations.md): cached city/zone/area lists under platform
// keys (database-design §4), a short Redis lock against stampedes, and matchCity with trim,
// case-fold and the alias table. Redis is an in-memory fake; the client is a stub, so no HTTP.
const nock = require("nock");
const { loadFixture } = require("../fixtures/pathao");
const {
  createLocations,
  matchCity,
  locationKey,
  CITY_ALIASES,
  LOCATION_TTL_MS,
} = require("../../src/service/couriers/providers/pathao/pathaoLocations");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

nock.disableNetConnect();

const ok = (name) => ({ ok: true, httpStatus: 200, data: loadFixture(name).body.data, error: null, uncertain: false });
const fail = (code, httpStatus = 500) => ({ ok: false, httpStatus, data: null, error: { code, message: "x", fields: null, retryable: true }, uncertain: false });

function fakeRedis() {
  const store = new Map();
  return {
    store,
    get: jest.fn(async (key) => (store.has(key) ? store.get(key).value : null)),
    set: jest.fn(async (key, value, ...args) => {
      const nx = args.includes("NX");
      if (nx && store.has(key)) return null;
      const px = args.indexOf("PX");
      store.set(key, { value: String(value), ttl: px >= 0 ? args[px + 1] : null });
      return "OK";
    }),
    del: jest.fn(async (key) => (store.delete(key) ? 1 : 0)),
  };
}

function stubClient(overrides = {}) {
  return {
    cities: jest.fn(async () => ok("cities")),
    zones: jest.fn(async () => ok("zones")),
    areas: jest.fn(async () => ok("areas")),
    ...overrides,
  };
}

let warn;
beforeEach(() => {
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  for (const call of warn.mock.calls) {
    for (const arg of call) expect(typeof arg).toBe("string");
  }
  jest.restoreAllMocks();
});

describe("locationKey", () => {
  it("uses the platform keys of database-design §4", () => {
    expect(locationKey("sandbox", "city")).toBe("p:courier:pathao:loc:sandbox:cities");
    expect(locationKey("live", "zone", 1)).toBe("p:courier:pathao:loc:live:zones:1");
    expect(locationKey("live", "area", 298)).toBe("p:courier:pathao:loc:live:areas:298");
    expect(LOCATION_TTL_MS).toBe(7 * 24 * 3600 * 1000);
  });
});

describe("list", () => {
  it("fetches on a miss, trims names, and caches for 7 days", async () => {
    const redis = fakeRedis();
    const client = stubClient();
    const loc = createLocations({ redis });
    expect(await loc.list("sandbox", "city", null, client)).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(await loc.list("sandbox", "zone", 1, client)).toEqual([{ id: 298, name: "60 feet" }]);
    expect(await loc.list("sandbox", "area", 298, client)).toEqual([
      { id: 37, name: "Bonolota", homeDelivery: true, pickup: true },
    ]);
    expect(client.zones).toHaveBeenCalledWith(1);
    expect(client.areas).toHaveBeenCalledWith(298);
    const saved = redis.store.get("p:courier:pathao:loc:sandbox:cities");
    expect(JSON.parse(saved.value)).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(saved.ttl).toBe(LOCATION_TTL_MS);
    // the lock is released after the fetch
    expect([...redis.store.keys()].some((k) => k.endsWith(":lock"))).toBe(false);
  });

  it("serves a cache hit without calling Pathao", async () => {
    const redis = fakeRedis();
    redis.store.set("p:courier:pathao:loc:live:cities", { value: JSON.stringify([{ id: 9, name: "Sylhet" }]) });
    const client = stubClient();
    expect(await createLocations({ redis }).list("live", "city", null, client)).toEqual([{ id: 9, name: "Sylhet" }]);
    expect(client.cities).not.toHaveBeenCalled();
  });

  it("accepts a parent id given as a digit string", async () => {
    const client = stubClient();
    await createLocations({ redis: fakeRedis() }).list("live", "zone", "12", client);
    expect(client.zones).toHaveBeenCalledWith(12);
  });

  it("concurrent callers in one process share one fetch", async () => {
    const client = stubClient();
    const loc = createLocations({ redis: fakeRedis() });
    const [a, b] = await Promise.all([loc.list("live", "city", null, client), loc.list("live", "city", null, client)]);
    expect(a).toEqual(b);
    expect(client.cities).toHaveBeenCalledTimes(1);
  });

  it("one tenant's coded failure is not shared: a concurrent caller retries with its own client", async () => {
    const { customError } = require("../../src/lib/CustomError");
    const redis = fakeRedis();
    const loc = createLocations({ redis });
    const tenantA = stubClient({
      cities: jest.fn(async () => {
        await new Promise((r) => setImmediate(r));
        throw new customError("Pathao refused the login.", 502, "COURIER_AUTH_FAILED");
      }),
    });
    const tenantB = stubClient();
    const [a, b] = await Promise.allSettled([loc.list("live", "city", null, tenantA), loc.list("live", "city", null, tenantB)]);
    expect(a).toMatchObject({ status: "rejected", reason: { code: "COURIER_AUTH_FAILED" } });
    expect(b).toEqual({ status: "fulfilled", value: [{ id: 1, name: "Dhaka" }] });
    expect(tenantB.cities).toHaveBeenCalledTimes(1);
    expect(redis.store.has("p:courier:pathao:loc:live:cities")).toBe(true);
  });

  it("an uncoded failure of the shared fetch is passed to every waiting caller", async () => {
    const loc = createLocations({ redis: fakeRedis() });
    const broken = stubClient({
      cities: jest.fn(async () => {
        await new Promise((r) => setImmediate(r));
        throw new TypeError("bug");
      }),
    });
    const other = stubClient();
    const [a, b] = await Promise.allSettled([loc.list("live", "city", null, broken), loc.list("live", "city", null, other)]);
    expect(a.status).toBe("rejected");
    expect(b).toMatchObject({ status: "rejected", reason: expect.any(TypeError) });
    expect(other.cities).not.toHaveBeenCalled();
  });

  it("waits for another worker's fetch when the lock is held", async () => {
    const redis = fakeRedis();
    const key = "p:courier:pathao:loc:live:cities";
    redis.store.set(`${key}:lock`, { value: "other" });
    const sleep = jest.fn(async () => {
      if (sleep.mock.calls.length === 2) redis.store.set(key, { value: JSON.stringify([{ id: 2, name: "Chittagong" }]) });
    });
    const client = stubClient();
    expect(await createLocations({ redis, sleep }).list("live", "city", null, client)).toEqual([{ id: 2, name: "Chittagong" }]);
    expect(client.cities).not.toHaveBeenCalled();
  });

  it("fetches itself when the other worker never fills the cache, and leaves its lock alone", async () => {
    const redis = fakeRedis();
    const key = "p:courier:pathao:loc:live:cities";
    redis.store.set(`${key}:lock`, { value: "other" });
    const client = stubClient();
    const loc = createLocations({ redis, sleep: async () => {}, waitMs: 300 });
    expect(await loc.list("live", "city", null, client)).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(client.cities).toHaveBeenCalledTimes(1);
    expect(redis.store.get(`${key}:lock`).value).toBe("other");
  });

  it("a corrupt or non-array cache value is refetched", async () => {
    const redis = fakeRedis();
    redis.store.set("p:courier:pathao:loc:live:cities", { value: "{not json" });
    redis.store.set("p:courier:pathao:loc:live:zones:1", { value: JSON.stringify({ a: 1 }) });
    const client = stubClient();
    const loc = createLocations({ redis });
    await loc.list("live", "city", null, client);
    await loc.list("live", "zone", 1, client);
    expect(client.cities).toHaveBeenCalledTimes(1);
    expect(client.zones).toHaveBeenCalledTimes(1);
  });

  it("Redis down: fetches directly and warns once", async () => {
    const redis = {
      get: jest.fn(async () => { throw new Error("ECONNREFUSED"); }),
      set: jest.fn(async () => { throw new Error("ECONNREFUSED"); }),
      del: jest.fn(async () => { throw new Error("ECONNREFUSED"); }),
    };
    const client = stubClient();
    const loc = createLocations({ redis });
    expect(await loc.list("live", "city", null, client)).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(await loc.list("live", "zone", 1, client)).toEqual([{ id: 298, name: "60 feet" }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[Courier:pathao] location-cache unavailable");
  });

  it("a failing cache write or lock release still returns the list", async () => {
    const redis = fakeRedis();
    redis.set.mockImplementation(async (key, value, ...args) => {
      if (args.includes("NX")) return "OK";
      throw new Error("write failed");
    });
    redis.get.mockImplementation(async (key) => {
      if (key.endsWith(":lock")) throw new Error("read failed");
      return null;
    });
    const client = stubClient();
    expect(await createLocations({ redis }).list("live", "city", null, client)).toEqual([{ id: 1, name: "Dhaka" }]);
  });

  it("an empty list is returned but not cached", async () => {
    const redis = fakeRedis();
    const client = stubClient({ areas: jest.fn(async () => ({ ok: true, httpStatus: 200, data: { data: [] } })) });
    expect(await createLocations({ redis }).list("live", "area", 5, client)).toEqual([]);
    expect(redis.store.has("p:courier:pathao:loc:live:areas:5")).toBe(false);
  });

  it("drops rows without a positive id or a name, and reads 0/1 flags", async () => {
    const data = {
      data: [
        { area_id: 1, area_name: " A ", home_delivery_available: 0, pickup_available: 1 },
        { area_id: "x", area_name: "B" },
        { area_id: 3, area_name: "   " },
        { area_id: "4", area_name: "D", home_delivery_available: "1" },
        null,
      ],
    };
    const client = stubClient({ areas: jest.fn(async () => ({ ok: true, httpStatus: 200, data })) });
    expect(await createLocations({ redis: fakeRedis() }).list("live", "area", 5, client)).toEqual([
      { id: 1, name: "A", homeDelivery: false, pickup: true },
      { id: 4, name: "D", homeDelivery: true, pickup: false },
    ]);
  });

  it("a body without a data array is an empty list", async () => {
    const client = stubClient({ cities: jest.fn(async () => ({ ok: true, httpStatus: 200, data: { foo: 1 } })) });
    expect(await createLocations({ redis: fakeRedis() }).list("live", "city", null, client)).toEqual([]);
  });

  it("an unknown city or zone is a validation error; other failures are unavailable; nothing is cached", async () => {
    const redis = fakeRedis();
    const loc = createLocations({ redis });
    const unknown = stubClient({ zones: jest.fn(async () => fail("COURIER_VALIDATION_FAILED", 404)) });
    await expect(loc.list("live", "zone", 999, unknown)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
    const down = stubClient({ cities: jest.fn(async () => fail("COURIER_UNAVAILABLE")) });
    await expect(loc.list("live", "city", null, down)).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE", statusCode: 502 });
    expect([...redis.store.keys()]).toEqual([]);
  });

  it("refuses a bad level, parent id or environment before any call", async () => {
    const client = stubClient();
    const loc = createLocations({ redis: fakeRedis() });
    await expect(loc.list("live", "district", null, client)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    await expect(loc.list("live", "zone", 0, client)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    await expect(loc.list("live", "area", "1/../2", client)).rejects.toMatchObject({ code: "COURIER_VALIDATION_FAILED" });
    await expect(loc.list("staging", "city", null, client)).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED" });
    expect(client.cities).not.toHaveBeenCalled();
    expect(client.zones).not.toHaveBeenCalled();
  });

  it("resolves the platform Redis client lazily, only when first used", () => {
    // Creating the module-level helper must not open a connection.
    expect(() => createLocations()).not.toThrow();
  });
});

describe("matchCity", () => {
  const cities = loadFixture("cities").body.data.data.concat([
    { city_id: 2, city_name: "Chittagong" },
    { city_id: 3, city_name: " Comilla" },
    { city_id: 4, city_name: "Barisal" },
    { city_id: 5, city_name: "Jessore" },
    { city_id: 6, city_name: "Bogra" },
  ]);

  it("matches the brief's example through the alias table", () => {
    expect(matchCity("Chattogram", [{ city_name: "Chittagong" }])).toEqual({ city_name: "Chittagong" });
  });

  it.each([
    ["Dhaka", 1],
    ["  dhaka ", 1],
    ["DHAKA", 1],
    ["Chattogram", 2],
    ["chittagong", 2],
    ["Cumilla", 3],
    ["Comilla", 3],
    ["Barishal", 4],
    ["Jashore", 5],
    ["Bogura", 6],
  ])("%s → city %i", (name, id) => {
    expect(matchCity(name, cities).city_id).toBe(id);
  });

  it("works on normalised {id, name} rows and prefers an exact match over an alias", () => {
    const rows = [{ id: 20, name: "Chittagong" }, { id: 21, name: "Chattogram" }];
    expect(matchCity("Chattogram", rows).id).toBe(21);
    expect(matchCity("chittagong", rows).id).toBe(20);
  });

  it("collapses inner whitespace", () => {
    expect(matchCity("Cox's   Bazar", [{ city_name: "Cox's Bazar", city_id: 7 }]).city_id).toBe(7);
  });

  it.each([[""], ["   "], [null], [undefined], [42], ["Rangpur"]])("no match for %p", (name) => {
    expect(matchCity(name, cities)).toBeNull();
  });

  it("tolerates a missing or odd city list", () => {
    expect(matchCity("Dhaka", null)).toBeNull();
    expect(matchCity("Dhaka", [null, 3, {}])).toBeNull();
  });

  it("aliases are symmetric pairs", () => {
    for (const group of CITY_ALIASES) expect(group.length).toBeGreaterThanOrEqual(2);
    expect(CITY_ALIASES).toEqual(expect.arrayContaining([["chattogram", "chittagong"]]));
  });
});
