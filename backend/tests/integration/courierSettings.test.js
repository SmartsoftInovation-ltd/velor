const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const settings = require("../../src/settings/settings.service");

const STEADFAST = "https://portal.packzy.com";

// The seller connects their own Steadfast account from Courier Settings:
// API key and secret key saved as typed, never sent back, tested against
// Steadfast's balance call. Nothing reaches the network (nock).
describe("courier settings (/courier/settings/:courier)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    resetRateLimitCounters();
    tenant = await tenantFactory.create({ slug: "couriershop" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => nock.cleanAll());

  const as = (user = owner, slug = "couriershop") => api(ctx.server, { token: tokenFor(user), tenant: slug });
  const KEYS = { enabled: true, apiKey: "seller-api-key-0001", secretKey: "seller-secret-0002" };

  it("starts not connected, with only the seller's fields in the form", async () => {
    const res = await as().get("/courier/settings/steadfast").expect(200);
    expect(res.body.data.connected).toBe(false);
    expect(res.body.data.schema.fields.map((f) => f.name)).toEqual(["enabled", "apiKey", "secretKey"]);
    expect(res.body.data.values).toEqual({
      enabled: false,
      apiKey: { isSet: false, last4: "", updatedAt: null },
      secretKey: { isSet: false, last4: "", updatedAt: null },
    });
  });

  it("saves the keys as typed, connects the store and never returns them", async () => {
    const res = await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    expect(res.body.data.connected).toBe(true);
    expect(res.body.data.values.apiKey).toMatchObject({ isSet: true, last4: "0001" });
    expect(JSON.stringify(res.body)).not.toContain("seller-api-key-0001");
    expect(JSON.stringify(res.body)).not.toContain("seller-secret-0002");

    const stored = await settings.getSettings(tenant._id);
    expect(stored.steadfast).toMatchObject({ ...KEYS, baseUrl: "https://portal.packzy.com/api/v1" });
  });

  it("refuses the fields that stay with the platform", async () => {
    await as().patch("/courier/settings/steadfast").send({ baseUrl: "https://evil.example/api" }).expect(403);
    await as().patch("/courier/settings/steadfast").send({ webhookToken: "mine" }).expect(403);
    // Booking defaults, the safety switch and the rollout flag are platform-only
    await as().patch("/courier/settings/steadfast").send({ courierV2: true }).expect(403);
    await as().patch("/courier/settings/steadfast").send({ bookingEnabled: false }).expect(403);
    await as().patch("/courier/settings/steadfast").send({ defaultNote: "x" }).expect(403);
  });

  it("cannot be turned on without both keys", async () => {
    await as().patch("/courier/settings/steadfast").send({ enabled: true, apiKey: "only-one-key" }).expect(400);
  });

  it("tests the saved keys against Steadfast's balance call", async () => {
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    const call = nock(STEADFAST, { reqheaders: { "Api-Key": KEYS.apiKey, "Secret-Key": KEYS.secretKey } })
      .get("/api/v1/get_balance")
      .reply(200, { status: 200, current_balance: 1250 });

    const res = await as().post("/courier/settings/steadfast/test").expect(200);
    expect(res.body.data).toEqual({ ok: true, detail: { current_balance: 1250 } });
    expect(call.isDone()).toBe(true);
  });

  it.each([
    [401, "rejected the API key or secret key"],
    [403, "KYC"],
    [429, "Wait 60 minutes"],
  ])("explains a Steadfast %i instead of inviting a retry", async (status, text) => {
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    nock(STEADFAST).get("/api/v1/get_balance").reply(status, { message: "nope" });

    const res = await as().post("/courier/settings/steadfast/test").expect(200);
    expect(res.body.data.ok).toBe(false);
    expect(res.body.data.error).toContain(text);
    expect(JSON.stringify(res.body)).not.toContain(KEYS.secretKey);
  });

  it("says what is missing when no keys are saved, without calling Steadfast", async () => {
    const res = await as().post("/courier/settings/steadfast/test").expect(200);
    expect(res.body.data).toEqual({ ok: false, error: "Missing apiKey, secretKey" });
  });

  it("stops repeated tests before Steadfast locks the key", async () => {
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);
    nock(STEADFAST).get("/api/v1/get_balance").times(5).reply(401, {});
    for (let i = 0; i < 5; i += 1) await as().post("/courier/settings/steadfast/test").expect(200);
    await as().post("/courier/settings/steadfast/test").expect(429);
  });

  it("keeps each store's keys to itself", async () => {
    const other = await tenantFactory.create({ slug: "othershop" });
    const otherOwner = await createUserIn(other, { owner: true });
    await as().patch("/courier/settings/steadfast").send(KEYS).expect(200);

    const res = await as(otherOwner, "othershop").get("/courier/settings/steadfast").expect(200);
    expect(res.body.data.connected).toBe(false);
    expect(res.body.data.values.apiKey.isSet).toBe(false);
  });

  it("needs the courier-merchant permission", async () => {
    const viewer = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
    await as(viewer).get("/courier/settings/steadfast").expect(200);
    await as(viewer).patch("/courier/settings/steadfast").send(KEYS).expect(403);
    await as(viewer).post("/courier/settings/steadfast/test").expect(403);

    const stranger = await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } });
    await as(stranger).get("/courier/settings/steadfast").expect(403);
  });

  it("404s an unknown courier", async () => {
    await as().get("/courier/settings/redx").expect(404);
  });
});
