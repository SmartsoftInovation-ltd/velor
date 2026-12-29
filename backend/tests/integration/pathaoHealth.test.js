// Pathao Sprint 5: the health job's Pathao pass (UNKNOWN_BOOKING_24H, NO_SUCCESS_2H, re-queue).
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const alertMail = require("../../src/service/couriers/courierAlertMail");
const { courierQueue } = require("../../src/queues/courier.queue");
const health = require("../../src/jobs/courierHealth.job");
const { TEST_CREDS } = require("../fixtures/pathao");

const H = 3600000;
const NOW = new Date("2026-06-01T12:00:00.000Z");
const ago = (ms) => new Date(NOW.getTime() - ms);
let seq = 0;

describe("courier health job: Pathao", () => {
  useIntegrationApp();
  let A;
  let B;

  const connect = (tenant, enabled = true) =>
    settings.updateSection(tenant._id, "pathao", { enabled, environment: "sandbox", storeId: "130820", ...TEST_CREDS }, { allowReadOnly: true });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await connect(A);
    await connect(B);
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await courierQueue.close();
  });

  const make = async (tenant, over = {}) => {
    seq += 1;
    const { insertedId } = await Shipment.collection.insertOne({
      tenantId: tenant._id, order: new mongoose.Types.ObjectId(), provider: "pathao", invoice: `PT-H${seq}`, attempt: 1,
      status: "unknown_booking", active: true, consignmentId: null,
      recipient: { name: "R", phone: "01712345678", address: "Dhaka" }, codAmount: 100, deliveryType: "home",
      createdAt: ago(25 * H), updatedAt: ago(25 * H), ...over,
    });
    return insertedId;
  };
  const run = async () => {
    await testRedis().del(health.LOCK_KEY);
    return health.runCourierHealth({ now: NOW, redis: testRedis() });
  };
  const alerts = async (tenant) =>
    (await runForTenant(tenant._id, () => CourierIntegrationState.findOne({ provider: "pathao" }).lean()))?.alerts?.map((a) => a.code) ?? [];

  it("raises UNKNOWN_BOOKING_24H once, only for the store that has one, and clears it when staff resolve it", async () => {
    const id = await make(A);
    expect((await run()).raised).toBe(1);
    expect(await alerts(A)).toEqual(["UNKNOWN_BOOKING_24H"]);
    expect(await alerts(B)).toEqual([]);
    expect((await run()).raised).toBe(0);

    await Shipment.collection.updateOne({ _id: id }, { $set: { status: "failed", active: false } });
    expect((await run()).cleared).toBe(1);
    expect(await alerts(A)).toEqual([]);
  });

  it("stays quiet for a booking unconfirmed for less than a day", async () => {
    await make(A, { createdAt: ago(23 * H) });
    await run();
    expect(await alerts(A)).toEqual([]);
  });

  it("does not raise a Pathao alert for a Steadfast booking", async () => {
    await make(A, { provider: "steadfast" });
    await run();
    expect(await alerts(A)).toEqual([]);
  });

  it("skips a store with Pathao off", async () => {
    await connect(A, false);
    settings.clearSettingsCache();
    await make(A);
    await run();
    expect(await alerts(A)).toEqual([]);
  });

  it("raises NO_SUCCESS_2H for an open parcel with no recent Pathao answer, and mails nobody", async () => {
    const mail = jest.spyOn(alertMail, "mailAlert");
    await make(A, { status: "in_transit", consignmentId: "DL1" });
    await run();
    expect(await alerts(A)).toEqual(["NO_SUCCESS_2H"]);
    expect(mail).not.toHaveBeenCalled();
  });

  it("re-queues a stored Pathao event whose job was lost", async () => {
    const add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
    await runForTenant(A._id, () => CourierWebhookEvent.create({
      provider: "pathao", receivedAt: ago(3 * 60000), authOk: true, signatureOk: true, dedupeKey: "pathao:lost", body: { event: "order.created" },
    }));
    expect((await run()).reenqueued).toBe(1);
    expect(add.mock.calls.filter((c) => c[0] === "webhook")).toHaveLength(1);
  });

  it("one failing store does not stop the next", async () => {
    await make(A);
    await make(B);
    jest.spyOn(Shipment, "exists").mockImplementationOnce(() => { throw new Error("mongodb://secret@host"); });
    expect((await run()).raised).toBe(1);
  });
});
