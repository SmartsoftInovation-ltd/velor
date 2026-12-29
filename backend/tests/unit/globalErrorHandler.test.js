const { customError } = require("../../src/lib/CustomError");

// Production shape of the error handler: courier errors must carry their `data`
// (shipmentId, reasons, fields, retryAt) to the client; nothing else may.
describe("globalErrorHandeler in production", () => {
  const envBackup = process.env.NODE_ENV;
  let globalErrorHandeler;

  beforeAll(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    process.env.NODE_ENV = "production";
    // Fresh copy of the handler with NODE_ENV already set
    jest.isolateModules(() => {
      ({ globalErrorHandeler } = require("../../src/lib/GlobalErrorHandeler"));
    });
  });
  afterAll(() => {
    process.env.NODE_ENV = envBackup;
    jest.restoreAllMocks();
  });

  const handle = (error) => {
    const res = { statusCode: null, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (body) => {
      res.body = body;
      return res;
    };
    globalErrorHandeler(error, {}, res, () => {});
    return res;
  };

  it("10. a coded courier error answers with its data", () => {
    const err = new customError("This order already has a shipment.", 409, "SHIPMENT_EXISTS");
    err.data = { shipmentId: "x" };
    const res = handle(err);
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      statusCode: 409, message: "This order already has a shipment.", code: "SHIPMENT_EXISTS", data: { shipmentId: "x" },
    });
  });

  it("10b. every courier error factory reaches the client with its code and data", () => {
    const errors = require("../../src/service/couriers/courierErrors");
    const id = { toString: () => "64b000000000000000000001" };

    expect(handle(errors.shipmentExists(id, "failed")).body).toEqual({
      statusCode: 409, message: "This order already has a shipment.", code: "SHIPMENT_EXISTS",
      data: { shipmentId: "64b000000000000000000001", status: "failed" },
    });

    const reasons = [{ code: "ORDER_STATUS", message: "m" }];
    expect(handle(errors.notEligible(reasons)).body).toEqual({
      statusCode: 422, message: "This order can't be booked yet.", code: "SHIPMENT_NOT_ELIGIBLE", data: { reasons },
    });

    expect(handle(errors.validationFailed({ "recipient.phone": "bad" })).body).toEqual({
      statusCode: 422, message: "Steadfast can't accept these details. Fix the highlighted fields.",
      code: "COURIER_VALIDATION_FAILED", data: { fields: { "recipient.phone": "bad" }, fieldSource: "local", shipmentId: null },
    });
    expect(handle(errors.validationFailed({ x: ["y"] }, { shipmentId: "s1", fieldSource: "provider", message: "From Steadfast" })).body)
      .toMatchObject({ message: "From Steadfast", data: { fields: { x: ["y"] }, fieldSource: "provider", shipmentId: "s1" } });

    expect(handle(errors.courierDisabled()).body).toEqual({
      statusCode: 503, message: "Courier booking is switched off right now.", code: "COURIER_DISABLED",
    });

    const limited = new customError("Slow down", 503, "COURIER_RATE_LIMITED");
    limited.data = { retryAt: "2026-12-24T00:00:00.000Z" };
    expect(errors.withShipment(limited, id)).toBe(limited);
    expect(handle(limited).body.data).toEqual({ retryAt: "2026-12-24T00:00:00.000Z", shipmentId: "64b000000000000000000001" });
    expect(errors.withShipment(new customError("x", 502, "COURIER_UNAVAILABLE"), "s2").data).toEqual({ shipmentId: "s2" });
  });

  it("11. no code means no data; a non-plain data object is dropped", () => {
    const noCode = new customError("Nope", 400);
    noCode.data = { secret: "y" };
    expect(handle(noCode).body).toEqual({ statusCode: 400, message: "Nope" });

    const arrayData = new customError("Nope", 400, "SOME_CODE");
    arrayData.data = ["a"];
    expect(handle(arrayData).body).toEqual({ statusCode: 400, message: "Nope", code: "SOME_CODE" });

    const nullData = new customError("Nope", 400, "SOME_CODE");
    expect(handle(nullData).body).toEqual({ statusCode: 400, message: "Nope", code: "SOME_CODE" });
  });

  it("11b. a non-operational error gives the generic message and no data", () => {
    const err = new Error("boom: internal detail");
    err.data = { internal: true };
    const res = handle(err);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ statusCode: 500, message: "Something went wrong , please try agin later !!" });
  });
});
