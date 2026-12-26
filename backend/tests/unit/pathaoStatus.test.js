const {
  EVENT_TABLE, SLUG_TABLE, mapEvent, mapStatus, shouldApply,
} = require("../../src/service/couriers/providers/pathao/pathaoStatus");
const { SHIPMENT_STATUSES, SHIPMENT_BUCKETS } = require("../../src/service/couriers/providers/CourierProvider");
const { webhookNames, webhookFixture } = require("../fixtures/pathao");
const nock = require("nock");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

// This file makes no HTTP call; a slip must fail instead of reaching a real Pathao host
nock.disableNetConnect();

// event: [status, bucket, final, rank]
const EXPECTED = {
  "order.created": ["booked", "booked", false, 10],
  "order.pickup-requested": ["booked", "booked", false, 11],
  "order.assigned-for-pickup": ["booked", "booked", false, 12],
  "order.pickup-failed": ["exception", "exception", false, 13],
  "order.pickup-cancelled": ["cancelled", "final", true, 90],
  "order.picked": ["in_transit", "in_transit", false, 20],
  "order.at-the-sorting-hub": ["in_transit", "in_transit", false, 21],
  "order.in-transit": ["in_transit", "in_transit", false, 22],
  "order.received-at-last-mile-hub": ["in_transit", "in_transit", false, 23],
  "order.assigned-for-delivery": ["in_transit", "in_transit", false, 24],
  "order.on-hold": ["on_hold", "in_transit", false, 25],
  "order.delivery-failed": ["on_hold", "in_transit", false, 25],
  "order.delivered": ["delivered", "final", true, 50],
  "order.partial-delivery": ["partially_delivered", "final", true, 50],
  "order.exchanged": ["delivered", "final", true, 50],
  "order.returned": ["cancelled", "returning", true, 60],
  "order.paid-return": ["cancelled", "returning", true, 60],
  "order.return-id-created": [null, "returning", true, 70],
  "order.return-in-transit": [null, "returning", true, 71],
  "order.returned-to-merchant": [null, "returned", true, 80],
};
const NO_STATUS = ["order.updated", "order.paid", "store.created", "store.updated"];

describe("pathaoStatus tables", () => {
  it("covers all 24 webhook fixtures", () => {
    const events = webhookNames().map((n) => webhookFixture(n.replace("webhooks/", "")).body.event).sort();
    expect(events).toHaveLength(24);
    expect(events).toEqual([...Object.keys(EXPECTED), ...NO_STATUS].sort());
    expect(Object.keys(EVENT_TABLE).sort()).toEqual(events);
  });

  it.each(Object.entries(EXPECTED))("%s maps per status-lifecycle", (event, [status, bucket, final, rank]) => {
    const m = mapEvent(event);
    expect(m).toMatchObject({ status, bucket, final, rank, recognised: true });
    if (status) expect(SHIPMENT_STATUSES).toContain(status);
    expect(SHIPMENT_BUCKETS).toContain(bucket);
  });

  it.each(NO_STATUS)("%s changes no status", (event) => {
    expect(mapEvent(event)).toMatchObject({ status: null, bucket: null, final: false, rank: null, recognised: true });
  });

  it("every fixture event maps without throwing", () => {
    for (const n of webhookNames()) {
      const body = webhookFixture(n.replace("webhooks/", "")).body;
      expect(mapEvent(body.event).recognised).toBe(true);
    }
  });

  it("sets flags", () => {
    expect(mapEvent("order.delivery-failed").flags).toEqual({ deliveryFailed: true, exchange: false, awaitsReturn: false });
    expect(mapEvent("order.exchanged").flags).toEqual({ deliveryFailed: false, exchange: true, awaitsReturn: true });
    for (const e of ["order.partial-delivery", "order.returned", "order.paid-return"]) {
      expect(mapEvent(e).flags.awaitsReturn).toBe(true);
    }
    expect(mapEvent("order.delivered").flags).toEqual({ deliveryFailed: false, exchange: false, awaitsReturn: false });
    expect(mapEvent("order.pickup-cancelled").flags.awaitsReturn).toBe(false);
  });

  it("sets the return stage on return events only", () => {
    expect(mapEvent("order.returned").returnStage).toBe("processing");
    expect(mapEvent("order.paid-return").returnStage).toBe("processing");
    expect(mapEvent("order.returned-to-merchant").returnStage).toBe("received");
    expect(mapEvent("order.delivered").returnStage).toBeUndefined();
  });

  it("returns fresh objects (callers cannot corrupt the table)", () => {
    const a = mapEvent("order.created");
    a.flags.exchange = true;
    a.rank = 999;
    expect(mapEvent("order.created").rank).toBe(10);
    expect(mapEvent("order.created").flags.exchange).toBe(false);
  });

  it("trims the event name", () => {
    expect(mapEvent("  order.picked ").rank).toBe(20);
  });

  it.each([["order.nonsense"], [""], [null], [undefined], [42], [{}], ["__proto__"], ["constructor"]])(
    "unknown %p is unrecognised, no throw", (event) => {
      expect(mapEvent(event)).toMatchObject({ status: null, bucket: null, final: false, rank: null, recognised: false });
    },
  );
});

