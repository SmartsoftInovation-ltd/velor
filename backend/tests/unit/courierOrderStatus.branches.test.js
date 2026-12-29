// Branch coverage for courierOrderStatus: a vanished order, a note written without a provider status,
// an error that carries no code, the single conditional write and its lost race. Settings and models
// are stubbed.
jest.mock("../../src/models/order.model", () => ({ findById: jest.fn(), updateOne: jest.fn() }));
jest.mock("../../src/models/shipmentEvent.model", () => ({ create: jest.fn() }));
jest.mock("../../src/settings/settings.service", () => ({ getSettings: jest.fn() }));
jest.mock("../../src/tenancy/context", () => ({ getTenantId: () => "t1" }));
jest.mock("../../src/service/audit.service", () => ({ logAudit: jest.fn() }));

const Order = require("../../src/models/order.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const settings = require("../../src/settings/settings.service");
const { logAudit } = require("../../src/service/audit.service");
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

  it("applies in one conditional write, with a null follow-up owner when the order has none", async () => {
    Order.findById.mockResolvedValue({ _id: "o1", orderStatus: "Courier", invoiceId: "I1" });
    Order.updateOne.mockResolvedValue({ matchedCount: 1 });
    ShipmentEvent.create.mockResolvedValue({});
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "applied" });
    expect(Order.updateOne).toHaveBeenCalledTimes(1);
    expect(Order.updateOne).toHaveBeenCalledWith(
      { _id: "o1", orderStatus: "Courier", "courier.lastAutoStatus": null },
      { $set: { orderStatus: "Delivered", followUp: null, "courier.lastAutoStatus": "Delivered" } },
    );
    expect(logAudit).toHaveBeenCalledTimes(1);
    expect(logAudit.mock.calls[0][0]).toMatchObject({ action: "UPDATE", before: { orderStatus: "Courier" }, after: { orderStatus: "Delivered" } });
  });

  it("answers conflict with a note and no audit when the status changed under it", async () => {
    Order.findById.mockResolvedValue({ _id: "o1", orderStatus: "Shipped", courier: { lastAutoStatus: "Shipped" }, followUp: "u1" });
    Order.updateOne.mockResolvedValue({ matchedCount: 0 });
    ShipmentEvent.create.mockResolvedValue({});
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "conflict" });
    expect(Order.updateOne.mock.calls[0][0]).toEqual({ _id: "o1", orderStatus: "Shipped", "courier.lastAutoStatus": "Shipped" });
    expect(Order.updateOne.mock.calls[0][1].$set.followUp).toBe("u1");
    expect(ShipmentEvent.create.mock.calls[0][0]).toMatchObject({ dedupeKey: "auto-conflict-s1-Delivered" });
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("still answers applied when the note after the move fails", async () => {
    Order.findById.mockResolvedValue({ _id: "o1", orderStatus: "Courier", invoiceId: "I1" });
    Order.updateOne.mockResolvedValue({ matchedCount: 1 });
    ShipmentEvent.create.mockRejectedValue(new Error("down"));
    await expect(applyAutoStatus(SHIP)).resolves.toEqual({ result: "applied" });
    expect(console.warn).toHaveBeenCalledWith("[Courier:auto-status] note failed shipment=s1");
  });
});
