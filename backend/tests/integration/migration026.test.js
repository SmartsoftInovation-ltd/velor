const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const settings = require("../../src/settings/settings.service");
const migration = require("../../src/migrations/026-pathao-settings-v2");
const TenantSettings = require("../../src/models/platform/tenantSettings.model");
const { runForTenant } = require("../../src/tenancy/context");
const { getCourierConfig } = require("../../src/integrations/config");
const { SECTIONS } = require("../../src/settings/definitions");
const { testRedis } = require("../helpers/redis");
const { TEST_CREDS } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

const LIVE = "https://api-hermes.pathao.com";
const SANDBOX = "https://courier-api-sandbox.pathao.com";
const SECRET = { ciphertext: "AAAA", iv: "BBBB", authTag: "CCCC", keyVersion: 1 };

describe("migration 026-pathao-settings-v2", () => {
  useIntegrationApp();
  useLogScan();
  let A;
  let B;
  const run = (tenant = A) => migration.up({ tenant });
  const section = async (t) => (await TenantSettings.findOne({ tenantId: t._id }).lean())?.data?.pathao;
  const doc = (t) => TenantSettings.findOne({ tenantId: t._id }).lean();

  // A legacy section: baseUrl, no environment, no accountHash
  const legacy = async (tenant, over = {}) => {
    const data = {
      enabled: true,
      clientId: TEST_CREDS.clientId,
      username: TEST_CREDS.username,
      storeId: "123",
      clientSecret: { ...SECRET },
      password: { ...SECRET, ciphertext: "DDDD" },
      ...over,
    };
    await TenantSettings.updateOne({ tenantId: tenant._id }, { $set: { "data.pathao": data } }, { upsert: true });
  };
  const withUrl = async (baseUrl) => {
    await legacy(A, baseUrl === undefined ? {} : { baseUrl });
    return run();
  };

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "pathaoa" });
    B = await tenantFactory.create({ slug: "pathaob" });
  });

  describe("environmentFor", () => {
    it.each([
      ["exact live", LIVE, "live", undefined],
      ["live trailing slash", `${LIVE}/`, "live", undefined],
      ["live origin plus api path", `${LIVE}/aladdin/api/v1`, "live", undefined],
      ["exact sandbox", SANDBOX, "sandbox", undefined],
      ["upper case and spaces", `  ${SANDBOX.toUpperCase()}  `, "sandbox", undefined],
      ["empty", "", "live", undefined],
      ["absent", undefined, "live", undefined],
      ["http", "http://api-hermes.pathao.com", "live", true],
    ])("%s", (_name, url, environment, unknown) => {
      const r = migration.environmentFor(url);
      expect(r.environment).toBe(environment);
      expect(Boolean(r.unknown)).toBe(Boolean(unknown));
    });
  });

  it.each([
    ["exact live", LIVE, "live"],
    ["live with trailing slash", `${LIVE}/`, "live"],
    ["live origin with the api path", `${LIVE}/aladdin/api/v1`, "live"],
    ["exact sandbox", SANDBOX, "sandbox"],
    ["empty", "", "live"],
    ["field absent", undefined, "live"],
  ])("maps %s", async (_name, url, environment) => {
    const result = await withUrl(url);
    expect(result).toMatchObject({ environment, disabled: false });
    const s = await section(A);
    expect(s.environment).toBe(environment);
    expect(s.enabled).toBe(true);
  });

  it("http host is unknown: live and disabled with a note", async () => {
    const result = await withUrl("http://api-hermes.pathao.com");
    expect(result).toMatchObject({ environment: "live", disabled: true, note: "Unknown Pathao URL api-hermes.pathao.com; check and re-enable" });
    const s = await section(A);
    expect(s.environment).toBe("live");
    expect(s.enabled).toBe(false);
  });

  it("unknown host: note holds the host only, never the path or query", async () => {
    const result = await withUrl("https://evil.example/p?x=pw");
    expect(result.disabled).toBe(true);
    expect(result.note).toContain("evil.example");
    expect(result.note).not.toContain("/p");
    expect(result.note).not.toContain("pw");
    expect((await section(A)).enabled).toBe(false);
  });

  it("unparseable URL: note says so", async () => {
    const result = await withUrl("not a url");
    expect(result).toMatchObject({ environment: "live", disabled: true, note: "Unknown Pathao URL (unparseable); check and re-enable" });
  });

  it("an environment already set is untouched and the version unchanged", async () => {
    await legacy(A, { baseUrl: SANDBOX, environment: "live" });
    const before = await doc(A);
    const result = await run();
    expect(result).toEqual({ skipped: "already migrated" });
    const after = await doc(A);
    expect(after.data.pathao.environment).toBe("live");
    expect(after.version).toBe(before.version);
  });

  it("no pathao section: skipped", async () => {
    await TenantSettings.updateOne({ tenantId: A._id }, { $set: { "data.general.invoicePrefix": "ZZ" } }, { upsert: true });
    expect(await run()).toEqual({ skipped: "no pathao section" });
  });

  it("a second run is a no-op", async () => {
    await legacy(A, { baseUrl: SANDBOX });
    await run();
    const before = await doc(A);
    expect(await run()).toEqual({ skipped: "already migrated" });
    expect(await doc(A)).toEqual(before);
  });

  it("bumps the version once when it writes", async () => {
    await legacy(A, { baseUrl: LIVE });
    const before = await doc(A);
    await run();
    expect((await doc(A)).version).toBe((before.version || 0) + 1);
  });

  it("deletes only the legacy token key", async () => {
    const redis = testRedis();
    await legacy(A, { baseUrl: LIVE });
    await redis.set(`t:${A._id}:courier:pathao:token`, "legacy");
    await redis.set(`t:${A._id}:courier:pathao:token:abcd1234`, "keep");
    await redis.set(`t:${B._id}:courier:pathao:token`, "other-tenant");
    const result = await run();
    expect(result.tokenKeyDeleted).toBe(true);
    expect(await redis.get(`t:${A._id}:courier:pathao:token`)).toBeNull();
    expect(await redis.get(`t:${A._id}:courier:pathao:token:abcd1234`)).toBe("keep");
    expect(await redis.get(`t:${B._id}:courier:pathao:token`)).toBe("other-tenant");
  });

  it("a Redis error gives tokenKeyDeleted:false and does not throw", async () => {
    const { cache } = require("../../src/config/redis.config");
    const spy = jest.spyOn(cache, "del").mockRejectedValue(new Error("redis down"));
    await legacy(A, { baseUrl: LIVE });
    const result = await run();
    expect(result.tokenKeyDeleted).toBe(false);
    expect(result.environment).toBe("live");
    spy.mockRestore();
  });

  it("leaves secrets and baseUrl byte-identical", async () => {
    await legacy(A, { baseUrl: `${SANDBOX}/x` });
    const before = await section(A);
    await run();
    const after = await section(A);
    expect(after.baseUrl).toBe(before.baseUrl);
    expect(after.clientSecret).toEqual(before.clientSecret);
    expect(after.password).toEqual(before.password);
    expect(after.webhookIntegrationSecret).toBeUndefined();
  });

  it("getCourierConfig reads the sandbox URL for a sandbox store", async () => {
    // Real encrypted secrets, then rewritten into the legacy shape (baseUrl, no environment)
    await settings.updateSection(A._id, "pathao", {
      enabled: true,
      environment: "live",
      clientId: TEST_CREDS.clientId,
      clientSecret: TEST_CREDS.clientSecret,
      username: TEST_CREDS.username,
      password: TEST_CREDS.password,
      storeId: "123",
    });
    await TenantSettings.updateOne({ tenantId: A._id }, { $unset: { "data.pathao.environment": "", "data.pathao.accountHash": "" }, $set: { "data.pathao.baseUrl": SANDBOX } });
    settings.invalidateSettingsCache(A._id);
    await run();
    const cfg = await runForTenant(A._id, () => getCourierConfig("pathao"));
    expect(cfg.baseURL).toBe(SANDBOX);
  });

  describe("accountHash", () => {
    const expected = (environment, clientId = TEST_CREDS.clientId, username = TEST_CREDS.username) =>
      SECTIONS.pathao.unique.fingerprint({ environment, clientId, username });

    it("live section with clientId and username gets the fingerprint", async () => {
      await legacy(A, { baseUrl: LIVE });
      const result = await run();
      expect(result.accountHashStamped).toBe(true);
      const hash = (await section(A)).accountHash;
      expect(hash).toBe(expected("live"));
      expect(hash).toMatch(/^[0-9a-f]{16}$/);
    });

    it("uses the lower-cased username like the settings writer", async () => {
      await legacy(A, { baseUrl: "", username: "Owner@Example.Test" });
      await run();
      expect((await section(A)).accountHash).toBe(expected("live", TEST_CREDS.clientId, "owner@example.test"));
    });

    it("a sandbox section gets none", async () => {
      await legacy(A, { baseUrl: SANDBOX });
      const result = await run();
      expect(result.accountHashStamped).toBe(false);
      expect((await section(A)).accountHash).toBeUndefined();
    });

    it("missing username: none", async () => {
      await legacy(A, { baseUrl: LIVE, username: "" });
      const result = await run();
      expect(result.accountHashStamped).toBe(false);
      expect((await section(A)).accountHash).toBeUndefined();
    });

    it("an existing accountHash is untouched", async () => {
      await legacy(A, { baseUrl: LIVE, accountHash: "0123456789abcdef" });
      const result = await run();
      expect(result.accountHashStamped).toBe(false);
      expect((await section(A)).accountHash).toBe("0123456789abcdef");
    });
  });
});