describe("mapStatus (order_status_slug)", () => {
  it("maps Pending to booked rank 10", () => {
    expect(SLUG_TABLE).toHaveProperty("Pending");
    expect(mapStatus("Pending")).toMatchObject({ status: "booked", bucket: "booked", final: false, rank: 10, recognised: true });
    expect(mapStatus(" pending ").recognised).toBe(true);
  });
  it.each([["Delivered"], [""], [null], [undefined], [7], ["constructor"]])("%p changes nothing", (slug) => {
    expect(mapStatus(slug)).toMatchObject({ status: null, bucket: null, rank: null, recognised: false });
  });
});

describe("shouldApply", () => {
  const T1 = "2026-01-01T10:00:00+00:00";
  const T2 = "2026-01-01T11:00:00+00:00";
  const at = (event, timestamp) => ({ ...mapEvent(event), timestamp });

  it("applies the first event", () => {
    expect(shouldApply(null, at("order.created", T1))).toBe(true);
    expect(shouldApply({ rank: null }, at("order.created", T1))).toBe(true);
  });
  it("applies a higher rank", () => {
    expect(shouldApply(at("order.picked", T2), at("order.in-transit", T1))).toBe(true);
  });
  it("rejects a lower rank, even if newer", () => {
    expect(shouldApply(at("order.in-transit", T1), at("order.picked", T2))).toBe(false);
  });
  it("equal rank: newer applies, older and same do not", () => {
    expect(shouldApply(at("order.on-hold", T1), at("order.delivery-failed", T2))).toBe(true);
    expect(shouldApply(at("order.on-hold", T2), at("order.delivery-failed", T1))).toBe(false);
    expect(shouldApply(at("order.on-hold", T1), at("order.delivery-failed", T1))).toBe(false);
  });
  it("equal rank with missing or invalid timestamps", () => {
    expect(shouldApply(at("order.on-hold", undefined), at("order.delivery-failed", T1))).toBe(true);
    expect(shouldApply(at("order.on-hold", "garbage"), at("order.delivery-failed", T1))).toBe(true);
    expect(shouldApply(at("order.on-hold", T1), at("order.delivery-failed", undefined))).toBe(false);
    expect(shouldApply(at("order.on-hold", T1), at("order.delivery-failed", "garbage"))).toBe(false);
  });
  it("a return event applies after a final status (returns keep final status)", () => {
    expect(shouldApply(at("order.delivered", T2), at("order.returned", T1))).toBe(true);
    expect(shouldApply(at("order.partial-delivery", T1), at("order.return-id-created", T2))).toBe(true);
    expect(shouldApply(at("order.returned", T1), at("order.returned-to-merchant", T2))).toBe(true);
  });
  it("a non-return event does not apply after final", () => {
    expect(shouldApply(at("order.delivered", T1), at("order.in-transit", T2))).toBe(false);
  });
  it("exception may move to any higher rank", () => {
    expect(shouldApply(at("order.pickup-failed", T1), at("order.picked", T2))).toBe(true);
  });
  it("never applies an event without a rank", () => {
    expect(shouldApply(at("order.created", T1), at("order.updated", T2))).toBe(false);
    expect(shouldApply(null, mapEvent("nope"))).toBe(false);
    expect(shouldApply(null, null)).toBe(false);
  });
});
