// One Pathao live account per store (generalised R7, PTH-015). A section declares `unique` in
// definitions.js; Pathao fingerprints environment|clientId|username (credHash) on live only, so the
// shared public sandbox account can sit in any number of stores. Nothing reaches the network.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const settings = require("../../src/settings/settings.service");
const { describeSections } = require("../../src/settings/schema");
const TenantSettings = require("../../src/models/platform/tenantSettings.model");
const { credHash } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const { TEST_CREDS } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const LIVE = { enabled: true, environment: "live", storeId: "12345", ...TEST_CREDS };
const SANDBOX = { ...LIVE, environment: "sandbox" };
const hashOf = (environment, clientId = TEST_CREDS.clientId, username = TEST_CREDS.username) =>
  credHash({ environment, credentials: { clientId, username } });

describe("one Pathao account per store", () => {
  useIntegrationApp();
  let a;
  let b;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    a = await tenantFactory.create({ slug: "pathaoshopa" });
    b = await tenantFactory.create({ slug: "pathaoshopb" });
  });
  afterEach(() => jest.restoreAllMocks());

  const save = (t, patch, opts = {}) => settings.updateSection(t._id, "pathao", patch, { uniqueKey: true, ...opts });
  const storedHash = async (t) => (await TenantSettings.findOne({ tenantId: t._id }).lean())?.data?.pathao?.accountHash;

  it("refuses a live account another store holds with 409 COURIER_ACCOUNT_IN_USE and leaves B unchanged", async () => {
    await save(a, LIVE);
    expect(await storedHash(a)).toBe(hashOf("live"));

    await save(b, { storeId: "999" });
    const before = await TenantSettings.findOne({ tenantId: b._id }).lean();
    const err = await save(b, LIVE).catch((e) => e);
    expect(err.statusCode ?? err.status).toBe(409);
    expect(err.code).toBe("COURIER_ACCOUNT_IN_USE");
    expect(err.message).toBe("This Pathao account is already connected to another store.");
    expect(JSON.stringify({ message: err.message, data: err.data })).not.toContain(hashOf("live"));
    settings.clearSettingsCache();
    expect((await TenantSettings.findOne({ tenantId: b._id }).lean()).data.pathao).toEqual(before.data.pathao);
    expect((await settings.getSettings(b._id)).pathao).toMatchObject({ enabled: false, clientId: "", clientSecret: null });
  });

  it("a username that differs only in case is the same account: 409", async () => {
    await save(a, { ...LIVE, username: "Shop@X.com" });
    const err = await save(b, { ...LIVE, username: "shop@x.com" }).catch((e) => e);
    expect(err.code).toBe("COURIER_ACCOUNT_IN_USE");
    expect(await storedHash(b)).toBeUndefined();
    // the hash uses the lowercased email; credHash itself keeps the username as typed
    expect(await storedHash(a)).toBe(hashOf("live", TEST_CREDS.clientId, "shop@x.com"));
    expect(hashOf("live", TEST_CREDS.clientId, "Shop@X.com")).not.toBe(hashOf("live", TEST_CREDS.clientId, "shop@x.com"));
  });

  it("the same credentials on sandbox are saved: the public sandbox account is shared", async () => {
    await save(a, LIVE);
    await save(b, SANDBOX);
    expect(await storedHash(b)).toBeUndefined();
    expect((await settings.getSettings(b._id)).pathao).toMatchObject({ environment: "sandbox", clientId: TEST_CREDS.clientId });
  });

  it("two stores on sandbox are both saved", async () => {
    await save(a, SANDBOX);
    await save(b, SANDBOX);
    expect(await storedHash(a)).toBeUndefined();
    expect(await storedHash(b)).toBeUndefined();
  });

  it("switching a live store to sandbox clears its hash, freeing the account", async () => {
    await save(a, LIVE);
    await save(a, { environment: "sandbox" });
    expect(await storedHash(a)).toBeUndefined();
    await save(b, LIVE);
    expect(await storedHash(b)).toBe(hashOf("live"));
  });

  it("a clientSecret change keeps the hash; a username change gives a new one", async () => {
    await save(a, LIVE);
    await save(a, { clientSecret: "csecret-test-1111" });
    expect(await storedHash(a)).toBe(hashOf("live"));
    await save(a, { username: "second@example.test" });
    expect(await storedHash(a)).toBe(hashOf("live", TEST_CREDS.clientId, "second@example.test"));
    // the old account is free again
    await save(b, LIVE);
    expect(await storedHash(b)).toBe(hashOf("live"));
  });

  it("a platform write without uniqueKey stores the hash and never refuses", async () => {
    await save(a, LIVE);
    await settings.updateSection(b._id, "pathao", LIVE);
    expect(await storedHash(b)).toBe(hashOf("live"));
  });

  it("accountHash is never shown: getSettings, getMaskedSettings, describeSections", async () => {
    await save(a, LIVE);
    settings.clearSettingsCache();
    expect(Object.keys((await settings.getSettings(a._id)).pathao)).not.toContain("accountHash");
    expect(Object.keys((await settings.getMaskedSettings(a._id)).pathao)).not.toContain("accountHash");
    expect(describeSections(["pathao"])[0].fields.map((f) => f.name)).not.toContain("accountHash");
    // nor accepted from a patch
    await expect(save(a, { accountHash: "forged" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("the re-check after the write restores B's previous values when A took the account in between", async () => {
    await save(b, { ...SANDBOX, storeId: "777" });
    const before = await TenantSettings.findOne({ tenantId: b._id }).lean();
    const real = TenantSettings.exists.bind(TenantSettings);
    let calls = 0;
    jest.spyOn(TenantSettings, "exists").mockImplementation(async (filter) => {
      calls += 1;
      if (calls === 1) {
        await TenantSettings.updateOne({ tenantId: a._id }, { $set: { "data.pathao.accountHash": hashOf("live") } }, { upsert: true });
        return null;
      }
      return real(filter);
    });
    const err = await save(b, { environment: "live" }).catch((e) => e);
    expect(err.code).toBe("COURIER_ACCOUNT_IN_USE");
    settings.clearSettingsCache();
    const after = await TenantSettings.findOne({ tenantId: b._id }).lean();
    expect(after.data.pathao).toEqual(before.data.pathao);
    expect((await settings.getSettings(b._id)).pathao.environment).toBe("sandbox");
  });
});
