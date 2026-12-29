const { toShipmentDto, toEventDto } = require("../../src/service/couriers/shipmentDto");
const { steadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");

// The exact key set of the dashboard `Shipment` type (dashbaord/src/components/courier/types.ts)
const SHIPMENT_KEYS = [
  "id", "orderId", "invoice", "provider", "status", "bucket", "providerStatus", "consignmentId", "trackingCode",
  "trackingUrl", "pendingConsignmentId", "recipient", "codAmount", "codCollected", "deliveryCharge", "deliveryType", "flags", "serviceAlert",
  "error", "actions", "returnReceivedAt", "lastSyncedAt", "createdAt", "createdBy",
  // P4: provider-neutral fees, payout, return progress and the last signed webhook
  "fees", "payout", "returnProgress", "lastWebhookAt",
].sort();

const ID = "64b000000000000000000001";
const ORDER = "64b000000000000000000002";
const USER = "64b000000000000000000003";
const at = (s) => new Date(s);

const shipment = (over = {}) => ({
  _id: ID,
  order: ORDER,
  provider: "steadfast",
  invoice: "SL-1A2B3C4D",
  attempt: 1,
  status: "booked",
  active: true,
  providerStatus: "in_review",
  consignmentId: "1424107",
  trackingCode: "15BAEB8A",
  trackingLink: "https://steadfast.com.bd/t/15BAEB8A",
  recipient: { name: "Rahim Uddin", phone: "01712345678", altPhone: null, email: null, address: "House 12" },
  codAmount: 1060,
  codOverride: { original: 1100, reason: "discount", by: USER },
  deliveryType: "home",
  deliveryCharge: null,
  codCollected: null,
  cancelRequest: null,
  providerCancelRequest: null,
  returnRequest: null,
  returnProgress: null,
  serviceAlert: null,
  error: null,
  bookedAt: at("2026-12-20T10:00:00Z"),
  sync: { lastPolledAt: null, stale: false, failures: 0 },
  createdAt: at("2026-12-20T09:59:00Z"),
  createdBy: { _id: USER, name: "Karim" },
  ...over,
});
const opts = (can = () => true) => ({ provider: steadfastProvider, can });

describe("toShipmentDto", () => {
  it("7. a booked shipment gives bucket booked, the tracking URL, server-side actions and the dashboard key set", () => {
    const dto = toShipmentDto(shipment(), opts());
    expect(Object.keys(dto).sort()).toEqual(SHIPMENT_KEYS);
    expect(dto).toMatchObject({
      id: ID, orderId: ORDER, invoice: "SL-1A2B3C4D", provider: "steadfast", status: "booked", bucket: "booked",
      providerStatus: "in_review", consignmentId: "1424107", trackingCode: "15BAEB8A",
      trackingUrl: "https://steadfast.com.bd/t/15BAEB8A",
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12" },
      codAmount: 1060, codCollected: null, deliveryCharge: null, deliveryType: "home",
      serviceAlert: null, error: null,
      lastSyncedAt: "2026-12-20T10:00:00.000Z", createdAt: "2026-12-20T09:59:00.000Z",
      createdBy: { id: USER, name: "Karim" },
    });
    expect(Object.keys(dto.recipient).sort()).toEqual(["address", "name", "phone"]);
    expect(dto.flags).toEqual({
      cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false,
      deliveryFailed: false, exchange: false, awaitsReturn: false,
    });
    // Steadfast's returnRequest capability is "recall", so a booked parcel can be recalled
    expect(dto.actions).toEqual({ canRefresh: true, canRetry: false, canCancelRequest: true, canRecall: true, canReceive: false, canCheck: false, canResolve: false });
  });

  it("7b. actions follow the permissions they need", () => {
    const calls = [];
    const can = (module, action) => {
      calls.push(`${module}:${action}`);
      return false;
    };
    const dto = toShipmentDto(shipment(), opts(can));
    expect(dto.actions).toEqual({
      canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false, canCheck: false, canResolve: false,
    });
    expect(calls).toEqual(expect.arrayContaining(["courier-delivery:edit"]));
  });

  it("7c. the default can() grants nothing; an unpopulated creator gives null", () => {
    const dto = toShipmentDto(shipment({ createdBy: USER }), { provider: steadfastProvider });
    expect(dto.createdBy).toBeNull();
    expect(Object.values(dto.actions).every((v) => v === false)).toBe(true);
  });

  it("8. a failed shipment has no bucket and canRetry follows courier-delivery:add", () => {
    const failed = shipment({
      status: "failed", active: false, providerStatus: null, consignmentId: null, trackingCode: null, trackingLink: null,
      bookedAt: null, error: { code: "COURIER_VALIDATION_FAILED", message: "Bad phone", fields: { recipient_phone: ["x"] }, httpStatus: 422, at: new Date() },
    });
    const allowed = toShipmentDto(failed, opts((m, a) => m === "courier-delivery" && a === "add"));
    expect(allowed.bucket).toBeNull();
    expect(allowed.actions).toEqual({
      canRefresh: false, canRetry: true, canCancelRequest: false, canRecall: false, canReceive: false, canCheck: false, canResolve: false,
    });
    expect(allowed.error).toEqual({ code: "COURIER_VALIDATION_FAILED", message: "Bad phone", fields: { recipient_phone: ["x"] } });
    expect(allowed.lastSyncedAt).toBeNull();
    expect(toShipmentDto(failed, opts(() => false)).actions.canRetry).toBe(false);
  });

  it("8b. a Steadfast unknown_booking has no bucket; only Check again is on", () => {
    const dto = toShipmentDto(shipment({ status: "unknown_booking", providerStatus: null, consignmentId: null }), opts());
    expect(dto.bucket).toBeNull();
    expect(dto.actions).toEqual({
      canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false, canCheck: true, canResolve: false,
    });
    // Check again needs courier-delivery:edit
    expect(toShipmentDto(shipment({ status: "booking" }), opts((m, a) => a === "add")).actions.canCheck).toBe(false);
  });

  it("8c. a Pathao unknown_booking can be resolved (courier-delivery:add), never checked; a booked one is refreshable (P4)", () => {
    const { pathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
    const unknown = shipment({ provider: "pathao", status: "unknown_booking", providerStatus: null, consignmentId: null });
    const dto = toShipmentDto(unknown, { provider: pathaoProvider, can: () => true });
    expect(dto.actions).toMatchObject({ canCheck: false, canResolve: true, canRefresh: false });
    expect(toShipmentDto(unknown, { provider: pathaoProvider, can: (m, a) => a === "edit" }).actions.canResolve).toBe(false);
    expect(toShipmentDto(shipment({ provider: "pathao", status: "booking" }), { provider: pathaoProvider, can: () => true }).actions)
      .toMatchObject({ canCheck: false, canResolve: false });
    const booked = toShipmentDto(shipment({ provider: "pathao", providerStatus: "Pending" }), { provider: pathaoProvider, can: () => true });
    // P4: every courier reads its status on demand (Pathao: order info)
    expect(booked.actions.canRefresh).toBe(true);
    expect(toShipmentDto(shipment({ provider: "pathao", providerStatus: "Pending" }), { provider: pathaoProvider, can: () => false }).actions.canRefresh).toBe(false);
  });

  // Review L5: an action a courier does not support is never offered for it
  it("8d. a booked Pathao parcel offers no cancel request or recall, even with every permission; refresh it does (P4)", () => {
    const { pathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
    const booked = toShipmentDto(shipment({ provider: "pathao", providerStatus: "Pending" }), { provider: pathaoProvider, can: () => true });
    expect(booked.actions).toMatchObject({ canCancelRequest: false, canRefresh: true, canRecall: false });
    // Steadfast keeps them
    expect(toShipmentDto(shipment(), { provider: steadfastProvider, can: () => true }).actions)
      .toMatchObject({ canCancelRequest: true, canRefresh: true, canRecall: true });
  });

  it("9. awaiting approval maps through the provider; internals never leak", () => {
    const dto = toShipmentDto(
      shipment({
        status: "awaiting_approval", providerStatus: "delivered_approval_pending",
        error: { code: "X", message: "y", httpStatus: 502, at: new Date() },
        sync: { lastPolledAt: at("2026-12-21T08:00:00Z"), stale: true },
      }),
      opts(),
    );
    expect(dto.bucket).toBe("awaiting_approval");
    expect(dto.error).toEqual({ code: "X", message: "y", fields: null });
    expect(dto.flags.stale).toBe(true);
    expect(dto.lastSyncedAt).toBe("2026-12-21T08:00:00.000Z");
    expect(dto).not.toHaveProperty("codOverride");
    expect(dto).not.toHaveProperty("sync");
    expect(dto.error).not.toHaveProperty("httpStatus");
    const json = JSON.stringify(dto);
    expect(json).not.toContain("codOverride");
    expect(json).not.toContain("httpStatus");
    expect(json).not.toContain('"sync"');
    expect(json).not.toContain("altPhone");
  });

  it("9b. internal error codes reach the client as COURIER_UNAVAILABLE; public codes pass through", () => {
    for (const code of ["COURIER_DUPLICATE_INVOICE", "COURIER_NOT_FOUND", "FINALIZE_FAILED"]) {
      const stored = { code, message: "Stored text", fields: null, httpStatus: null, at: new Date() };
      const dto = toShipmentDto(shipment({ status: "failed", active: false, error: stored }), opts());
      expect(dto.error).toEqual({ code: "COURIER_UNAVAILABLE", message: "Stored text", fields: null });
      expect(stored.code).toBe(code);
      expect(JSON.stringify(dto)).not.toContain(code);
    }
    const pub = toShipmentDto(shipment({ error: { code: "COURIER_AUTH_FAILED", message: "m" } }), opts());
    expect(pub.error.code).toBe("COURIER_AUTH_FAILED");
  });

  it("flags show a staff cancel request, the provider's cancel request, return status and progress", () => {
    const dto = toShipmentDto(
      shipment({
        cancelRequest: { at: new Date(), by: USER, reason: "customer" },
        providerCancelRequest: { externalId: "9", reasonId: "1", reason: "Wrong", note: null, verifyStatus: "pending", requestedAt: at("2026-12-22T00:00:00Z"), syncedAt: new Date() },
        returnRequest: { externalId: "r1", status: "pending", reason: "x", at: new Date(), by: USER },
        returnProgress: { providerStatus: "cancelled_return_proccessing", at: new Date() },
        serviceAlert: { code: "SA1", message: "Hub closed", at: new Date() },
      }),
      opts(),
    );
    expect(dto.flags).toEqual({
      cancelRequested: true,
      providerCancelRequest: { reason: "Wrong", note: null, verifyStatus: "pending", requestedAt: "2026-12-22T00:00:00.000Z" },
      returnStatus: "pending",
      returnProgress: "cancelled_return_proccessing",
      stale: false,
      deliveryFailed: false,
      exchange: false,
      awaitsReturn: false,
    });
    expect(dto.serviceAlert).toEqual({ code: "SA1", message: "Hub closed" });
    expect(dto.actions.canCancelRequest).toBe(false);
  });

  it("canRecall needs a recall-capable provider, a live status, no return yet and courier-return:add", () => {
    const recallProvider = { mapStatus: (s) => steadfastProvider.mapStatus(s), capabilities: () => ({ returnRequest: "recall" }) };
    const can = (m, a) => m === "courier-return" && a === "add";
    expect(toShipmentDto(shipment(), { provider: recallProvider, can }).actions.canRecall).toBe(true);
    expect(toShipmentDto(shipment({ status: "delivered", providerStatus: "delivered" }), { provider: recallProvider, can }).actions.canRecall).toBe(false);
    expect(toShipmentDto(shipment({ returnProgress: { providerStatus: "x" } }), { provider: recallProvider, can }).actions.canRecall).toBe(false);
    expect(toShipmentDto(shipment(), { provider: recallProvider, can: () => false }).actions.canRecall).toBe(false);
  });

  it("the provider defaults to the shipment's own provider", () => {
    expect(toShipmentDto(shipment()).bucket).toBe("booked");
  });
});

describe("sparse documents", () => {
  it("fills every missing optional field with null or its default, and accepts a populated order", () => {
    const dto = toShipmentDto({
      _id: ID, order: { _id: ORDER }, provider: "steadfast", invoice: "I-1", status: "booking", codAmount: 0,
      providerCancelRequest: { reason: "r" }, serviceAlert: { code: undefined }, error: { code: undefined },
      returnRequest: { status: undefined }, returnProgress: {},
    }, opts());
    expect(dto).toMatchObject({
      orderId: ORDER, bucket: null, providerStatus: null, consignmentId: null, trackingCode: null, trackingUrl: null,
      recipient: { name: null, phone: null, address: null }, deliveryCharge: null, deliveryType: "home",
      codCollected: null, lastSyncedAt: null, createdAt: null, createdBy: null,
      serviceAlert: { code: null, message: null },
      error: { code: null, message: null, fields: null },
    });
    expect(dto.flags).toEqual({
      cancelRequested: false, returnStatus: null, returnProgress: null, stale: false,
      providerCancelRequest: { reason: "r", note: null, verifyStatus: null, requestedAt: null },
      deliveryFailed: false, exchange: false, awaitsReturn: false,
    });
    expect(dto).toMatchObject({
      fees: { quoted: null, quotedAt: null, codPercentage: null, actual: null, difference: null },
      payout: null, lastWebhookAt: null,
    });
  });

  it("an event with no occurredAt, actor name or user id degrades to nulls", () => {
    expect(toEventDto({ _id: ID, type: "sync", source: "system", occurredAt: null, actor: {} })).toMatchObject({
      occurredAt: null, providerStatus: null, actor: { id: null, name: null },
    });
  });
});

describe("toEventDto", () => {
  it("maps an event field by field", () => {
    const event = {
      _id: "64b0000000000000000000aa", shipment: ID, order: ORDER, type: "booking", source: "dashboard",
      status: "booked", providerStatus: "in_review", text: "Booked", occurredAt: at("2026-12-20T10:00:00Z"),
      dedupeKey: "booking:booked", actor: { userId: USER, name: "Karim" },
    };
    expect(toEventDto(event)).toEqual({
      id: "64b0000000000000000000aa", type: "booking", source: "dashboard", status: "booked",
      providerStatus: "in_review", text: "Booked", occurredAt: "2026-12-20T10:00:00.000Z", actor: { id: USER, name: "Karim" },
    });
    expect(toEventDto({ ...event, actor: null, status: undefined, text: undefined }).actor).toBeNull();
    expect(toEventDto({ ...event, actor: null, status: undefined }).status).toBeNull();
  });
});

describe("isRecallable / isReceivable (F19) and notEligible's message", () => {
  const { isRecallable, isReceivable } = require("../../src/service/couriers/shipmentDto");
  const { notEligible } = require("../../src/service/couriers/courierErrors");

  it("a recall needs an undelivered status, no request and no return under way", () => {
    expect(isRecallable({ status: "in_transit" })).toBe(true);
    expect(isRecallable({ status: "delivered" })).toBe(false);
    expect(isRecallable({ status: "booked", returnRequest: { status: "pending" } })).toBe(false);
    expect(isRecallable({ status: "on_hold", returnProgress: { providerStatus: "x" } })).toBe(false);
  });

  it("a receive needs a returned parcel that was not received yet", () => {
    expect(isReceivable({ status: "cancelled" })).toBe(true);
    expect(isReceivable({ status: "partially_delivered" })).toBe(true);
    expect(isReceivable({ status: "in_transit", returnRequest: { status: "completed" } })).toBe(true);
    expect(isReceivable({ status: "cancelled", returnReceivedAt: new Date() })).toBe(false);
    expect(isReceivable({ status: "delivered" })).toBe(false);
  });

  it("notEligible keeps the booking message unless one is given", () => {
    expect(notEligible([]).message).toBe("This order can't be booked yet.");
    expect(notEligible([], "This parcel can't be recalled.").message).toBe("This parcel can't be recalled.");
  });
});

describe("toShipmentDto: returns (Sprint 5 Task 8)", () => {
  it("always carries returnReceivedAt, and orderDeleted only when the caller passes it", () => {
    expect(toShipmentDto(shipment(), opts()).returnReceivedAt).toBeNull();
    expect(toShipmentDto(shipment({ returnReceivedAt: at("2026-12-21T10:00:00Z") }), opts()).returnReceivedAt).toBe("2026-12-21T10:00:00.000Z");
    expect("orderDeleted" in toShipmentDto(shipment(), opts())).toBe(false);
    expect(toShipmentDto(shipment(), { ...opts(), orderDeleted: false }).orderDeleted).toBe(false);
    expect(toShipmentDto(shipment(), { ...opts(), orderDeleted: true }).orderDeleted).toBe(true);
  });

  it("canReceive needs a returned parcel, no earlier receive and courier-return edit", () => {
    const only = (module, action) => (m, a) => m === module && a === action;
    const cancelled = shipment({ status: "cancelled" });
    expect(toShipmentDto(cancelled, opts(only("courier-return", "edit"))).actions.canReceive).toBe(true);
    expect(toShipmentDto(cancelled, opts(only("courier-return", "view"))).actions.canReceive).toBe(false);
    expect(toShipmentDto(shipment({ status: "partially_delivered" }), opts()).actions.canReceive).toBe(true);
    expect(toShipmentDto(shipment({ returnRequest: { status: "completed" } }), opts()).actions.canReceive).toBe(true);
    expect(toShipmentDto(shipment({ returnRequest: { status: "pending" } }), opts()).actions.canReceive).toBe(false);
    expect(toShipmentDto(shipment({ status: "cancelled", returnReceivedAt: new Date() }), opts()).actions.canReceive).toBe(false);
    expect(toShipmentDto(shipment(), opts()).actions.canReceive).toBe(false);
  });
});
