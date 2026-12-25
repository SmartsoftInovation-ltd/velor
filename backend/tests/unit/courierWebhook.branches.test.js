// Branch coverage for courierWebhook.service: every handler's optional fields and fallbacks.
// Models, the booking service and the queue are stubbed; the Steadfast parser is the real one.
jest.mock("../../src/models/courierWebhookEvent.model", () => ({ findById: jest.fn(), updateOne: jest.fn(), find: jest.fn() }));
jest.mock("../../src/models/shipment.model", () => ({ findOne: jest.fn(), findById: jest.fn(), findOneAndUpdate: jest.fn(), FINAL_STATUSES: ["delivered", "cancelled", "returned"] }));
jest.mock("../../src/models/shipmentEvent.model", () => ({ create: jest.fn() }));
jest.mock("../../src/service/couriers/shipment.service", () => ({ notify: jest.fn().mockResolvedValue() }));
jest.mock("../../src/service/couriers/shipmentSync.service", () => ({ isStaleUpdate: jest.fn().mockReturnValue(false) }));
jest.mock("../../src/queues/courier.queue", () => ({ enqueueSync: jest.fn().mockResolvedValue(true), enqueueWebhook: jest.fn(), enqueuePayoutsSync: jest.fn().mockResolvedValue(true) }));

const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const { isStaleUpdate } = require("../../src/service/couriers/shipmentSync.service");
const queue = require("../../src/queues/courier.queue");
const { processWebhookEvent, reenqueueUnprocessed } = require("../../src/service/couriers/courierWebhook.service");

const lean = (value) => ({ lean: () => Promise.resolve(value) });
const NOW = new Date("2026-06-01T10:00:00Z");
const now = () => NOW;
const SHIP = { _id: "s1", order: "o1", status: "booked", consignmentId: "100", invoice: "INV-1" };
const event = (body, over = {}) => ({ _id: "e1", authOk: true, dedupeKey: "dk", body, ...over });
const run = (body, over) => {
  CourierWebhookEvent.findById.mockReturnValue(lean(event(body, over)));
  return processWebhookEvent("e1", { now });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
  CourierWebhookEvent.updateOne.mockReturnValue(Promise.resolve({}));
  Shipment.findOne.mockReturnValue(lean(SHIP));
  Shipment.findOneAndUpdate.mockImplementation(() => lean({ ...SHIP, updated: true }));
  ShipmentEvent.create.mockResolvedValue({});
  isStaleUpdate.mockReturnValue(false);
});
afterEach(() => jest.restoreAllMocks());

describe("processWebhookEvent", () => {
  it("keeps the stored result of a processed event, with and without a shipment", async () => {
    CourierWebhookEvent.findById.mockReturnValue(lean(event({}, { processedAt: NOW, result: "applied", shipment: "s9" })));
    await expect(processWebhookEvent("e1")).resolves.toEqual({ result: "applied", shipmentId: "s9" });
    CourierWebhookEvent.findById.mockReturnValue(lean(event({}, { processedAt: NOW, result: "ignored" })));
    await expect(processWebhookEvent("e1")).resolves.toEqual({ result: "ignored", shipmentId: null });
  });

  it("ignores a missing event and an event that was not authenticated", async () => {
    CourierWebhookEvent.findById.mockReturnValue(lean(null));
    await expect(processWebhookEvent("e1")).resolves.toEqual({ result: "ignored", shipmentId: null });
    await expect(run({ notification_type: "delivery_status" }, { authOk: false })).resolves.toEqual({ result: "ignored", shipmentId: null });
  });

  it("marks the row as an error and rethrows a fixed message, even when marking fails", async () => {
    Shipment.findOne.mockImplementation(() => { throw new Error("boom: secret"); });
    CourierWebhookEvent.updateOne.mockReturnValue(Promise.reject(new Error("db down")));
    await expect(run({ notification_type: "delivery_status", consignment_id: 100 })).rejects.toThrow("Webhook processing failed");
    expect(console.warn).toHaveBeenCalledWith("[Courier:webhook] processing failed event=e1");
  });

  it("answers unrecognised, ignored types, and no shipment found (by invoice too)", async () => {
    await expect(run({ notification_type: "weird" })).resolves.toMatchObject({ result: "unrecognised" });
    await expect(run({ notification_type: "pickup_request" })).resolves.toMatchObject({ result: "ignored" });
    Shipment.findOne.mockReturnValue(lean(null));
    await expect(run({ notification_type: "delivery_status", consignment_id: 100, invoice: "INV-9" })).resolves.toMatchObject({ result: "ignored" });
    expect(Shipment.findOne).toHaveBeenCalledTimes(2);
    Shipment.findOne.mockClear();
    await expect(run({ notification_type: "delivery_status", invoice: "INV-9" })).resolves.toMatchObject({ result: "ignored" });
    expect(Shipment.findOne).toHaveBeenCalledTimes(1);
    Shipment.findOne.mockClear();
    await expect(run({ notification_type: "delivery_status" })).resolves.toMatchObject({ result: "ignored" });
    expect(Shipment.findOne).not.toHaveBeenCalled();
  });

  it("a payment request asks for one payouts sync in a ten-minute slot and records no shipment", async () => {
    await expect(run({ notification_type: "payment_request", payment_request_id: 4 })).resolves.toEqual({ result: "applied", shipmentId: null });
    expect(queue.enqueuePayoutsSync).toHaveBeenCalledWith({ slot: `hook-${Math.floor(NOW.getTime() / 600000)}` });
  });
});

