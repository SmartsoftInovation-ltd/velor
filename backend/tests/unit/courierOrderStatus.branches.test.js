// Branch coverage for courierOrderStatus: a vanished order, a note written without a provider status,
// and an error that carries no code. Settings, models and the stock path are stubbed.
jest.mock("../../src/models/order.model", () => ({ findById: jest.fn(), updateOne: jest.fn() }));
jest.mock("../../src/models/shipmentEvent.model", () => ({ create: jest.fn() }));
jest.mock("../../src/settings/settings.service", () => ({ getSettings: jest.fn() }));
jest.mock("../../src/tenancy/context", () => ({ getTenantId: () => "t1" }));
jest.mock("../../src/service/audit.service", () => ({ logAudit: jest.fn() }));
jest.mock("../../src/service/orderStatus.service", () => ({ changeOrderStatus: jest.fn() }));

const Order = require("../../src/models/order.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const settings = require("../../src/settings/settings.service");
const orderStatusService = require("../../src/service/orderStatus.service");
const { applyAutoStatus } = require("../../src/service/couriers/courierOrderStatus");

const SHIP = { _id: "s1", order: "o1", status: "delivered" };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
  settings.getSettings.mockResolvedValue({ steadfast: { autoUpdateOrderStatus: true } });
});
afterEach(() => jest.restoreAllMocks());

describe("applyAutoStatus edges", () => {
  it("answers none when the order is gone", async () => {
    Order.findById.mockResolvedValue(null);
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "none" });
  });

  it("answers off when the store has no steadfast settings", async () => {
    settings.getSettings.mockResolvedValue({});
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "off" });
  });

  it("writes the skip note with a null provider status, and treats a repeated note as done", async () => {
    Order.findById.mockResolvedValue({ _id: "o1", orderStatus: "Packaging", courier: { lastAutoStatus: "Courier" } });
    ShipmentEvent.create.mockRejectedValue({ code: 11000 });
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "staff_changed" });
    expect(ShipmentEvent.create.mock.calls[0][0]).toMatchObject({ providerStatus: null });
  });

  it("warns and answers error when the note fails with an error that has no code", async () => {
    Order.findById.mockResolvedValue({ _id: "o1", orderStatus: "Packaging", courier: { lastAutoStatus: "Courier" } });
    ShipmentEvent.create.mockRejectedValue(null);
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "error" });
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("applies, with a null follow-up owner when the order has none", async () => {
    Order.findById.mockResolvedValue({ _id: "o1", orderStatus: "Courier", invoiceId: "I1" });
    orderStatusService.changeOrderStatus.mockResolvedValue({ previousStatus: "Courier" });
    ShipmentEvent.create.mockResolvedValue({});
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "applied" });
    expect(orderStatusService.changeOrderStatus).toHaveBeenCalledWith(expect.anything(), "Delivered", { actorId: null });
  });
});
