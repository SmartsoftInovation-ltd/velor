const fs = require("fs");
const path = require("path");
const fx = require("../fixtures/steadfast");

const EXPECTED = [
  "ping", "booking_input.sample", "create_order.request", "create_order.success",
  "create_order.service_alert", "create_order.400_errors", "create_order.401",
  "create_order.403_kyc", "create_order.422", "create_order.429_lockout",
  "create_order.suspended", "create_order.unavailable_retryable", "create_order.duplicate",
  "bulk_extended.mixed", "bulk_extended.duplicate", "bulk_extended.success_without_id", "bulk_legacy.mixed", "status_by_invoice", "trackings",
  "parcel_states.return_requests", "balance", "balance.negative", "return.created",
  "return.422", "payments.list",
];
const NO_STATUS = ["booking_input.sample", "create_order.request"];

describe("Steadfast fixtures", () => {
  it("lists every fixture", () => {
    expect(EXPECTED).toHaveLength(25);
    expect(fx.fixtureNames()).toEqual(expect.arrayContaining(EXPECTED));
  });

  it("has a valid source and an integer httpStatus on responses", () => {
    for (const name of fx.fixtureNames()) {
      const f = fx.loadFixture(name);
      expect(["S4", "inferred"]).toContain(f.source);
      if (!NO_STATUS.includes(name)) expect(Number.isInteger(f.httpStatus)).toBe(true);
    }
  });

  it("returns deep copies", () => {
    const a = fx.loadFixture("create_order.success");
    a.body.status = 999;
    expect(fx.loadFixture("create_order.success").body.status).toBe(200);
  });

  it("throws on an unknown fixture", () => {
    expect(() => fx.loadFixture("nope")).toThrow(/Unknown Steadfast fixture/);
  });

  it("builds a status fixture", () => {
    expect(fx.statusFixture("hold").body).toEqual({ status: 200, delivery_status: "hold" });
  });

  it("exposes the status lists", () => {
    expect(fx.S4_STATUSES).toHaveLength(12);
    expect(fx.S4_STATUSES.filter((s) => s.endsWith("_approval_pending"))).toHaveLength(4);
    expect(fx.S4_RETURN_STATUSES).toHaveLength(6);
    for (const s of fx.S4_RETURN_STATUSES) {
      expect(/proccessing|rider_assigned|received/.test(s)).toBe(true);
    }
  });

  it("loads the html gateway error", () => {
    expect(fx.htmlGatewayError().startsWith("<html>")).toBe(true);
  });

  it("holds no credentials", () => {
    const dir = path.join(__dirname, "../fixtures/steadfast");
    const files = fs.readdirSync(dir).filter((f) => f !== "index.js");
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      for (const bad of [fx.TEST_KEYS.apiKey, fx.TEST_KEYS.secretKey, "Api-Key", "Secret-Key"]) {
        expect(text).not.toContain(bad);
      }
    }
  });
});
