// Pathao sandbox contract (plan/pathao/07-implementation-plan/testing-strategy.md §3): the real
// provider against Pathao's real sandbox, to notice when Pathao changes an answer our fixtures
// still pretend. Skipped unless every PATHAO_SANDBOX_* credential is set; never touches the live host.
//
//   PATHAO_SANDBOX_CLIENT_ID=… PATHAO_SANDBOX_CLIENT_SECRET=… PATHAO_SANDBOX_USERNAME=… \
//   PATHAO_SANDBOX_PASSWORD=… npm run test:contract:pathao
//
// The booking test creates one parcel in the shared sandbox on every run.
jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const nock = require("nock");
const { cache } = require("../mocks/redisCache");
const { PathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
const { useLogScan } = require("../helpers/pathaoLogScan");

const credentials = {
  clientId: process.env.PATHAO_SANDBOX_CLIENT_ID,
  clientSecret: process.env.PATHAO_SANDBOX_CLIENT_SECRET,
  username: process.env.PATHAO_SANDBOX_USERNAME,
  password: process.env.PATHAO_SANDBOX_PASSWORD,
};
const ready = Object.values(credentials).every(Boolean);
const HOST = "courier-api-sandbox.pathao.com";

useLogScan({ secrets: [credentials.clientSecret, credentials.password].filter(Boolean) });

(ready ? describe : describe.skip)("Pathao sandbox contract", () => {
  const provider = new PathaoProvider({ redis: cache, rateLimiter: { acquire: async () => {} }, onAuthFailed: () => {} });
  const ctx = { tenantId: "sandbox-contract", environment: "sandbox", credentials, shipmentId: null, onCall: null, onSuccess: null };
  let store;
  let destination;

  beforeAll(async () => {
    delete process.env.PATHAO_SANDBOX_BASE_URL;
    nock.enableNetConnect((host) => host.split(":")[0] === HOST);

    const stores = await provider.listStores(ctx);
    store = stores.find((s) => s.active);
    const [city] = await provider.lookupLocations(ctx, "city");
    const [zone] = await provider.lookupLocations(ctx, "zone", city.id);
    destination = { cityId: city.id, zoneId: zone.id };
  }, 90000);

  it("issues a token and lists an active store", async () => {
    expect(store).toEqual(expect.objectContaining({ storeId: expect.any(Number), name: expect.any(String), active: true }));
    expect(await provider.testConnection({ ...ctx, storeId: store.storeId })).toMatchObject({ ok: true, status: "store_found" });
  }, 60000);

  it("lists cities, zones and areas with an id and a name", async () => {
    const row = expect.objectContaining({ id: expect.any(Number), name: expect.any(String) });
    expect(await provider.lookupLocations(ctx, "city")).toContainEqual(row);
    expect(await provider.lookupLocations(ctx, "zone", destination.cityId)).toContainEqual(row);
    // A zone may have no areas; the answer is still a list
    expect(Array.isArray(await provider.lookupLocations(ctx, "area", destination.zoneId))).toBe(true);
  }, 60000);

  it("quotes a price", async () => {
    const quote = await provider.quoteCharge({ ...ctx, storeId: store.storeId }, { destination, weightKg: 0.5 });
    expect(quote).toEqual(expect.objectContaining({ finalPrice: expect.any(Number) }));
  }, 60000);

  it("books a parcel, and order info answers with a status we know", async () => {
    const invoice = `VELOR-CT-${Date.now()}`;
    const booked = await provider.book({ ...ctx, storeId: store.storeId }, {
      invoice,
      recipient: { name: "Contract Test", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
      codAmount: 100, itemDescription: "Contract test", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 1, destination,
    });
    expect(booked).toMatchObject({ outcome: "booked", consignmentId: expect.any(String), deliveryFee: expect.any(Number) });

    const status = await provider.getStatus(ctx, { consignmentId: booked.consignmentId });
    expect(status).toMatchObject({ consignmentId: booked.consignmentId, merchantOrderId: invoice, recognised: true, status: "booked" });
  }, 90000);
});
