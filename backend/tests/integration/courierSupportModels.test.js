const mongoose = require("mongoose");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");
const { runForTenant } = require("../../src/tenancy/context");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierPayout = require("../../src/models/courierPayout.model");

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();
const inA = (fn) => runForTenant(A, fn);
const inB = (fn) => runForTenant(B, fn);
const oid = () => new mongoose.Types.ObjectId();

// Index keys of one model, without the {tenantId:1} index the plugin adds
const keysOf = (Model) => Model.schema.indexes().map(([f]) => JSON.stringify(f));
const optsOf = (Model, keys) => Model.schema.indexes().find(([f]) => JSON.stringify(f) === JSON.stringify(keys))[1];

describe("Courier support models", () => {
  beforeAll(async () => {
    await connectTestDb();
    await Promise.all([CourierIntegrationState, CourierApiLog, CourierBatch, CourierWebhookEvent, CourierPayout]
      .map((M) => M.init()));
  });
  afterAll(disconnectTestDb);

  describe("indexes", () => {
    const expected = [
      [CourierIntegrationState, [{ tenantId: 1, provider: 1 }]],
      [CourierApiLog, [{ createdAt: 1 }, { tenantId: 1, shipment: 1, createdAt: -1 }, { tenantId: 1, ok: 1, createdAt: -1 }]],
      [CourierBatch, [{ tenantId: 1, createdAt: -1 }, { tenantId: 1, status: 1 }]],
      [CourierWebhookEvent, [{ tenantId: 1, dedupeKey: 1 }, { receivedAt: 1 }, { tenantId: 1, result: 1, receivedAt: -1 }]],
      [CourierPayout, [{ tenantId: 1, provider: 1, paymentId: 1 }, { tenantId: 1, providerCreatedAt: -1 }]],
    ];

    it.each(expected)("declares the documented indexes plus the plugin's tenantId index", (Model, keys) => {
      const got = keysOf(Model);
      expect(got).toEqual(expect.arrayContaining(keys.map((k) => JSON.stringify(k))));
      expect(got).toContain(JSON.stringify({ tenantId: 1 }));
      expect(got).toHaveLength(keys.length + 1);
    });

    it("scopes every non-TTL index with tenantId first; the two TTL indexes stay unscoped", () => {
      const all = [CourierIntegrationState, CourierApiLog, CourierBatch, CourierWebhookEvent, CourierPayout];
      const ttl = [];
      all.forEach((M) => M.schema.indexes().forEach(([fields, options]) => {
        if (options.expireAfterSeconds !== undefined) ttl.push([JSON.stringify(fields), options.expireAfterSeconds]);
        else expect(Object.keys(fields)[0]).toBe("tenantId");
      }));
      expect(ttl).toEqual(expect.arrayContaining([
        [JSON.stringify({ createdAt: 1 }), 2592000],
        [JSON.stringify({ receivedAt: 1 }), 2592000],
      ]));
      expect(ttl).toHaveLength(2);
      expect(optsOf(CourierApiLog, { createdAt: 1 }).expireAfterSeconds).toBe(2592000);
    });

    it("reads COURIER_LOG_RETENTION_DAYS at require time", () => {
      const prev = process.env.COURIER_LOG_RETENTION_DAYS;
      process.env.COURIER_LOG_RETENTION_DAYS = "7";
      try {
        jest.isolateModules(() => {
          const isolated = require("../../src/models/courierApiLog.model");
          expect(isolated.RETENTION_DAYS).toBe(7);
          const ttl = isolated.schema.indexes().find(([f]) => JSON.stringify(f) === JSON.stringify({ createdAt: 1 }));
          expect(ttl[1].expireAfterSeconds).toBe(604800);
        });
      } finally {
        if (prev === undefined) delete process.env.COURIER_LOG_RETENTION_DAYS;
        else process.env.COURIER_LOG_RETENTION_DAYS = prev;
      }
    });
  });

  describe("CourierIntegrationState", () => {
    it("allows one state per provider per tenant, and the same provider in another tenant", async () => {
      await inA(() => CourierIntegrationState.create({ provider: "steadfast" }));
      await expect(inA(() => CourierIntegrationState.create({ provider: "steadfast" })))
        .rejects.toMatchObject({ code: 11000 });
      await expect(inB(() => CourierIntegrationState.create({ provider: "steadfast" }))).resolves.toBeDefined();
    });

    it("defaults authStatus to unknown and rejects an unknown value", async () => {
      const doc = new CourierIntegrationState({ provider: "steadfast" });
      expect(doc.authStatus).toBe("unknown");
      expect(doc.consecutiveFailures).toBe(0);
      expect(doc.pauseReason).toBeNull();
      doc.authStatus = "bogus";
      const err = doc.validateSync();
      expect(err.name).toBe("ValidationError");
      expect(err.errors.authStatus).toBeDefined();
    });
  });

  describe("CourierBatch", () => {
    it("rejects 501 orderIds with the documented message and accepts 500", () => {
      const over = new CourierBatch({ provider: "steadfast", orderIds: Array.from({ length: 501 }, oid) });
      const err = over.validateSync();
      expect(err.name).toBe("ValidationError");
      expect(err.errors.orderIds.message).toBe("At most 500 orders per batch");
      const ok = new CourierBatch({ provider: "steadfast", orderIds: Array.from({ length: 500 }, oid) });
      expect(ok.validateSync()).toBeUndefined();
      expect(ok.status).toBe("queued");
      expect(ok.chunkSize).toBe(100);
    });
  });

  describe("CourierWebhookEvent", () => {
    it("rejects a duplicate dedupeKey inside a tenant", async () => {
      await inA(() => CourierWebhookEvent.create({ provider: "steadfast", dedupeKey: "k1" }));
      await expect(inA(() => CourierWebhookEvent.create({ provider: "steadfast", dedupeKey: "k1" })))
        .rejects.toMatchObject({ code: 11000 });
      await expect(inB(() => CourierWebhookEvent.create({ provider: "steadfast", dedupeKey: "k1" })))
        .resolves.toBeDefined();
    });

    it("requires dedupeKey and defaults receivedAt and result", () => {
      const doc = new CourierWebhookEvent({ provider: "steadfast" });
      expect(doc.validateSync().errors.dedupeKey).toBeDefined();
      expect(doc.receivedAt).toBeInstanceOf(Date);
      expect(doc.result).toBeNull();
    });
  });

  describe("CourierPayout", () => {
    it("rejects a duplicate (provider, paymentId) inside a tenant", async () => {
      await inA(() => CourierPayout.create({ provider: "steadfast", paymentId: "P1" }));
      await expect(inA(() => CourierPayout.create({ provider: "steadfast", paymentId: "P1" })))
        .rejects.toMatchObject({ code: 11000 });
      await expect(inB(() => CourierPayout.create({ provider: "steadfast", paymentId: "P1" })))
        .resolves.toBeDefined();
    });
  });

  describe("CourierApiLog", () => {
    it("saves without updatedAt and sets createdAt", async () => {
      const doc = await inA(() => CourierApiLog.create({ provider: "steadfast", operation: "create_order", ok: true }));
      expect(doc.createdAt).toBeInstanceOf(Date);
      expect(doc.updatedAt).toBeUndefined();
      expect(doc.attempt).toBe(1);
    });
  });
});
