const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const { getProvider } = require("../../src/service/couriers/providers");

nock.disableNetConnect();
nock.enableNetConnect(/127\.0\.0\.1|localhost/);
useLogScan();

// "pending" buckets differently per provider: Steadfast in_transit, Pathao booked.
describe("shipments use their own provider", () => {
  const ctx = useIntegrationApp();
  let A;
  let owner;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = () => api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" });

  const shipmentOf = async (provider, over = {}) => {
    const order = await inA(() => Order.create({
      items: [{ name: "T-Shirt", quantity: 1 }], totalAmount: 500, finalAmount: 500, paymentMethod: "cod",
      orderStatus: "Confirmed", invoiceId: `INV-${provider}`,
      shippingInfo: { fullName: "Rahim", phone: "01712345678", address: "House 12, Dhaka" },
    }));
    return inA(() => Shipment.create({
      order: order._id, provider, invoice: `INV-${provider}`, status: "booked", active: true,
      providerStatus: "pending", consignmentId: "C1",
      recipient: { name: "Rahim", phone: "01712345678", address: "House 12, Dhaka" }, codAmount: 500, ...over,
    }));
  };

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    owner = await createUserIn(A, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    nock.cleanAll();
  });

  it("GET /shipments/:id buckets and offers actions by the Pathao provider for a pathao shipment", async () => {
    const s = await shipmentOf("pathao", { status: "booked", storeId: "1" });
    const res = await asA().get(`/shipments/${s._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.provider).toBe("pathao");
    expect(res.body.data.bucket).toBe("booked");
    expect(res.body.data.actions.canRecall).toBe(false);
  });

  it("a steadfast shipment still buckets by Steadfast and can be recalled", async () => {
    const s = await shipmentOf("steadfast", { status: "in_transit" });
    const res = await asA().get(`/shipments/${s._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.bucket).toBe("in_transit");
    expect(res.body.data.actions.canRecall).toBe(true);
  });

  it("finalizeBooked maps the status with the shipment's provider", async () => {
    const s = await shipmentOf("pathao", { status: "booking", active: true, providerStatus: undefined, consignmentId: undefined });
    const pathaoSpy = jest.spyOn(getProvider("pathao"), "mapStatus");
    const steadfastSpy = jest.spyOn(getProvider("steadfast"), "mapStatus");
    const doc = await inA(() => shipmentService.finalizeBooked(s, { consignmentId: "DL1", providerStatus: "Pending" }));
    expect(pathaoSpy).toHaveBeenCalledWith("Pending");
    expect(steadfastSpy).not.toHaveBeenCalled();
    expect(doc.status).toBe("booked");
  });
});