describe("delivery_status", () => {
  const body = (extra = {}) => ({ notification_type: "delivery_status", consignment_id: 100, status: "delivered", ...extra });

  it("answers stale when the update is older, and when the conditional write finds nothing", async () => {
    isStaleUpdate.mockReturnValue(true);
    await expect(run(body())).resolves.toMatchObject({ result: "stale" });
    isStaleUpdate.mockReturnValue(false);
    Shipment.findOneAndUpdate.mockReturnValue(lean(null));
    await expect(run(body())).resolves.toMatchObject({ result: "stale" });
    expect(shipmentService.notify).not.toHaveBeenCalled();
  });

  it("without charge, amount or time it only stamps the webhook time", async () => {
    await expect(run(body({ status: "pending" }))).resolves.toMatchObject({ result: "applied" });
    const [filter, update] = Shipment.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: "s1" });
    expect(update).toEqual({ $set: { "sync.lastWebhookAt": NOW } });
    expect(ShipmentEvent.create.mock.calls[0][0]).toMatchObject({ text: "Steadfast says: pending", occurredAt: NOW });
  });

  it("with charge, a COD amount, a time and a tracking message it writes them and asks for a sync after the gap", async () => {
    const polled = new Date(NOW.getTime() - 10000);
    Shipment.findOne.mockReturnValue(lean({ ...SHIP, sync: { lastPolledAt: polled } }));
    Shipment.findOneAndUpdate.mockReturnValue(lean({ ...SHIP, sync: { lastPolledAt: polled } }));
    await run(body({ delivery_charge: 60, cod_amount: 500, updated_at: "2026-06-01 15:30:00", tracking_message: "Delivered ok" }));
    const [filter, update] = Shipment.findOneAndUpdate.mock.calls[0];
    expect(update.$set).toMatchObject({ deliveryCharge: 60, codCollected: 500 });
    // Steadfast's "2026-06-01 15:30:00" is Dhaka time (UTC+6)
    const sent = new Date("2026-06-01T09:30:00.000Z");
    expect(update.$max).toEqual({ "sync.providerUpdatedAt": sent });
    expect(filter).toEqual({ _id: "s1", $or: [{ "sync.providerUpdatedAt": null }, { "sync.providerUpdatedAt": { $lt: sent } }] });
    expect(ShipmentEvent.create.mock.calls[0][0].text).toContain("Delivered ok");
    expect(queue.enqueueSync).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reason: "webhook", delayMs: 50000 }));
  });

  it("does not revive a shipment whose polling has stopped, and a replayed duplicate note is fine", async () => {
    Shipment.findOneAndUpdate.mockReturnValue(lean({ ...SHIP, status: "delivered", sync: { nextPollAt: null } }));
    ShipmentEvent.create.mockRejectedValue({ code: 11000 });
    await expect(run(body())).resolves.toMatchObject({ result: "applied" });
    expect(queue.enqueueSync).not.toHaveBeenCalled();
  });

  it("rethrows a note failure that is not a duplicate", async () => {
    ShipmentEvent.create.mockRejectedValue(new Error("write failed"));
    await expect(run(body())).rejects.toThrow("Webhook processing failed");
  });
});

