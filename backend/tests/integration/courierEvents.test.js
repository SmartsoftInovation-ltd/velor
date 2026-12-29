const http = require("http");
const mongoose = require("mongoose");
const IORedis = require("ioredis");
const { io: connect } = require("socket.io-client");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { STAFF_ENV, createTenantWithStaff } = require("../helpers/tenantApp");
const { invalidateTenantCache } = require("../../src/tenancy/tenantResolver");
const { flushRedis, closeRedis, closeAppRedis } = require("../helpers/redis");
const { eventually } = require("../helpers/wait");
const { runForTenant } = require("../../src/tenancy/context");
const socketModule = require("../../src/socket/socket");
const {
  channel,
  EVENTS,
  shipmentUpdatedPayload,
  integrationStatusPayload,
  batchProgressPayload,
  publishBatchProgress,
  publish,
  publishShipmentUpdated,
  startCourierEventsBridge,
  stopCourierEventsBridge,
} = require("../../src/service/couriers/courierEvents");

const FIVE = {
  shipmentId: "s1",
  orderId: "o1",
  status: "booked",
  providerStatus: "in_review",
  trackingCode: "TRK1",
};
const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

describe("courierEvents", () => {
  let emit;
  let warn;

  beforeAll(() => {
    Object.assign(process.env, STAFF_ENV);
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  beforeEach(async () => {
    await flushRedis();
    emit = jest.fn();
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(async () => {
    await stopCourierEventsBridge();
    warn.mockRestore();
  });

  const tenantA = String(new mongoose.Types.ObjectId());
  const tenantB = String(new mongoose.Types.ObjectId());
  // Redis pub/sub ignores the database index, so bookings in other test files running in
  // parallel publish on the same channel. Only this file's own tenants count here.
  // Only well-formed foreign tenant ids are filtered out: a malformed one (undefined, "", 5)
  // must still reach the assertions, so a lost bridge guard fails the tests.
  const OWN = new Set([tenantA, tenantB]);
  const isForeignTenant = (tenantId) => typeof tenantId === "string" && tenantId !== "" && !OWN.has(tenantId);
  const ownOnly = (fn) => (tenantId, ...rest) => (isForeignTenant(tenantId) ? undefined : fn(tenantId, ...rest));
  const start = () => startCourierEventsBridge({ emit: ownOnly(emit) });
  const isForeign = (message) => {
    try {
      return isForeignTenant(JSON.parse(message).tenantId);
    } catch {
      return false;
    }
  };

  it("publishes an allowlisted payload to the bridge", async () => {
    await start();
    expect(await publish(tenantA, EVENTS.SHIPMENT_UPDATED, { ...FIVE, extra: "x", apiKey: "k" })).toBe(true);
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
    expect(emit).toHaveBeenCalledWith(tenantA, "courier:shipment-updated", FIVE);
  });

  it("scopes the channel by environment; a publish on the old bare channel is not received", async () => {
    expect(channel()).toBe("bull-test:courier-events");
    await start();
    const raw = new IORedis(process.env.REDIS_URL);
    await raw.publish("courier-events", JSON.stringify({ tenantId: tenantA, event: EVENTS.SHIPMENT_UPDATED, payload: FIVE }));
    await settle();
    expect(emit).not.toHaveBeenCalled();
    await raw.publish(channel(), JSON.stringify({ tenantId: tenantA, event: EVENTS.SHIPMENT_UPDATED, payload: FIVE }));
    await raw.quit();
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
  });

  it("publish() sends on the call-time channel, so a changed NODE_ENV moves it (F18)", async () => {
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE, { redis });
    expect(redis.publish.mock.calls[0][0]).toBe("bull-test:courier-events");
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE, { redis });
    } finally {
      process.env.NODE_ENV = saved;
    }
    expect(redis.publish.mock.calls[1][0]).toBe("bull-production:courier-events");
  });

  it("an integration-status event carries exactly its six fields, with alerts rebuilt", async () => {
    await start();
    const health = {
      authStatus: "failed", pausedUntil: "2026-01-01T00:00:00.000Z", pauseReason: "auth", providerSuspended: "down",
      alerts: [{ code: "NO_SUCCESS_2H", at: "2026-01-01T00:00:00.000Z", secret: "x" }], apiKey: "k", lastError: { message: "m" },
    };
    await publish(tenantA, EVENTS.INTEGRATION_STATUS, integrationStatusPayload("steadfast", health));
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
    expect(emit).toHaveBeenCalledWith(tenantA, "courier:integration-status", {
      provider: "steadfast",
      authStatus: "failed",
      pausedUntil: "2026-01-01T00:00:00.000Z",
      pauseReason: "auth",
      providerSuspended: "down",
      alerts: [{ code: "NO_SUCCESS_2H", at: "2026-01-01T00:00:00.000Z" }],
    });
  });

  it("keeps tenants apart", async () => {
    await start();
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, { ...FIVE, shipmentId: "a" });
    await publish(tenantB, EVENTS.SHIPMENT_UPDATED, { ...FIVE, shipmentId: "b" });
    await eventually(() => expect(emit).toHaveBeenCalledTimes(2));
    expect(emit.mock.calls[0][0]).toBe(tenantA);
    expect(emit.mock.calls[0][2].shipmentId).toBe("a");
    expect(emit.mock.calls[1][0]).toBe(tenantB);
    expect(emit.mock.calls[1][2].shipmentId).toBe("b");
    expect(emit.mock.calls.some(([t]) => t === undefined)).toBe(false);
  });

  it("drops a missing tenant or unknown event without publishing", async () => {
    await start();
    const spy = new IORedis(process.env.REDIS_URL);
    const seen = [];
    spy.on("message", (_c, m) => {
      if (!isForeign(m)) seen.push(m);
    });
    await spy.subscribe(channel());
    expect(await publish(null, EVENTS.SHIPMENT_UPDATED, FIVE)).toBe(false);
    expect(await publish(tenantA, "courier:unknown", {})).toBe(false);
    await settle();
    await spy.quit();
    expect(seen).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[Courier:events] dropped");
  });

  it("ignores malformed messages and keeps working", async () => {
    await start();
    const raw = new IORedis(process.env.REDIS_URL);
    await raw.publish(channel(), "not json");
    await raw.publish(channel(), JSON.stringify({ event: EVENTS.SHIPMENT_UPDATED, payload: {} }));
    await raw.publish(channel(), JSON.stringify({ tenantId: 5, event: EVENTS.SHIPMENT_UPDATED, payload: {} }));
    await raw.publish(channel(), JSON.stringify({ tenantId: tenantA, event: "courier:other", payload: {} }));
    await raw.quit();
    await settle();
    expect(emit).not.toHaveBeenCalled();
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE);
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
  });

  it("is idempotent: two starts, one subscriber, one emit", async () => {
    const first = await start();
    const second = await start();
    expect(second).toBe(first);
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE);
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
    await settle();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("survives a throwing emit", async () => {
    emit.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await start();
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE);
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, { ...FIVE, shipmentId: "next" });
    await eventually(() => expect(emit).toHaveBeenCalledTimes(2));
  });

  it("resolves false and warns when redis publish rejects", async () => {
    const redis = { publish: jest.fn().mockRejectedValue(new Error("down")) };
    expect(await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE, { redis })).toBe(false);
    expect(warn).toHaveBeenCalledWith("[Courier:events] publish failed");
  });

  it("builds payloads from a lean shipment and a health object", () => {
    const order = new mongoose.Types.ObjectId();
    const payload = shipmentUpdatedPayload({
      _id: new mongoose.Types.ObjectId(),
      order: { _id: order, phone: "017" },
      status: "booked",
      providerStatus: null,
      trackingCode: undefined,
      address: "secret",
    });
    expect(payload.orderId).toBe(String(order));
    expect(typeof payload.shipmentId).toBe("string");
    expect(payload.providerStatus).toBeNull();
    expect(payload.trackingCode).toBeNull();
    expect(Object.keys(payload).sort()).toEqual(["orderId", "providerStatus", "shipmentId", "status", "trackingCode"]);
    expect(
      integrationStatusPayload("steadfast", { authStatus: "ok", pausedUntil: null, pauseReason: null, providerSuspended: false, apiKey: "k" }),
    ).toEqual({ provider: "steadfast", authStatus: "ok", pausedUntil: null, pauseReason: null, providerSuspended: false, alerts: [] });
  });

  it("a payload that is not an object publishes an empty one", async () => {
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    expect(await publish(tenantA, EVENTS.SHIPMENT_UPDATED, null, { redis })).toBe(true);
    expect(JSON.parse(redis.publish.mock.calls[0][1]).payload).toEqual({});
  });

  it("takes the order id from a plain id and builds an integration payload from no health", () => {
    const payload = shipmentUpdatedPayload({ _id: "s9", order: "o9", status: "booked" });
    expect(payload.orderId).toBe("o9");
    expect(integrationStatusPayload("steadfast")).toEqual({
      provider: "steadfast", authStatus: undefined, pausedUntil: undefined, pauseReason: undefined, providerSuspended: undefined, alerts: [],
    });
  });

  it("publishShipmentUpdated uses the ambient store, else the shipment's own", async () => {
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    const shipment = { _id: "s1", order: "o1", status: "booked", tenantId: tenantA };
    const sent = () => redis.publish.mock.calls.map((c) => JSON.parse(c[1]).tenantId);
    await publishShipmentUpdated(shipment, { redis });
    await runForTenant(tenantB, () => publishShipmentUpdated(shipment, { redis }));
    expect(sent()).toEqual([tenantA, tenantB]);
  });

  const COUNTS = { booked: 2, failed: 1, skipped: 0, pending: 3, checking: 4 };

  it("a batch-progress event carries only batchId, status and counts", async () => {
    await start();
    await publish(tenantA, EVENTS.BATCH_PROGRESS, { batchId: "b1", status: "running", counts: COUNTS, extra: "x" });
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
    expect(emit).toHaveBeenCalledWith(tenantA, "courier:batch-progress", { batchId: "b1", status: "running", counts: COUNTS });
  });

  it("drops a nested counts key through publish() and through handleMessage", async () => {
    await start();
    await publish(tenantA, EVENTS.BATCH_PROGRESS, { batchId: "b1", status: "running", counts: { ...COUNTS, secret: 1 } });
    const raw = new IORedis(process.env.REDIS_URL);
    await raw.publish(
      channel(),
      JSON.stringify({ tenantId: tenantA, event: EVENTS.BATCH_PROGRESS, payload: { batchId: "b2", status: "running", counts: { ...COUNTS, secret: 1, booked: "7" } } }),
    );
    await raw.quit();
    await eventually(() => expect(emit).toHaveBeenCalledTimes(2));
    expect(emit.mock.calls[0][2].counts).toEqual(COUNTS);
    expect(emit.mock.calls[1][2].counts).toEqual({ ...COUNTS, booked: 7 });
  });

  it("batchProgressPayload keeps the five counters as numbers", () => {
    expect(
      batchProgressPayload({ _id: "b9", status: "running", counts: { booked: 2, failed: "x", secret: 1 }, items: [1] }),
    ).toEqual({ batchId: "b9", status: "running", counts: { booked: 2, failed: 0, skipped: 0, pending: 0, checking: 0 } });
    expect(batchProgressPayload({ _id: "b9", status: "queued" }).counts).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 0, checking: 0 });
  });

  it("batchProgressPayload treats Infinity, negative and NaN counters as 0 (T1)", () => {
    expect(
      batchProgressPayload({ _id: "b9", status: "running", counts: { booked: Infinity, failed: -3, skipped: NaN, pending: 2, checking: "4" } }).counts,
    ).toEqual({ booked: 0, failed: 0, skipped: 0, pending: 2, checking: 4 });
    expect(batchProgressPayload({ _id: "b9", status: "running", counts: { booked: -Infinity, failed: "-1", pending: 0 } }).counts)
      .toEqual({ booked: 0, failed: 0, skipped: 0, pending: 0, checking: 0 });
  });

  it("publishBatchProgress uses the ambient store, else the batch's own, and never throws", async () => {
    await start();
    const lean = { _id: "b3", status: "running", counts: COUNTS, tenantId: tenantB };
    await publishBatchProgress(lean);
    await runForTenant(tenantA, () => publishBatchProgress(lean));
    await eventually(() => expect(emit).toHaveBeenCalledTimes(2));
    expect(emit.mock.calls.map((c) => c[0])).toEqual([tenantB, tenantA]);
    const redis = { publish: jest.fn().mockRejectedValue(new Error("down")) };
    await expect(publishBatchProgress(lean, { redis })).resolves.toBe(false);
  });

  it("ignores a message that arrives on another channel", async () => {
    const subscriber = await start();
    subscriber.emit("message", "other-channel", JSON.stringify({ tenantId: tenantA, event: EVENTS.SHIPMENT_UPDATED, payload: FIVE }));
    await settle(50);
    expect(emit).not.toHaveBeenCalled();
  });

  it("a failed subscribe rejects and lets the next start try again", async () => {
    const IORedisModule = require("ioredis");
    const spy = jest.spyOn(IORedisModule.prototype, "subscribe").mockRejectedValueOnce(new Error("no"));
    await expect(start()).rejects.toThrow("no");
    spy.mockRestore();
    await start();
    await publish(tenantA, EVENTS.SHIPMENT_UPDATED, FIVE);
    await eventually(() => expect(emit).toHaveBeenCalledTimes(1));
  });
});


