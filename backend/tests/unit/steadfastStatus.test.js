const { SHIPMENT_STATUSES, SHIPMENT_BUCKETS } = require("../../src/service/couriers/providers/CourierProvider");
const {
  STEADFAST_STATUSES, STEADFAST_RETURN_STATUSES, APPROVAL_PENDING_STATUSES, mapStatus, isReturnStatus,
} = require("../../src/service/couriers/providers/steadfast/steadfastStatus");
const { S4_STATUSES, S4_RETURN_STATUSES } = require("../fixtures/steadfast");

const row = (providerStatus, status, bucket, final, confirmed, extra = {}) =>
  [providerStatus, { providerStatus, status, bucket, final, confirmed, recognised: true, ...extra }];

const ROWS = [
  row("in_review", "booked", "booked", false, true),
  row("pending", "in_transit", "in_transit", false, true),
  row("hold", "on_hold", "in_transit", false, true),
  row("delivered_approval_pending", "awaiting_approval", "awaiting_approval", false, false, { reportedOutcome: "delivered" }),
  row("partial_delivered_approval_pending", "awaiting_approval", "awaiting_approval", false, false, { reportedOutcome: "partially_delivered" }),
  row("cancelled_approval_pending", "awaiting_approval", "awaiting_approval", false, false, { reportedOutcome: "cancelled" }),
  row("unknown_approval_pending", "exception", "exception", false, false),
  row("delivered", "delivered", "final", true, true),
  row("partial_delivered", "partially_delivered", "final", true, true, { awaitsReturn: true }),
  row("cancelled", "cancelled", "final", true, true, { awaitsReturn: true }),
  row("exceptional", "exception", "exception", false, false),
  row("unknown", "exception", "exception", false, false),
  row("partial_delivered_return_proccessing", "partially_delivered", "returning", true, true, { returnProgress: { stage: "processing", origin: "partially_delivered" } }),
  row("partial_delivered_return_rider_assigned", "partially_delivered", "returning", true, true, { returnProgress: { stage: "rider_assigned", origin: "partially_delivered" } }),
  row("partial_delivered_return_received", "partially_delivered", "returned", true, true, { returnProgress: { stage: "received", origin: "partially_delivered" } }),
  row("cancelled_return_proccessing", "cancelled", "returning", true, true, { returnProgress: { stage: "processing", origin: "cancelled" } }),
  row("cancelled_return_rider_assigned", "cancelled", "returning", true, true, { returnProgress: { stage: "rider_assigned", origin: "cancelled" } }),
  row("cancelled_return_received", "cancelled", "returned", true, true, { returnProgress: { stage: "received", origin: "cancelled" } }),
];

describe("steadfastStatus", () => {
  it.each(S4_STATUSES)("recognises %s with a valid status", (s) => {
    const r = mapStatus(s);
    expect(r.recognised).toBe(true);
    expect(SHIPMENT_STATUSES).toContain(r.status);
    expect(SHIPMENT_BUCKETS).toContain(r.bucket);
  });

  it.each(APPROVAL_PENDING_STATUSES)("%s is never final or confirmed", (s) => {
    const r = mapStatus(s);
    expect(r.final).toBe(false);
    expect(r.confirmed).toBe(false);
    expect(r.bucket).not.toBe("final");
  });

  it.each(ROWS)("maps %s", (input, expected) => {
    expect(mapStatus(input)).toEqual(expected);
  });

  it("keeps the constants in step with the fixtures", () => {
    expect(STEADFAST_STATUSES).toEqual(S4_STATUSES);
    expect(STEADFAST_RETURN_STATUSES).toEqual(S4_RETURN_STATUSES);
    expect(APPROVAL_PENDING_STATUSES).toHaveLength(4);
    expect(Object.isFrozen(STEADFAST_STATUSES)).toBe(true);
    expect(Object.isFrozen(STEADFAST_RETURN_STATUSES)).toBe(true);
    expect(Object.isFrozen(APPROVAL_PENDING_STATUSES)).toBe(true);
  });

  it.each([
    ["cancelled_return_processing", "cancelled_return_processing"],
    ["shipped", "shipped"],
    ["", null],
    ["   ", null],
    [null, null],
    [undefined, null],
    [42, null],
  ])("maps unknown value %p to exception without throwing", (input, providerStatus) => {
    const r = mapStatus(input);
    expect(r).toMatchObject({ providerStatus, status: "exception", bucket: "exception", recognised: false, final: false, confirmed: false });
  });

  it("normalises case and whitespace", () => {
    expect(mapStatus("  Delivered ")).toEqual(mapStatus("delivered"));
    expect(mapStatus("  Delivered ").providerStatus).toBe("delivered");
  });

  it("isReturnStatus", () => {
    expect(isReturnStatus("cancelled_return_received")).toBe(true);
    expect(isReturnStatus("cancelled")).toBe(false);
  });

  it("returns a fresh object each call", () => {
    const a = mapStatus("cancelled_return_received");
    a.status = "x";
    a.returnProgress.stage = "x";
    expect(mapStatus("cancelled_return_received")).toEqual(ROWS.find((r) => r[0] === "cancelled_return_received")[1]);
  });
});

describe("steadfastStatus table guard", () => {
  it("refuses to load when a row uses a status outside the provider contract", () => {
    jest.isolateModules(() => {
      jest.doMock("../../src/service/couriers/providers/CourierProvider", () => ({
        SHIPMENT_STATUSES: ["booked"],
        SHIPMENT_BUCKETS: ["booked"],
      }));
      expect(() => require("../../src/service/couriers/providers/steadfast/steadfastStatus"))
        .toThrow(/outside the CourierProvider contract/);
    });
    jest.dontMock("../../src/service/couriers/providers/CourierProvider");
  });
});
