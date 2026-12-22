const { formatCallLine, logCall, maskPhone, redact } = require("../../src/service/couriers/courierLog");

describe("courierLog", () => {
  afterEach(() => jest.restoreAllMocks());

  test("formatCallLine success", () => {
    expect(
      formatCallLine({ provider: "steadfast", operation: "create_order", httpStatus: 200, ms: 123.4, shipmentId: "abc" })
    ).toBe("[Courier:steadfast] create_order 200 123ms shipment=abc");
  });

  test("formatCallLine error with code and attempt", () => {
    const line = formatCallLine({
      provider: "steadfast", operation: "create_order", httpStatus: null, ms: 0,
      errorCode: "COURIER_UNAVAILABLE", attempt: 2,
    });
    expect(line.endsWith("ERR 0ms shipment=- code=COURIER_UNAVAILABLE attempt=2")).toBe(true);
  });

  test("logCall uses log on success and warn on error, one string arg", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    logCall({ provider: "steadfast", operation: "status", httpStatus: 200, ms: 5 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]).toHaveLength(1);
    expect(typeof log.mock.calls[0][0]).toBe("string");
    expect(warn).not.toHaveBeenCalled();
    logCall({ provider: "steadfast", operation: "status", httpStatus: 500, ms: 5, errorCode: "COURIER_UNAVAILABLE" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toHaveLength(1);
    expect(typeof warn.mock.calls[0][0]).toBe("string");
    expect(log).toHaveBeenCalledTimes(1);
  });

  test("redact masks secrets and phones without mutating input", () => {
    const input = {
      "Api-Key": "k",
      headers: { "Secret-Key": "s", Authorization: "Bearer t" },
      recipient_phone: "01712345678",
      nested: [{ token: "x", note: "ok" }],
    };
    const copy = JSON.parse(JSON.stringify(input));
    expect(redact(input)).toEqual({
      "Api-Key": "[redacted]",
      headers: { "Secret-Key": "[redacted]", Authorization: "[redacted]" },
      recipient_phone: "01*******78",
      nested: [{ token: "[redacted]", note: "ok" }],
    });
    expect(input).toEqual(copy);
  });

  test("redact edge cases", () => {
    expect(redact(Buffer.from("a"))).toBe("[object]");
    expect(redact(new Error("x"))).toBe("[object]");
    expect(redact("plain")).toBe("plain");
    expect(redact(null)).toBeNull();
    let deep = { v: "leaf" };
    for (let i = 0; i < 10; i++) deep = { n: deep };
    expect(JSON.stringify(redact(deep))).toContain('"[depth]"');
  });

  test("maskPhone short value unchanged", () => {
    expect(maskPhone("123")).toBe("123");
    expect(maskPhone("01712345678")).toBe("01*******78");
  });
});