describe("tracking_update", () => {
  const body = (extra = {}) => ({ notification_type: "tracking_update", consignment_id: 100, tracking_message: "At hub", ...extra });

  it("ignores an update without a message", async () => {
    await expect(run({ notification_type: "tracking_update", consignment_id: 100 })).resolves.toMatchObject({ result: "ignored" });
  });

  it("stores a tracking row once, at the sent time or now", async () => {
    await expect(run(body())).resolves.toMatchObject({ result: "applied" });
    expect(ShipmentEvent.create.mock.calls[0][0].occurredAt).toEqual(NOW);
    await run(body({ updated_at: "2026-06-01 15:30:00" }));
    expect(ShipmentEvent.create.mock.calls[1][0].occurredAt).not.toEqual(NOW);
    ShipmentEvent.create.mockRejectedValue({ code: 11000 });
    await expect(run(body())).resolves.toMatchObject({ result: "duplicate" });
  });
});

describe("consignment_update", () => {
  const body = (extra = {}) => ({ notification_type: "consignment_update", consignment_id: 100, ...extra });

  it("flags a changed COD, naming only the fields", async () => {
    await run(body({ changed: ["cod_amount", "name"], updated_at: "2026-06-01 15:30:00" }));
    expect(Shipment.findOneAndUpdate.mock.calls[0][1].$set.serviceAlert.code).toBe("CONSIGNMENT_CHANGED");
    expect(ShipmentEvent.create.mock.calls[0][0].text).toBe("Changed at Steadfast: cod_amount, name");
  });

  it("keeps an alert the shipment already has, and one raised in parallel, and still notes the change", async () => {
    Shipment.findOne.mockReturnValue(lean({ ...SHIP, serviceAlert: { code: "X", message: "Earlier" } }));
    await expect(run(body({ changed: ["cod_amount"] }))).resolves.toMatchObject({ result: "applied" });
    expect(Shipment.findOneAndUpdate).not.toHaveBeenCalled();
    Shipment.findOne.mockReturnValue(lean(SHIP));
    Shipment.findOneAndUpdate.mockImplementation(() => lean(null));
    await expect(run(body({ changed: ["cod_amount"] }))).resolves.toMatchObject({ result: "applied" });
    expect(Shipment.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: "s1", serviceAlert: null });
    expect(ShipmentEvent.create).toHaveBeenCalledTimes(2);
  });

  it("without COD or named fields it only notes the change", async () => {
    await expect(run(body())).resolves.toMatchObject({ result: "applied" });
    expect(Shipment.findOneAndUpdate).not.toHaveBeenCalled();
    expect(ShipmentEvent.create.mock.calls[0][0]).toMatchObject({ text: "Changed at Steadfast", occurredAt: NOW });
  });
});

describe("cancel_request", () => {
  it("stores the request with its fields", async () => {
    await run({ notification_type: "cancel_request", consignment_id: 100, cancel_request_id: 5, reason_id: 3, note: "n", verify_status: "pending", updated_at: "2026-06-01 15:30:00" });
    const set = Shipment.findOneAndUpdate.mock.calls[0][1].$set.providerCancelRequest;
    expect(set).toMatchObject({ externalId: "5", reasonId: "3", note: "n", verifyStatus: "pending" });
    expect(set.requestedAt).not.toEqual(NOW);
  });

  it("falls back to the event id and nulls when the request carries nothing", async () => {
    await run({ notification_type: "cancel_request", consignment_id: 100 });
    const set = Shipment.findOneAndUpdate.mock.calls[0][1].$set.providerCancelRequest;
    // the shared merge (F13) opens a request with no status as "pending", as the nightly does
    expect(set).toMatchObject({ externalId: "e1", reasonId: null, note: null, verifyStatus: "pending", requestedAt: NOW });
    expect(Shipment.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: "s1", providerCancelRequest: null });
  });

  const stored = { externalId: "5", verifyStatus: "pending", requestedAt: new Date("2026-06-01T08:00:00Z"), syncedAt: new Date("2026-06-01T08:00:00Z") };
  const cancelBody = { notification_type: "cancel_request", consignment_id: 100, cancel_request_id: 5, verify_status: "approved", updated_at: "2026-06-01 15:30:00" };

  it("writes only over the version it merged from: a parallel write means read, merge and write again", async () => {
    Shipment.findOne.mockReturnValue(lean({ ...SHIP, providerCancelRequest: stored }));
    const moved = { ...stored, note: "parallel", syncedAt: new Date("2026-06-01T09:00:00Z") };
    Shipment.findById.mockReturnValue(lean({ ...SHIP, providerCancelRequest: moved }));
    Shipment.findOneAndUpdate.mockImplementationOnce(() => lean(null)).mockImplementationOnce(() => lean({ ...SHIP, updated: true }));
    await expect(run(cancelBody)).resolves.toMatchObject({ result: "applied" });
    expect(Shipment.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: "s1", "providerCancelRequest.syncedAt": stored.syncedAt });
    expect(Shipment.findOneAndUpdate.mock.calls[1][0]).toEqual({ _id: "s1", "providerCancelRequest.syncedAt": moved.syncedAt });
    expect(Shipment.findOneAndUpdate.mock.calls[1][1].$set.providerCancelRequest).toMatchObject({ note: "parallel", verifyStatus: "approved" });
  });

  it("gives up as stale after three lost writes (or a shipment gone meanwhile); a request without syncedAt matches on null", async () => {
    Shipment.findOne.mockReturnValue(lean({ ...SHIP, providerCancelRequest: { externalId: "5", verifyStatus: "pending" } }));
    Shipment.findById.mockReturnValue(lean(null));
    Shipment.findOneAndUpdate.mockImplementation(() => lean(null));
    await expect(run(cancelBody)).resolves.toMatchObject({ result: "stale" });
    expect(Shipment.findOneAndUpdate).toHaveBeenCalledTimes(3);
    expect(Shipment.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: "s1", "providerCancelRequest.syncedAt": null });
    expect(ShipmentEvent.create).not.toHaveBeenCalled();
  });
});

