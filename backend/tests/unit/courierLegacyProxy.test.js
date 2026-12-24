const mongoose = require("mongoose");
const settings = require("../../src/settings/settings.service");
const shipmentService = require("../../src/service/couriers/shipment.service");
const shipmentController = require("../../src/controller/shipment.controller");
const { customError } = require("../../src/lib/CustomError");
const { proxySteadfastBulk } = require("../../src/middleware/courierLegacyProxy.middleware");

// The bulk proxy's row building, with the shipment service stubbed (the routes themselves
// are covered end to end in integration/courier.test.js).
describe("legacy bulk proxy rows", () => {
  const id = () => String(new mongoose.Types.ObjectId());
  const reqFor = (ids) => ({ body: { orderIds: ids }, user: { _id: "u1", name: "Staff" } });
  const resFake = () => ({ set: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() });

  beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(settings, "getSettings").mockResolvedValue({ steadfast: { courierV2: true } });
    jest.spyOn(shipmentController, "auditBooking").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it("a booking without a tracking code yet answers trackingId null; an error without a code answers code null", async () => {
    const [a, b] = [id(), id()];
    jest.spyOn(shipmentService, "bookOne")
      .mockResolvedValueOnce({ shipment: { invoice: "SL-1", status: "unknown_booking" } })
      .mockRejectedValueOnce(new customError("Order not found", 404));
    const res = resFake();
    const next = jest.fn();
    await proxySteadfastBulk(reqFor([a, b]), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].data).toEqual([
      { orderId: a, invoice: "SL-1", trackingId: null, status: "unknown_booking" },
      { orderId: b, error: "Order not found", code: null },
    ]);
  });

  it("a bug (not a courier error) is passed on as an error, never turned into a row", async () => {
    jest.spyOn(shipmentService, "bookOne").mockRejectedValueOnce(new TypeError("bug"));
    const res = resFake();
    const next = jest.fn();
    await proxySteadfastBulk(reqFor([id()]), res, next);
    expect(next).toHaveBeenCalledWith(expect.any(TypeError));
    expect(res.json).not.toHaveBeenCalled();
  });
});
