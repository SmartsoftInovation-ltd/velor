// H7 shipments list, H8 tab counts, H18 Needs Attention and POST /shipments/:id/check (Sprint 4 Task 7)
const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { SHIPMENT_STATUSES } = require("../../src/service/couriers/providers/CourierProvider");
const sync = require("../../src/service/couriers/shipmentSync.service");
const query = require("../../src/service/couriers/shipmentQuery.service");
const { courierQueue } = require("../../src/queues/courier.queue");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const MIN = 60000;
const DAY = 24 * 60 * MIN;
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};
// The Sprint 2 Shipment DTO keys
const DTO_KEYS = [
  "id", "orderId", "invoice", "provider", "status", "bucket", "providerStatus", "consignmentId", "trackingCode",
  "trackingUrl", "pendingConsignmentId", "recipient", "codAmount", "codCollected", "deliveryCharge", "deliveryType", "flags", "serviceAlert",
  "error", "actions", "returnReceivedAt", "lastSyncedAt", "createdAt", "createdBy",
  // P4: provider-neutral fees, payout, return progress and the last signed webhook
  "fees", "payout", "returnProgress", "lastWebhookAt",
].sort();

describe("H7 / H8 / H18 and Check again", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  let rows;
  let batchId;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const apiLogs = () => inA(() => CourierApiLog.countDocuments({}));
  const load = (id) => inA(() => Shipment.findById(id).lean());

  const connect = async (tenant, extra = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true, ...extra,
    });
    settings.clearSettingsCache();
  };

  let seq = 0;
  // One shipment written directly, back-dated through the raw collection (timestamps would overwrite createdAt)
  const make = async (inT, status, { ago = 0, ...over } = {}) => {
    seq += 1;
    const n = String(seq).padStart(3, "0");
    const doc = await inT(() => Shipment.create({
      order: new mongoose.Types.ObjectId(),
      provider: "steadfast",
      invoice: `INV-${n}`,
      status,
      active: Shipment.isActiveStatus(status),
      trackingCode: `TRK${n}`,
      consignmentId: `90${n}`,
      recipient: { name: `Customer ${n}`, phone: `0181900${n.padStart(4, "0")}`, address: "Dhaka" },
      codAmount: 100,
      ...over,
    }));
    const createdAt = new Date(Date.now() - ago);
    await Shipment.collection.updateOne({ _id: doc._id }, { $set: { createdAt } });
    return { ...doc.toObject(), createdAt };
  };

  // Store A: every status, plus the attention edge cases. Created oldest-meaningless order; ids ascend.
  const seed = async () => {
    batchId = new mongoose.Types.ObjectId();
    const m = (status, opts) => make(inA, status, opts);
    rows = {
      booking: await m("booking", { ago: 1 * MIN }),
      booked: await m("booked", {
        ago: 2 * MIN, invoice: "SL-1A2B3C4D", trackingCode: "15BAEB8A", consignmentId: "1424107",
        recipient: { name: "Rahim Uddin", phone: "01712345678", address: "Dhanmondi" },
      }),
      unknownOld: await m("unknown_booking", { ago: 31 * MIN }),
      failed: await m("failed", { ago: 3 * MIN, error: { code: "COURIER_VALIDATION_FAILED", message: "bad phone", at: new Date(Date.now() - 2 * MIN) } }),
      inTransit: await m("in_transit", { ago: 4 * MIN, batch: batchId }),
      onHold: await m("on_hold", { ago: 5 * MIN, batch: batchId }),
      awaiting: await m("awaiting_approval", { ago: 6 * MIN }),
      deliveredOld: await m("delivered", { ago: 46 * DAY }),
      partial: await m("partially_delivered", { ago: 7 * MIN }),
      cancelled: await m("cancelled", { ago: 8 * MIN }),
      exception: await m("exception", { ago: 9 * MIN }),
      stalledFresh: await m("unknown_booking", { ago: 5 * MIN, reconcile: { tries: 4, lastResult: "stalled" } }),
      unknownFresh: await m("unknown_booking", { ago: 10 * MIN }),
      cancelPending: await m("booked", { ago: 11 * MIN, providerCancelRequest: { externalId: "c1", verifyStatus: "pending" } }),
      cancelApproved: await m("booked", { ago: 12 * MIN, providerCancelRequest: { externalId: "c2", verifyStatus: "approved" } }),
      bookedOld: await m("booked", { ago: 46 * DAY }),
      stalledOld: await m("unknown_booking", { ago: 40 * MIN, reconcile: { tries: 4, lastResult: "stalled" } }),
    };
    rows.other = await make(inB, "failed", { ago: 1 * MIN });
    return rows;
  };
  const all = () => Object.entries(rows).filter(([k]) => k !== "other").map(([, r]) => r);
  const idsOf = (items) => items.map((i) => i.id);
  const sortedIds = (list) => list.map((r) => String(r._id)).sort().reverse();

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  // courierQueue is the app's own queue: useIntegrationApp closes its Redis connection
  afterAll(() => nock.enableNetConnect());
  beforeEach(async () => {
    await testRedis().flushdb();
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);
  });
  afterEach(() => nock.cleanAll());

  const list = async (qs = "", as = asA()) => {
    const res = await as.get(`/shipments${qs}`);
    expect(res.status).toBe(200);
    return res.body.data;
  };

  describe("H7 list", () => {
    it("1. newest first, limit 25, DTO shape; limit=2 pages with no overlap or gap", async () => {
      await seed();
      const data = await list();
      expect(idsOf(data.items)).toEqual(sortedIds(all()));
      expect(data.nextCursor).toBeNull();
      expect(Object.keys(data.items[0]).sort()).toEqual(DTO_KEYS);

      const five = sortedIds(all()).slice(0, 5);
      const seen = [];
      let cursor = null;
      while (seen.length < 5) {
        const page = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...idsOf(page.items));
        cursor = page.nextCursor;
        expect(cursor).not.toBeNull();
      }
      expect(seen.slice(0, 5)).toEqual(five);
      expect(new Set(seen).size).toBe(seen.length);

      // 25 is the default page size
      for (let i = 0; i < 10; i += 1) await make(inA, "booked");
      const big = await list();
      expect(big.items).toHaveLength(25);
      expect(big.nextCursor).toBe(big.items[24].id);
    });

    it("1b. the createdBy name is populated", async () => {
      await make(inA, "booked", { createdBy: ownerA._id });
      const data = await list();
      expect(data.items[0].createdBy).toEqual({ id: String(ownerA._id), name: "Owner A" });
    });

    it("2. status filter keeps only those; a bogus or empty status is a 400", async () => {
      await seed();
      const data = await list("?status=booked,in_transit");
      const expected = all().filter((r) => ["booked", "in_transit"].includes(r.status));
      expect(idsOf(data.items)).toEqual(sortedIds(expected));
      for (const qs of ["?status=bogus", "?status=", "?status=booked,bogus"]) {
        const res = await asA().get(`/shipments${qs}`);
        expect(res.status).toBe(400);
        expectErrorEnvelope(res.body, 400);
      }
    });

    it("3. q matches invoice, tracking code, exact consignment id, name and phone; regex input is literal", async () => {
      await seed();
      const one = [String(rows.booked._id)];
      expect(idsOf((await list("?q=sl-1a2b")).items)).toEqual(one);
      expect(idsOf((await list("?q=15baeb8a")).items)).toEqual(one);
      expect(idsOf((await list("?q=1424107")).items)).toEqual(one);
      expect((await list("?q=14241")).items).toEqual([]);
      expect(idsOf((await list("?q=rahim")).items)).toEqual(one);
      expect(idsOf((await list("?q=01712")).items)).toEqual(one);
      expect(idsOf((await list(`?q=${encodeURIComponent("+880 1712")}`)).items)).toEqual(one);
      expect((await list(`?q=${encodeURIComponent(".*")}`)).items).toEqual([]);
      expect((await list(`?q=${encodeURIComponent("(a+)+$")}`)).items).toEqual([]);
    });

    it("4. from / to on createdAt and batch narrow the rows; bad cursor or limit is a 400", async () => {
      await seed();
      const from = new Date(Date.now() - 6.5 * MIN).toISOString();
      const to = new Date(Date.now() - 2.5 * MIN).toISOString();
      const data = await list(`?from=${from}&to=${to}`);
      const expected = all().filter((r) => r.createdAt >= new Date(from) && r.createdAt <= new Date(to));
      expect(expected.length).toBeGreaterThan(2);
      expect(idsOf(data.items)).toEqual(sortedIds(expected));

      // A bound keeps its milliseconds: to = the row's own instant still includes it
      const exact = rows.booked.createdAt.toISOString();
      expect(idsOf((await list(`?from=${exact}&to=${exact}`)).items)).toEqual([String(rows.booked._id)]);

      const old = await list(`?to=${new Date(Date.now() - 45 * DAY).toISOString()}`);
      expect(idsOf(old.items)).toEqual(sortedIds([rows.deliveredOld, rows.bookedOld]));

      const batch = await list(`?batch=${batchId}`);
      expect(idsOf(batch.items)).toEqual(sortedIds([rows.inTransit, rows.onHold]));

      for (const qs of ["?cursor=x", "?limit=101", "?limit=0", "?batch=x", "?from=nope", "?other=1"]) {
        expect((await asA().get(`/shipments${qs}`)).status).toBe(400);
      }
    });
  });

  describe("H8 counts", () => {
    it("5. every status key (zeros filled), all = sum, attention = H18 total and ignores from/to/batch", async () => {
      await seed();
      const res = await asA().get("/shipments/counts");
      expect(res.status).toBe(200);
      const c = res.body.data;
      expect(Object.keys(c.byStatus).sort()).toEqual([...SHIPMENT_STATUSES].sort());
      expect(c.all).toBe(Object.values(c.byStatus).reduce((a, b) => a + b, 0));
      expect(c.all).toBe(all().length);
      expect(c.byStatus.booking).toBe(1);
      expect(c.byStatus.unknown_booking).toBe(4);

      const attention = await asA().get("/shipments/attention?limit=100");
      expect(attention.body.data.nextCursor).toBeNull();
      expect(c.attention).toBe(attention.body.data.items.length);
      expect(c.attention).toBe(7);

      const narrowed = (await asA().get(`/shipments/counts?batch=${batchId}`)).body.data;
      expect(narrowed.all).toBe(2);
      expect(narrowed.byStatus).toMatchObject({ in_transit: 1, on_hold: 1, booked: 0 });
      expect(narrowed.attention).toBe(c.attention);

      const from = new Date(Date.now() - 45 * DAY).toISOString();
      const recent = (await asA().get(`/shipments/counts?from=${from}`)).body.data;
      expect(recent.all).toBe(all().length - 2);
      expect(recent.attention).toBe(c.attention);

      expect((await asA().get("/shipments/counts?q=x")).status).toBe(400);
    });
  });

  describe("H18 Needs Attention", () => {
    const attention = async (qs = "", as = asA()) => {
      const res = await as.get(`/shipments/attention${qs}`);
      expect(res.status).toBe(200);
      return res.body.data;
    };

    it("6. one reason per row in the ruling's order; since and tries on each row", async () => {
      await seed();
      const data = await attention();
      const byId = Object.fromEntries(data.items.map((i) => [i.id, i]));
      const reasonOf = (r) => byId[String(r._id)]?.reason;
      expect(reasonOf(rows.failed)).toBe("failed");
      expect(reasonOf(rows.stalledFresh)).toBe("stalled");
      expect(reasonOf(rows.stalledOld)).toBe("stalled");
      expect(reasonOf(rows.unknownOld)).toBe("unknown");
      // Steadfast can look an invoice up: Check again, never Resolve (Task 10)
      expect(byId[String(rows.unknownOld._id)].actions).toMatchObject({ canCheck: true, canResolve: false });
      expect(byId[String(rows.failed._id)].actions).toMatchObject({ canCheck: false, canResolve: false });
      expect(reasonOf(rows.unknownFresh)).toBeUndefined();
      expect(reasonOf(rows.exception)).toBe("exception");
      expect(reasonOf(rows.cancelPending)).toBe("provider-cancel-request");
      expect(reasonOf(rows.cancelApproved)).toBeUndefined();
      expect(reasonOf(rows.bookedOld)).toBe("stale");
      expect(reasonOf(rows.deliveredOld)).toBeUndefined();
      expect(reasonOf(rows.booked)).toBeUndefined();
      expect(idsOf(data.items)).toEqual([...idsOf(data.items)].sort().reverse());
      expect(Object.keys(data.items[0]).sort()).toEqual([...DTO_KEYS, "reason", "since", "tries"].sort());

      const failed = byId[String(rows.failed._id)];
      expect(failed.since).toBe(rows.failed.error.at.toISOString());
      expect(failed.tries).toBe(0);
      const stalled = byId[String(rows.stalledFresh._id)];
      expect(stalled.since).toBe(rows.stalledFresh.createdAt.toISOString());
      expect(stalled.tries).toBe(4);

      const unknown = await attention("?reason=unknown");
      expect(idsOf(unknown.items)).toEqual([String(rows.unknownOld._id)]);
      expect(unknown.items[0].reason).toBe("unknown");
    });

    it("6b. reason filters are mutually exclusive: a stalled booking older than 30 min is only under stalled", async () => {
      await seed();
      const stalled = await attention("?reason=stalled");
      expect(idsOf(stalled.items)).toEqual(sortedIds([rows.stalledFresh, rows.stalledOld]));
      const unknown = await attention("?reason=unknown");
      expect(idsOf(unknown.items)).not.toContain(String(rows.stalledOld._id));

      // An exception created 46 days ago is an exception, not stale
      const oldException = await make(inA, "exception", { ago: 46 * DAY });
      // P4: a booked Pathao parcel is stale once neither its webhook nor its poll moved it for 72 h;
      // one its webhook spoke about within that window is not
      const oldPathao = await make(inA, "booked", { ago: 4 * DAY, provider: "pathao" });
      const heardPathao = await make(inA, "booked", { ago: 4 * DAY, provider: "pathao", sync: { lastWebhookAt: new Date(Date.now() - DAY) } });
      expect(idsOf((await attention("?limit=100")).items)).not.toContain(String(heardPathao._id));
      const stale = await attention("?reason=stale");
      expect(idsOf(stale.items)).toEqual(sortedIds([rows.bookedOld, oldPathao]));
      expect(idsOf((await attention("?reason=exception")).items)).toContain(String(oldException._id));

      let total = 0;
      for (const reason of query.ATTENTION_REASONS) {
        const page = await attention(`?reason=${reason}&limit=100`);
        page.items.forEach((i) => expect(i.reason).toBe(reason));
        total += page.items.length;
      }
      expect(total).toBe((await attention("?limit=100")).items.length);
      expect((await asA().get("/shipments/attention?reason=bogus")).status).toBe(400);
    });

    it("6c. pages with a cursor", async () => {
      await seed();
      const first = await attention("?limit=3");
      expect(first.items).toHaveLength(3);
      const second = await attention(`?limit=100&cursor=${first.nextCursor}`);
      const whole = await attention("?limit=100");
      expect([...idsOf(first.items), ...idsOf(second.items)]).toEqual(idsOf(whole.items));
    });

    it("attentionReasonOf is pure and follows the same order", () => {
      const now = new Date("2026-06-01T00:00:00Z");
      const at = (ms) => new Date(now.getTime() - ms);
      const r = (s) => query.attentionReasonOf({ active: true, createdAt: at(0), ...s }, now);
      expect(r({ status: "failed", active: false })).toBe("failed");
      expect(r({ status: "unknown_booking", createdAt: at(40 * MIN), reconcile: { lastResult: "stalled" } })).toBe("stalled");
      expect(r({ status: "unknown_booking", createdAt: at(31 * MIN) })).toBe("unknown");
      expect(r({ status: "unknown_booking", createdAt: at(10 * MIN) })).toBeNull();
      // Inside a webhook window (Pathao) it is not staff's yet; after it, it is
      expect(r({ status: "unknown_booking", createdAt: at(40 * MIN), awaitingWebhookUntil: new Date(now.getTime() + MIN) })).toBeNull();
      expect(r({ status: "unknown_booking", createdAt: at(40 * MIN), awaitingWebhookUntil: at(MIN) })).toBe("unknown");
      expect(r({ status: "exception", createdAt: at(50 * DAY) })).toBe("exception");
      expect(r({ status: "booked", providerCancelRequest: { externalId: "c", verifyStatus: null } })).toBe("provider-cancel-request");
      expect(r({ status: "booked", providerCancelRequest: { externalId: "c", verifyStatus: "rejected" } })).toBeNull();
      expect(r({ status: "booked", createdAt: at(46 * DAY) })).toBe("stale");
      expect(r({ status: "delivered", createdAt: at(46 * DAY) })).toBeNull();
    });
  });

  describe("POST /shipments/:id/check", () => {
    const check = (id, as = asA()) => as.post(`/shipments/${id}/check`).send({});
    const INVOICE = "SL-STALLED1";
    const stalledShipment = (over = {}) => make(inA, "unknown_booking", {
      invoice: INVOICE, consignmentId: null, trackingCode: null, reconcile: { tries: 4, lastResult: "stalled" }, ...over,
    });
    const adopt = () => ({
      status: nock(ORIGIN).get(`/api/v1/status_by_invoice/${INVOICE}`).once().reply(...reply("status_by_invoice")),
      trackings: nock(ORIGIN).get(`/api/v1/trackings_by_invoice/${INVOICE}`).once().reply(...reply("trackings")),
    });

    it("7. adopts a stalled booking; a repeat within 60 s is 429; no reconcile job is added", async () => {
      const s = await stalledShipment();
      const delayedBefore = (await courierQueue.getDelayed()).length;
      const sf = adopt();
      const res = await check(String(s._id));
      expect(res.status).toBe(200);
      expect(sf.status.isDone()).toBe(true);
      expect(res.body.data.result).toBe("adopted");
      expect(Object.keys(res.body.data.shipment).sort()).toEqual(DTO_KEYS);
      // status_by_invoice answers "pending", which maps past booked to in_transit
      expect(res.body.data.shipment).toMatchObject({ id: String(s._id), consignmentId: "1424107", status: "in_transit" });
      expect(await load(s._id)).toMatchObject({ consignmentId: "1424107", active: true, reconcile: { lastResult: "adopted" } });

      // Adopted, so no longer checkable: the 60 s limit is shown on one that stays stalled
      await inA(() => Shipment.updateOne({ _id: s._id }, { $set: { invoice: "SL-ADOPTED" } }));
      const still = await stalledShipment();
      nock(ORIGIN).get(`/api/v1/status_by_invoice/${INVOICE}`).once().reply(...reply("status_by_invoice"));
      nock(ORIGIN).get(`/api/v1/trackings_by_invoice/${INVOICE}`).once().reply(200, { status: 200, tracking: [] });
      const first = await check(String(still._id));
      expect(first.status).toBe(200);
      expect(first.body.data.result).toBe("stalled");
      const logs = await apiLogs();
      const again = await check(String(still._id));
      expect(await apiLogs()).toBe(logs);
      expect(again.status).toBe(429);
      expectErrorEnvelope(again.body, 429);
      expect(again.body.code).toBe("REFRESH_TOO_SOON");
      expect(new Date(again.body.data.retryAt).getTime()).toBeGreaterThan(Date.now() + 40000);

      expect((await courierQueue.getDelayed()).length).toBe(delayedBefore);
    });

    it("7b. a booked shipment is 422 NOT_CHECKABLE and spends no slot", async () => {
      const s = await make(inA, "booked");
      const res = await check(String(s._id));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
      expect(res.body.data.reasons).toEqual([
        { code: "NOT_CHECKABLE", message: "Only a booking still waiting on Steadfast can be checked." },
      ]);
      expect(await testRedis().exists(sync.checkKey(A._id, s._id))).toBe(0);
    });

    it("7c. while a lease is held: 202 Already being checked, no HTTP, and the slot is given back", async () => {
      const s = await make(inA, "booking", { consignmentId: null, reconcile: { leaseUntil: new Date(Date.now() + 5 * MIN) } });
      const res = await check(String(s._id));
      expect(res.status).toBe(202);
      expect(res.body.message).toBe("Already being checked");
      expect(res.body.data.shipment.id).toBe(String(s._id));
      expect(await apiLogs()).toBe(0);
      expect(await testRedis().exists(sync.checkKey(A._id, s._id))).toBe(0);
    });

    it("7d. a paused store answers its code with no HTTP, and the slot is given back", async () => {
      const s = await stalledShipment();
      await inA(() => CourierIntegrationState.updateOne(
        { provider: "steadfast" }, { $set: { pausedUntil: new Date(Date.now() + 10 * MIN) } }, { upsert: true },
      ));
      const res = await check(String(s._id));
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("COURIER_RATE_LIMITED");
      expect(await apiLogs()).toBe(0);
      expect(await testRedis().exists(sync.checkKey(A._id, s._id))).toBe(0);
    });

    it("7e. a bulk shipment settled by check moves its batch item out of checking (F4)", async () => {
      const batch = await inA(() => CourierBatch.create({
        provider: "steadfast", total: 1, chunks: 1, status: "completed",
        items: [{ order: new mongoose.Types.ObjectId(), invoice: INVOICE, chunk: 0, round: 0, status: "checking" }],
        counts: { booked: 0, failed: 0, skipped: 0, pending: 0, checking: 1 },
      }));
      const s = await stalledShipment({ order: batch.items[0].order, batch: batch._id, source: "bulk" });
      await inA(() => CourierBatch.updateOne({ _id: batch._id }, { $set: { "items.0.shipment": s._id } }));
      adopt();
      const res = await check(String(s._id));
      expect(res.status).toBe(200);
      const after = await inA(() => CourierBatch.findById(batch._id).lean());
      expect(after.items[0].status).toBe("booked");
      expect(after.counts).toMatchObject({ booked: 1, checking: 0 });
    });
  });

  describe("permissions, isolation, gate, route order", () => {
    it("8. view sees H7/H8 only; edit sees H18; flag off is 404 on all four", async () => {
      const s = await make(inA, "unknown_booking", { consignmentId: null });
      const viewer = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view"] } }));
      expect((await asA(viewer).get("/shipments")).status).toBe(200);
      expect((await asA(viewer).get("/shipments/counts")).status).toBe(200);
      expect((await asA(viewer).get("/shipments/attention")).status).toBe(403);
      expect((await asA(viewer).post(`/shipments/${s._id}/check`).send({})).status).toBe(403);
      expect(await testRedis().exists(sync.checkKey(A._id, s._id))).toBe(0);

      const editor = tokenFor(await createUserIn(A, { grants: { "courier-delivery": ["view", "edit"] } }));
      expect((await asA(editor).get("/shipments/attention")).status).toBe(200);

      await connect(A, { courierV2: false });
      expect((await asA().get("/shipments")).status).toBe(404);
      expect((await asA().get("/shipments/counts")).status).toBe(404);
      expect((await asA().get("/shipments/attention")).status).toBe(404);
      expect((await asA().post(`/shipments/${s._id}/check`).send({})).status).toBe(404);
    });

    it("9. B's shipment never shows in A's lists or counts, and A cannot check it", async () => {
      await seed();
      const ids = [
        ...idsOf((await list("?limit=100")).items),
        ...idsOf((await asA().get("/shipments/attention?limit=100")).body.data.items),
      ];
      expect(ids).not.toContain(String(rows.other._id));
      const counts = (await asA().get("/shipments/counts")).body.data;
      expect(counts.all).toBe(all().length);

      const bList = await list("", asB());
      expect(idsOf(bList.items)).toEqual([String(rows.other._id)]);
      expect((await asB().get("/shipments/counts")).body.data).toMatchObject({ all: 1, attention: 1 });

      const res = await asA().post(`/shipments/${rows.other._id}/check`).send({});
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Shipment not found");
      expect(await inB(() => Shipment.countDocuments({}))).toBe(1);
    });

    it("10. /counts, /attention, /ready and /batches/:id are not captured by /:id", async () => {
      const counts = await asA().get("/shipments/counts");
      expect(counts.body.data).toHaveProperty("byStatus");
      const att = await asA().get("/shipments/attention");
      expect(att.body.data).toHaveProperty("items");
      const ready = await asA().get("/shipments/ready");
      expect(ready.status).toBe(200);
      expect(ready.body.data).toHaveProperty("items");
      const batch = await asA().get(`/shipments/batches/${new mongoose.Types.ObjectId()}`);
      expect(batch.status).toBe(404);
      expect(batch.body.message).toBe("Batch not found");
      for (const r of [counts, att, ready]) expect(r.body.message).not.toBe("Shipment not found");
    });
  });
});
