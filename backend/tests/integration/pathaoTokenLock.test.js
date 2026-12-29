// Pathao token lock on a real Redis (ioredis): the lock is released with one atomic Lua script,
// a lock that another worker took over is left alone, and two managers sharing Redis issue one
// token between them. No HTTP: `issue` is a jest fake, and nock refuses every outside host.
const nock = require("nock");
const { credHash, createTokenManager } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const { PathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { TEST_CREDS } = require("../fixtures/pathao");
const { testRedis, closeRedis } = require("../helpers/redis");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

const TENANT = "tenant-lock-1";
const ctx = () => ({ tenantId: TENANT, environment: "sandbox", credentials: { ...TEST_CREDS } });
const lockKey = () => `t:${TENANT}:courier:pathao:token-lock:${credHash(ctx())}`;
const tokenKey = () => `t:${TENANT}:courier:pathao:token:${credHash(ctx())}`;

const okToken = () => ({
  ok: true,
  httpStatus: 200,
  data: { token_type: "Bearer", expires_in: 432000, access_token: "ACCESS-TOKEN-LOCK", refresh_token: "REFRESH-TOKEN-LOCK" },
  error: null,
  uncertain: false,
});

const shortSleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10)));

describe("Pathao token lock (real Redis)", () => {
  let redis;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    redis = testRedis();
  });
  beforeEach(() => redis.flushdb());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    await closeRedis();
  });

  it("the provider's token manager releases the lock with eval after a successful issue", async () => {
    const issue = jest.fn().mockResolvedValue(okToken());
    const evalSpy = jest.spyOn(redis, "eval");
    const provider = new PathaoProvider({ redis, issue });
    const tm = provider.shared("tokenManager");

    await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-LOCK");
    expect(issue).toHaveBeenCalledTimes(1);
    expect(evalSpy).toHaveBeenCalledWith(expect.stringContaining("redis.call('DEL', KEYS[1])"), 1, lockKey(), expect.any(String));
    expect(await redis.exists(lockKey())).toBe(0);
    expect(await redis.exists(tokenKey())).toBe(1);
  });

  it("leaves the lock alone when another worker overwrote it during issue", async () => {
    const issue = jest.fn().mockImplementation(async () => {
      await redis.set(lockKey(), "other", "PX", 10000);
      return okToken();
    });
    const tm = createTokenManager({ redis, issue, pauseStore: createPauseStore({ redis }) });

    await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-LOCK");
    expect(await redis.get(lockKey())).toBe("other");
  });

  it("two manager instances × 5 concurrent getAccessToken → issue called once", async () => {
    const issue = jest.fn().mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(okToken()), 50)));
    const pauseStore = createPauseStore({ redis });
    const managers = [1, 2].map(() => createTokenManager({ redis, issue, pauseStore, sleep: shortSleep }));

    const calls = managers.flatMap((tm) => Array.from({ length: 5 }, () => tm.getAccessToken(ctx())));
    await expect(Promise.all(calls)).resolves.toEqual(Array(10).fill("ACCESS-TOKEN-LOCK"));
    expect(issue).toHaveBeenCalledTimes(1);
    expect(await redis.exists(lockKey())).toBe(0);
  });
});