describe("courierEvents over sockets", () => {
  let server;
  let url;
  let pizza;
  let burger;
  const clients = [];
  const envBackup = { ...process.env };

  beforeAll(async () => {
    Object.assign(process.env, STAFF_ENV);
    await connectTestDb();
    server = http.createServer();
    socketModule.initSocket(server);
    await new Promise((resolve) => server.listen(0, resolve));
    url = `http://127.0.0.1:${server.address().port}`;
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  beforeEach(async () => {
    await flushRedis();
    invalidateTenantCache();
    pizza = await createTenantWithStaff({ slug: "pizzashop" });
    burger = await createTenantWithStaff({ slug: "burgerhub" });
  });

  afterEach(async () => {
    await stopCourierEventsBridge();
    clients.splice(0).forEach((c) => c.close());
    await clearTestDb();
  });

  afterAll(async () => {
    socketModule.getIO().close();
    await new Promise((resolve) => server.close(resolve));
    process.env = { ...envBackup };
    jest.restoreAllMocks();
    await closeRedis();
    await closeAppRedis();
    await disconnectTestDb();
  });

  const open = async (user) => {
    const token = await user.generateJwtAccessToken();
    return new Promise((resolve, reject) => {
      const client = connect(url, { transports: ["websocket"], auth: { token }, reconnection: false, forceNew: true });
      clients.push(client);
      client.on("connect", () => resolve(client));
      client.on("connect_error", reject);
    });
  };

  it("reaches only the publishing store's staff", async () => {
    const pizzaClient = await open(pizza.user);
    const burgerClient = await open(burger.user);
    const pizzaSeen = [];
    const burgerSeen = [];
    pizzaClient.on(EVENTS.SHIPMENT_UPDATED, (p) => pizzaSeen.push(p));
    burgerClient.on(EVENTS.SHIPMENT_UPDATED, (p) => burgerSeen.push(p));

    await startCourierEventsBridge();
    await publish(pizza.tenant._id, EVENTS.SHIPMENT_UPDATED, { ...FIVE, extra: "x" });

    await eventually(() => expect(pizzaSeen).toEqual([FIVE]));
    await settle(300);
    expect(burgerSeen).toEqual([]);
  });

  it("a batch event for one store never reaches another store's socket", async () => {
    const pizzaClient = await open(pizza.user);
    const burgerClient = await open(burger.user);
    const pizzaSeen = [];
    const burgerSeen = [];
    pizzaClient.on(EVENTS.BATCH_PROGRESS, (p) => pizzaSeen.push(p));
    burgerClient.on(EVENTS.BATCH_PROGRESS, (p) => burgerSeen.push(p));

    await startCourierEventsBridge();
    const counts = { booked: 1, failed: 0, skipped: 0, pending: 2, checking: 0 };
    await publish(pizza.tenant._id, EVENTS.BATCH_PROGRESS, { batchId: "b1", status: "running", counts, extra: "x" });

    await eventually(() => expect(pizzaSeen).toEqual([{ batchId: "b1", status: "running", counts }]));
    await settle(300);
    expect(burgerSeen).toEqual([]);
  });
});