describe("return_request", () => {
  const body = (extra = {}) => ({ notification_type: "return_request", consignment_id: 100, ...extra });

  it("creates the whole subdoc for a recall started in the portal, with its status", async () => {
    await run(body({ return_request_id: 7, status: "Approved", reason: "r", updated_at: "2026-06-01 15:30:00" }));
    const [filter, update] = Shipment.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: "s1", returnRequest: null });
    expect(update.$set.returnRequest).toMatchObject({ externalId: "7", status: "approved", reason: "r" });
    expect(ShipmentEvent.create.mock.calls[0][0].text).toBe("Steadfast return request: approved");
  });

  it("defaults the subdoc to pending with no id, reason or time", async () => {
    await run(body({ status: "bogus" }));
    const update = Shipment.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set.returnRequest).toMatchObject({ externalId: null, status: "pending", reason: null, at: NOW });
    expect(ShipmentEvent.create.mock.calls[0][0].text).toBe("Steadfast return request: updated");
  });

  it("updates an existing request, and writes only the fields that arrived", async () => {
    Shipment.findOne.mockReturnValue(lean({ ...SHIP, returnRequest: { status: "pending" } }));
    await run(body());
    expect(Shipment.findOneAndUpdate.mock.calls[0][1]).toEqual({ $set: { "returnRequest.syncedAt": NOW } });
    await run(body({ return_request_id: 8, status: "completed" }));
    expect(Shipment.findOneAndUpdate.mock.calls[1][1].$set).toMatchObject({ "returnRequest.externalId": "8", "returnRequest.status": "completed" });
  });

  it("falls back to an update when the create filter loses a race, and ignores a request with nothing to update", async () => {
    Shipment.findOneAndUpdate.mockReturnValueOnce(lean(null)).mockReturnValueOnce(lean({ ...SHIP }));
    await expect(run(body({ status: "approved" }))).resolves.toMatchObject({ result: "applied" });
    Shipment.findOneAndUpdate.mockReset();
    Shipment.findOneAndUpdate.mockReturnValue(lean(null));
    await expect(run(body())).resolves.toMatchObject({ result: "ignored" });
  });
});

describe("reenqueueUnprocessed", () => {
  it("queues the stale unprocessed events with default arguments and counts those accepted", async () => {
    const chain = { sort: jest.fn(() => chain), limit: jest.fn(() => chain), lean: jest.fn().mockResolvedValue([{ _id: "a" }, { _id: "b" }]) };
    CourierWebhookEvent.find.mockReturnValue(chain);
    queue.enqueueWebhook.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(reenqueueUnprocessed()).resolves.toBe(1);
    expect(chain.limit).toHaveBeenCalledWith(200);
    queue.enqueueWebhook.mockResolvedValue(true);
    await expect(reenqueueUnprocessed({ now: NOW, limit: 5 })).resolves.toBe(2);
    expect(chain.limit).toHaveBeenLastCalledWith(5);
  });
});
