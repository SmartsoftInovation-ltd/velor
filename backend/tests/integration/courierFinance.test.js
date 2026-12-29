// Sprint 5 Task 9: payouts sync (job), F1 balance, F2 payouts, F3 payout detail, F4 COD report and CSV
const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { runForTenant } = require("../../src/tenancy/context");
const { tenantJob } = require("../../src/tenancy/queue");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const CourierPayout = require("../../src/models/courierPayout.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { cache } = require("../../src/config/redis.config");
const { courierQueue, payoutsJobId } = require("../../src/queues/courier.queue");
const { processCourierJob } = require("../../src/workers/courier.worker");
const { processWebhookEvent } = require("../../src/service/couriers/courierWebhook.service");
const { toCsv } = require("../../src/service/couriers/courierPayout.service");
const { parseWebhook } = require("../../src/service/couriers/providers/steadfast/steadfastWebhook");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const PAYMENTS = "/api/v1/payments";
const DETAIL = "/api/v1/payments/SFC-88213";
const BALANCE = "/api/v1/get_balance";
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};
let seq = 0;

describe("Task 9: payouts sync, balance, payouts, payout detail, COD report", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const runJob = (job) => tenantJob(processCourierJob)({ id: "j", data: { tenantId: String(A._id) }, ...job });
  const syncJob = () => runJob({ name: "payouts-sync" });

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
  };
  const make = async (status = "delivered", over = {}, tenant = A) => {
    seq += 1;
    const doc = await runForTenant(tenant._id, () => Shipment.create({
      order: new mongoose.Types.ObjectId(),
      provider: "steadfast",
      invoice: `INV-${seq}`,
      status,
      active: Shipment.isActiveStatus(status),
      consignmentId: String(7000 + seq),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
      codAmount: 1060,
      ...over,
    }));
    return String(doc._id);
  };
  // The payout fixture's two parcels: SL-1A2B3C4D (1424107) and SL-5E6F7A8B (1424108)
  const listMock = (times = 1) => nock(ORIGIN).get(PAYMENTS).query(true).times(times).reply(...reply("payments.list"));
  const detailMock = (times = 1) => nock(ORIGIN).get(DETAIL).times(times).reply(...reply("payment.detail"));

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), CourierPayout.init(), CourierIntegrationState.init(), CourierWebhookEvent.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  it("1. payouts-sync: payout stored, matched by invoice, unknown parcel left; a re-run makes no second detail call", async () => {
    const hit = await make("delivered", { invoice: "SL-1A2B3C4D", consignmentId: "9999" });
    const list = listMock(2);
    const detail = detailMock(1);

    const first = await syncJob();
    expect(first).toMatchObject({ result: "done", fetched: 1, created: 1, detailed: 1, matched: 1 });
    const payout = await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean());
    expect(payout).toMatchObject({ provider: "steadfast", amount: 12450, charges: 124, total: 12450, method: "bKash", statusLabel: "Paid", matchedShipments: 1 });
    expect(payout.parcels).toHaveLength(2);
    expect(payout.paidAt).toBeInstanceOf(Date);
    expect(payout.syncedAt).toBeInstanceOf(Date);
    expect(payout.raw.paymentId).toBe("SFC-88213");
    const s = await load(hit);
    expect(s.payout).toMatchObject({ paymentId: "SFC-88213" });
    expect(String(s.payout.payoutId)).toBe(String(payout._id));
    expect(s.payout.paidAt).toBeInstanceOf(Date);

    // Second run: page 1 only, the known payout holds parcels, so no detail call
    const second = await syncJob();
    expect(second).toMatchObject({ result: "done", fetched: 1, created: 0, detailed: 0, matched: 0 });
    expect(detail.isDone()).toBe(true);
    expect(list.isDone()).toBe(true);
    expect(await inA(() => CourierPayout.countDocuments())).toBe(1);
  });

  it("2. a detail with only consignment ids still matches by consignment", async () => {
    const hit = await make("delivered", { invoice: "OTHER-INV", consignmentId: "1424108" });
    listMock();
    const body = loadFixture("payment.detail").body;
    body.parcels = body.parcels.map(({ invoice, ...rest }) => rest);
    nock(ORIGIN).get(DETAIL).reply(200, body);
    const out = await syncJob();
    expect(out.matched).toBe(1);
    expect((await load(hit)).payout.paymentId).toBe("SFC-88213");
  });

  it("3. F2 lists newest first, filters by status; F3 returns parcels with the shipment DTO or null; unknown id is 404", async () => {
    const hit = await make("delivered", { invoice: "SL-1A2B3C4D" });
    listMock();
    detailMock();
    await syncJob();
    await inA(() => CourierPayout.create({
      provider: "steadfast", paymentId: "SFC-NEW", amount: 500, charges: 10, total: 490, statusLabel: "Ready",
      providerCreatedAt: new Date("2030-01-01T00:00:00Z"), readyAt: new Date("2030-01-01T00:00:00Z"), syncedAt: new Date("2030-01-02T00:00:00Z"),
    }));

    const all = await asA().get("/courier-finance/steadfast/payouts");
    expect(all.status).toBe(200);
    expect(all.body.data.items.map((i) => i.paymentId)).toEqual(["SFC-NEW", "SFC-88213"]);
    expect(all.body.data.items[1]).toMatchObject({ paymentId: "SFC-88213", amount: 12450, charges: 124, total: 12450, method: "bKash", status: "paid", matchedShipments: 1 });
    expect(all.body.data.items[0].status).toBe("ready");
    expect(all.body.data.lastSyncedAt).not.toBeNull();

    const ready = await asA().get("/courier-finance/steadfast/payouts?status=ready");
    expect(ready.body.data.items.map((i) => i.paymentId)).toEqual(["SFC-NEW"]);
    const paid = await asA().get("/courier-finance/steadfast/payouts?status=paid&limit=1");
    expect(paid.body.data.items.map((i) => i.paymentId)).toEqual(["SFC-88213"]);
    expect(paid.body.data.nextCursor).toBeNull();
    const page1 = await asA().get("/courier-finance/steadfast/payouts?limit=1");
    expect(page1.body.data.items).toHaveLength(1);
    const page2 = await asA().get(`/courier-finance/steadfast/payouts?limit=1&cursor=${page1.body.data.nextCursor}`);
    expect(page2.body.data.items.map((i) => i.paymentId)).toEqual(["SFC-88213"]);
    expect((await asA().get("/courier-finance/steadfast/payouts?status=nope")).status).toBe(400);

    const detail = await asA().get("/courier-finance/steadfast/payouts/SFC-88213");
    expect(detail.status).toBe(200);
    expect(detail.body.data.payout.paymentId).toBe("SFC-88213");
    const [matched, unknown] = detail.body.data.parcels;
    expect(matched).toMatchObject({ invoice: "SL-1A2B3C4D", consignmentId: "1424107", codAmount: 1060, charge: 100 });
    expect(matched.shipment.id).toBe(hit);
    expect(unknown).toMatchObject({ invoice: "SL-5E6F7A8B", shipment: null });

    const missing = await asA().get("/courier-finance/steadfast/payouts/NOPE");
    expectErrorEnvelope(missing.body, 404);
  });

  it("4. F1 balance: cached for the TTL, Redis down calls through, negative as is, 503 -> 502, paused store has its code", async () => {
    const one = nock(ORIGIN).get(BALANCE).once().reply(...reply("balance"));
    const first = await asA().get("/courier-finance/steadfast/balance");
    expect(first.status).toBe(200);
    expect(first.body.data.balance).toBe(12450);
    expect(typeof first.body.data.cachedAt).toBe("string");
    const second = await asA().get("/courier-finance/steadfast/balance");
    expect(second.body.data).toEqual(first.body.data);
    expect(one.isDone()).toBe(true);
    expect(await cache.ttl(`p:courier:balance:${A._id}`)).toBeGreaterThan(290);
    // B has its own key
    expect(await cache.get(`p:courier:balance:${B._id}`)).toBeNull();

    // Redis down: both calls reach Steadfast
    await cache.flushdb();
    jest.spyOn(cache, "get").mockRejectedValue(new Error("redis down"));
    jest.spyOn(cache, "set").mockRejectedValue(new Error("redis down"));
    const calls = nock(ORIGIN).get(BALANCE).times(2).reply(...reply("balance.negative"));
    const down = await asA().get("/courier-finance/steadfast/balance");
    expect(down.status).toBe(200);
    expect(down.body.data.balance).toBe(-150);
    await asA().get("/courier-finance/steadfast/balance");
    expect(calls.isDone()).toBe(true);
    jest.restoreAllMocks();

    // Steadfast failure
    await cache.flushdb();
    nock(ORIGIN).get(BALANCE).times(3).reply(503, { message: "down" });
    const failed = await asA().get("/courier-finance/steadfast/balance");
    expectErrorEnvelope(failed.body, 502);
    expect(failed.body.code).toBe("COURIER_UNAVAILABLE");
    expect(JSON.stringify(failed.body)).not.toContain(TEST_KEYS.apiKey);

    // Paused store: its coded error, no HTTP
    nock.cleanAll();
    const none = nock(ORIGIN).get(BALANCE).reply(...reply("balance"));
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    const paused = await asA().get("/courier-finance/steadfast/balance");
    expect(paused.status).toBe(502);
    expect(paused.body.code).toBe("COURIER_AUTH_FAILED");
    expect(none.isDone()).toBe(false);
  });

  it("5. F4 summary: hand-computed sums, awaiting approval kept out of delivered, 2-decimal rounding", async () => {
    await make("booked", { codAmount: 1000, deliveryCharge: 60 });
    await make("awaiting_approval", { codAmount: 500, deliveryCharge: 60 });
    await make("delivered", { codAmount: 1060.5, deliveryCharge: 100 });
    await make("delivered", { codAmount: 2000, codCollected: 0.25, deliveryCharge: null, payout: { paymentId: "SFC-1", paidAt: new Date() } });
    await make("partially_delivered", { codAmount: 800, codCollected: 400, deliveryCharge: 70.1, payout: { paymentId: "SFC-1", paidAt: new Date() } });
    await make("delivered", { codAmount: 100, payout: { paymentId: "SFC-READY", paidAt: null } }); // ready payout: not paid out yet
    await make("in_transit", { codAmount: 300 });
    await make("failed", { codAmount: 9999 });
    await make("booking", { codAmount: 9999 });
    await make("unknown_booking", { codAmount: 9999 });

    const res = await asA().get("/courier-finance/cod-report");
    expect(res.status).toBe(200);
    expect(res.body.data.summary).toEqual({
      booked: 5760.5, // 1000 + 500 + 1060.5 + 2000 + 800 + 100 + 300
      awaitingApproval: 500,
      delivered: 1560.75, // 1060.5 + 0.25 + 400 + 100
      paidOut: 400.25, // 0.25 + 400 (the ready payout is not paid)
      outstanding: 1160.5, // 1560.75 - 400.25
      deliveryCharges: 290.1, // 60 + 60 + 100 + 70.1
      quotedCharges: 0, // P4: no parcel here carries a booking quote
      unreconciled: 0,
      counts: { booked: 7, delivered: 4, paidOut: 2 },
    });
    expect(res.body.data.items).toHaveLength(7);
    expect(res.body.data.nextCursor).toBeNull();
    const page = await asA().get("/courier-finance/cod-report?limit=4");
    expect(page.body.data.items).toHaveLength(4);
    expect(page.body.data.nextCursor).toBeTruthy();
    const next = await asA().get(`/courier-finance/cod-report?limit=4&cursor=${page.body.data.nextCursor}`);
    expect(next.body.data.items).toHaveLength(3);
    // A range with nothing in it
    const empty = await asA().get("/courier-finance/cod-report?from=2000-01-01T00:00:00Z&to=2000-01-02T00:00:00Z");
    expect(empty.body.data.summary).toMatchObject({ booked: 0, delivered: 0, counts: { booked: 0, delivered: 0, paidOut: 0 } });
  });

  it("6. F4 CSV: header, one quoted row per shipment, formula cells prefixed, attachment headers", async () => {
    await make("delivered", { invoice: "=HYPERLINK(\"x\")", codAmount: 1060.5, deliveryCharge: 100, payout: { paymentId: "SFC-88213", paidAt: new Date("2026-09-19T10:31:07Z") } });
    await make("booked", { invoice: "INV-PLAIN", codAmount: 700 });
    const res = await asA().get("/courier-finance/cod-report?format=csv&from=2026-01-01T00:00:00Z&to=2030-01-01T00:00:00Z").buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv; charset=utf-8/i);
    // P4: the report covers every courier unless ?provider names one; the name says which
    expect(res.headers["content-disposition"]).toBe('attachment; filename="courier-cod-2026-01-01-2030-01-01.csv"');
    expect(res.headers["x-truncated"]).toBeUndefined();
    const lines = res.text.split("\r\n").filter(Boolean);
    // Courier and Quoted charge are appended, so the first eight columns keep their place
    expect(lines[0]).toBe("Invoice,Consignment,Status,COD,Collected,Delivery charge,Payment,Paid at,Courier,Quoted charge");
    expect(lines).toHaveLength(3);
    const delivered = lines.find((l) => l.includes("HYPERLINK"));
    expect(delivered.startsWith("\"'=HYPERLINK(\"\"x\"\")\",")).toBe(true);
    expect(delivered).toContain("\"1060.50\",\"1060.50\",\"100.00\",\"SFC-88213\",\"2026-09-19T10:31:07.000Z\",\"steadfast\",\"\"");
    const booked = lines.find((l) => l.includes("INV-PLAIN"));
    expect(booked).toMatch(/^"INV-PLAIN","\d+","booked","700.00","","","","","steadfast",""$/);
    const one = await asA().get("/courier-finance/cod-report?format=csv&provider=steadfast&from=2026-01-01T00:00:00Z&to=2030-01-01T00:00:00Z").buffer(true);
    expect(one.headers["content-disposition"]).toBe('attachment; filename="steadfast-cod-2026-01-01-2030-01-01.csv"');
  });

  it("5b. a payout synced as ready is paid on the next sync: paidAt set, shipments updated, the summary moves it to paid out", async () => {
    const hit = await make("delivered", { invoice: "SL-1A2B3C4D", codAmount: 1060 });
    const ready = loadFixture("payments.list").body;
    Object.assign(ready.payments[0], { paid_at: null, status_label: "Ready" });
    nock(ORIGIN).get(PAYMENTS).query(true).once().reply(200, ready);
    detailMock();
    await syncJob();
    expect((await load(hit)).payout.paidAt ?? null).toBeNull();
    let summary = (await asA().get("/courier-finance/cod-report")).body.data.summary;
    expect(summary).toMatchObject({ delivered: 1060, paidOut: 0, outstanding: 1060 });

    listMock(); // now paid
    const second = await syncJob();
    expect(second).toMatchObject({ fetched: 1, detailed: 0 });
    expect((await load(hit)).payout.paidAt).toBeInstanceOf(Date);
    expect((await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean())).paidAt).toBeInstanceOf(Date);
    summary = (await asA().get("/courier-finance/cod-report")).body.data.summary;
    expect(summary).toMatchObject({ delivered: 1060, paidOut: 1060, outstanding: 0, counts: { paidOut: 1 } });
  });

  it("6c. a capped export says so: X-Truncated, a final marker line, and an exposed header list", async () => {
    process.env.COURIER_COD_CSV_CAP = "2";
    try {
      await make("booked", { invoice: "T-1" });
      await make("booked", { invoice: "T-2" });
      await make("booked", { invoice: "T-3" });
      const res = await asA().get("/courier-finance/cod-report?format=csv").buffer(true);
      expect(res.headers["x-truncated"]).toBe("true");
      const lines = res.text.split("\r\n").filter(Boolean);
      expect(lines).toHaveLength(4); // header, 2 rows, marker
      expect(lines[3]).toBe('"Truncated at 2 rows, narrow the date range"');
      // exactly at the cap is not truncated
      process.env.COURIER_COD_CSV_CAP = "3";
      const full = await asA().get("/courier-finance/cod-report?format=csv").buffer(true);
      expect(full.headers["x-truncated"]).toBeUndefined();
      expect(full.text.split("\r\n").filter(Boolean)).toHaveLength(4);
    } finally {
      delete process.env.COURIER_COD_CSV_CAP;
    }
    const probe = await asA().get("/courier-finance/cod-report");
    expect(`${probe.headers["access-control-expose-headers"] ?? ""}`).toMatch(/X-Truncated/i);
  });

  it("T6 case 1: the CSV ends with a note and X-Unreconciled when parcels predate payout tracking; none when nothing is left out", async () => {
    await make("delivered", { invoice: "INV-IN", codAmount: 1000 });
    await imported(5000, 31);
    const res = await asA().get("/courier-finance/cod-report?format=csv").buffer(true);
    expect(res.headers["x-unreconciled"]).toBe("5000.00");
    expect(`${res.headers["access-control-expose-headers"] ?? ""}`).toMatch(/X-Unreconciled/i);
    const lines = res.text.split("\r\n").filter(Boolean);
    expect(lines).toHaveLength(4); // header, 2 rows, note
    expect(lines.at(-1)).toBe("Note,Excludes 5000.00 BDT from parcels delivered before payout tracking started,,,,,,,,");
    // The note sits after the data rows, so it is the only line starting with Note
    expect(lines.filter((l) => l.startsWith("Note,"))).toHaveLength(1);

    await inA(() => Shipment.deleteMany({}));
    await make("delivered", { invoice: "INV-ONLY", codAmount: 100 });
    const clean = await asA().get("/courier-finance/cod-report?format=csv").buffer(true);
    expect(clean.headers["x-unreconciled"]).toBeUndefined();
    expect(clean.text).not.toContain("Note,");
    expect(clean.text.split("\r\n").filter(Boolean)).toHaveLength(2);
  });

  it("T6 case 2: the filename days are the Asia/Dhaka days of from and to", async () => {
    // 18:30Z on 30 June is 00:30 on 1 July in Dhaka
    const res = await asA().get("/courier-finance/cod-report?format=csv&from=2025-12-31T18:30:00.000Z&to=2026-06-30T18:30:00.000Z").buffer(true);
    expect(res.headers["content-disposition"]).toBe('attachment; filename="courier-cod-2026-01-01-2026-07-01.csv"');
    const open = await asA().get("/courier-finance/cod-report?format=csv&to=2026-06-30T18:30:00.000Z").buffer(true);
    expect(open.headers["content-disposition"]).toBe('attachment; filename="courier-cod-all-2026-07-01.csv"');
  });

  it("T6 case 3: a paused store gets its coded error, never a warm cached balance", async () => {
    nock(ORIGIN).get(BALANCE).once().reply(...reply("balance"));
    expect((await asA().get("/courier-finance/steadfast/balance")).status).toBe(200);
    expect(await cache.get(`p:courier:balance:${A._id}`)).not.toBeNull();
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    const paused = await asA().get("/courier-finance/steadfast/balance");
    expect(paused.status).toBe(502);
    expect(paused.body.code).toBe("COURIER_AUTH_FAILED");
    expect(paused.body.data?.balance).toBeUndefined();
  });

  it("T6 case 4: a re-sync keeps the original providerCreatedAt when Steadfast's value differs", async () => {
    listMock(); // created_at 2026-09-18 11:04:22 Dhaka
    detailMock();
    await syncJob();
    const first = (await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean())).providerCreatedAt;
    const changed = loadFixture("payments.list").body;
    changed.payments[0].created_at = "2026-10-30 08:00:00";
    nock(ORIGIN).get(PAYMENTS).query(true).once().reply(200, changed);
    await syncJob();
    const again = (await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean())).providerCreatedAt;
    expect(again.getTime()).toBe(first.getTime());
  });

  it("T6 case 5: a zero-parcel payout is re-read only when its listed status changed", async () => {
    const emptyDetail = { ...loadFixture("payment.detail").body, parcels: [] };
    const listWith = (label) => {
      const body = loadFixture("payments.list").body;
      Object.assign(body.payments[0], { paid_at: null, status_label: label });
      nock(ORIGIN).get(PAYMENTS).query(true).once().reply(200, body);
    };
    listWith("Ready");
    nock(ORIGIN).get(DETAIL).once().reply(200, emptyDetail);
    expect(await syncJob()).toMatchObject({ detailed: 1 });
    expect((await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean())).detailStatus).toBe("Ready");

    listWith("Ready");
    const unused = nock(ORIGIN).get(DETAIL).once().reply(200, emptyDetail);
    expect(await syncJob()).toMatchObject({ fetched: 1, detailed: 0 });
    expect(unused.isDone()).toBe(false);

    listWith("Paid");
    expect(await syncJob()).toMatchObject({ detailed: 1 });
    expect(unused.isDone()).toBe(true);
    expect((await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean())).detailStatus).toBe("Paid");
  });

  it("T6 case 6: a watched unpaid payout missing from a page that reaches past 30 days is read directly, with no page 2", async () => {
    await inA(() => CourierPayout.create({
      provider: "steadfast", paymentId: "SFC-GONE", statusLabel: "Ready", paidAt: null,
      providerCreatedAt: new Date(Date.now() - 5 * 24 * 3600000), parcels: [],
    }));
    const old = new Date(Date.now() - 40 * 24 * 3600000 + 6 * 3600000).toISOString().slice(0, 19).replace("T", " ");
    const body = loadFixture("payments.list").body;
    body.payments = Array.from({ length: 10 }, (_, i) => ({ ...body.payments[0], payment_id: `OLD-${i}`, created_at: old }));
    const pages = [];
    nock(ORIGIN).get(PAYMENTS).query(true).times(2).reply(function listPage(uri) {
      pages.push(uri);
      return [200, body];
    });
    nock(ORIGIN).get(/\/api\/v1\/payments\/OLD-\d/).times(10).reply(200, { ...loadFixture("payment.detail").body, parcels: [] });
    let goneCalls = 0;
    nock(ORIGIN).get("/api/v1/payments/SFC-GONE").times(3).reply(() => {
      goneCalls += 1;
      return [200, { ...loadFixture("payment.detail").body, parcels: [] }];
    });
    await syncJob();
    expect(pages).toHaveLength(1);
    expect(goneCalls).toBe(1);
  });

  // Shared by the two direct-read cases: ten old rows push the walk past the 30-day window
  const oldPage = () => {
    const old = new Date(Date.now() - 40 * 24 * 3600000 + 6 * 3600000).toISOString().slice(0, 19).replace("T", " ");
    const body = loadFixture("payments.list").body;
    body.payments = Array.from({ length: 10 }, (_, i) => ({ ...body.payments[0], payment_id: `OLD-${i}`, created_at: old }));
    nock(ORIGIN).get(PAYMENTS).query(true).once().reply(200, body);
    nock(ORIGIN).get(/\/api\/v1\/payments\/OLD-\d/).times(10).reply(200, { ...loadFixture("payment.detail").body, parcels: [] });
  };
  const watched = (paymentId, daysAgo, parcels = []) => inA(() => CourierPayout.create({
    provider: "steadfast", paymentId, statusLabel: "Ready", paidAt: null, providerCreatedAt: new Date(Date.now() - daysAgo * 24 * 3600000), parcels,
  }));

  it("T6 fix 1: one failing direct read does not stop the sync; the next watched payout is still read", async () => {
    await watched("GONE-A", 3);
    await watched("GONE-B", 5);
    oldPage();
    nock(ORIGIN).get("/api/v1/payments/GONE-A").times(3).reply(404, { message: "not found" });
    const b = nock(ORIGIN).get("/api/v1/payments/GONE-B").once().reply(200, { ...loadFixture("payment.detail").body, parcels: [] });
    await expect(syncJob()).resolves.toMatchObject({ result: "done" });
    expect(b.isDone()).toBe(true);
  });

  it("T6 fix 2: a direct read that comes back with no parcels keeps the stored ones", async () => {
    await watched("GONE-C", 5, [{ invoice: "SL-KEEP", consignmentId: "1", codAmount: 10, charge: 1 }]);
    oldPage();
    nock(ORIGIN).get("/api/v1/payments/GONE-C").once().reply(200, { ...loadFixture("payment.detail").body, parcels: [] });
    await syncJob();
    const kept = await inA(() => CourierPayout.findOne({ paymentId: "GONE-C" }).lean());
    expect(kept.parcels).toHaveLength(1);
    expect(kept.parcels[0].invoice).toBe("SL-KEEP");
  });

  it("T6 follow-up: a first-time detail read that answers 404 skips that payout and the sync still finishes", async () => {
    listMock();
    nock(ORIGIN).get(DETAIL).times(3).reply(404, { message: "not found" });
    await expect(syncJob()).resolves.toMatchObject({ result: "done", fetched: 1, created: 1, detailed: 0, matched: 0 });
    const stored = await inA(() => CourierPayout.findOne({ paymentId: "SFC-88213" }).lean());
    expect(stored.detailStatus).toBeNull(); // not marked read: the next sync tries again
  });

  it("6b. toCsv guards every leading formula character", () => {
    const row = (invoice) => ({ invoice, consignmentId: "1", status: "delivered", cod: 1, collected: 1, deliveryCharge: 0, payment: null, paidAt: null });
    for (const bad of ["=1+1", "+1", "-1", "@SUM", "\tx", "\rx"]) {
      expect(toCsv([row(bad)]).split("\r\n")[1].startsWith(`"'${bad.replace(/"/g, '""')}"`)).toBe(true);
    }
    expect(toCsv([row("SL-1")]).split("\r\n")[1].startsWith("\"SL-1\"")).toBe(true);
    // an amount is a number, not a formula: a negative one keeps its sign
    const neg = toCsv([{ ...row("SL-2"), cod: -5, collected: -1.5, deliveryCharge: -0.1 }]).split("\r\n")[1];
    expect(neg).toContain('"-5.00","-1.50","-0.10"');
    expect(toCsv([]).endsWith("\r\n")).toBe(true);
  });

  it("7. a stored payment_request event leads to a payouts-sync job that runs syncPayouts", async () => {
    const hit = await make("delivered", { invoice: "SL-5E6F7A8B" });
    const body = { notification_type: "payment_request", payment_request_id: "SFC-88213", message: "ready" };
    const p = parseWebhook(body);
    const event = await inA(() => CourierWebhookEvent.create({
      provider: "steadfast", receivedAt: new Date(), authOk: true, signatureOk: true, dedupeKey: "steadfast:t9-1", headers: {}, body,
      parsed: { notificationType: p.notificationType, consignmentId: p.consignmentId, invoice: p.invoice, status: p.status, deliveryCharge: p.deliveryCharge, codAmount: p.codAmount, updatedAt: p.updatedAt },
    }));
    const now = new Date("2026-06-01T12:03:00Z");
    expect((await inA(() => processWebhookEvent(event._id, { now: () => now }))).result).toBe("applied");
    const slot = `hook-${Math.floor(now.getTime() / 600000)}`;
    const job = await courierQueue.getJob(payoutsJobId(A._id, slot));
    expect(job.name).toBe("payouts-sync");
    listMock();
    detailMock();
    expect(await tenantJob(processCourierJob)(job)).toMatchObject({ result: "done", matched: 1 });
    expect((await load(hit)).payout.paymentId).toBe("SFC-88213");
  });

  it("7b. a store that cannot call Steadfast defers the job quietly; a Steadfast failure fails it", async () => {
    nock(ORIGIN).get(PAYMENTS).query(true).times(3).reply(503, { message: "down" });
    await expect(syncJob()).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    expect(await syncJob()).toEqual({ result: "deferred", code: "COURIER_AUTH_FAILED" });
  });

  it("8. permissions, flag off and tenant isolation", async () => {
    const paths = [
      "/courier-finance/steadfast/balance",
      "/courier-finance/steadfast/payouts",
      "/courier-finance/steadfast/payouts/SFC-88213",
      "/courier-finance/cod-report",
    ];
    nock(ORIGIN).get(BALANCE).reply(...reply("balance"));
    listMock();
    detailMock();
    await syncJob();
    const viewer = await createUserIn(A, { grants: { "courier-delivery": ["view"] } });
    for (const p of paths) expect((await asA(tokenFor(viewer)).get(p)).status).toBe(200);

    const nobody = await createUserIn(A);
    for (const p of paths) expect((await asA(tokenFor(nobody)).get(p)).status).toBe(403);

    // B never sees A's payouts, and A's payout id in B is a 404
    expect((await asB().get("/courier-finance/steadfast/payouts")).body.data.items).toEqual([]);
    expectErrorEnvelope((await asB().get("/courier-finance/steadfast/payouts/SFC-88213")).body, 404);
    await make("delivered", { invoice: "A-ONLY" });
    expect((await asB().get("/courier-finance/cod-report")).body.data.summary.booked).toBe(0);

    // Flag off
    await settings.updateSection(A._id, "steadfast", { courierV2: false });
    settings.clearSettingsCache();
    for (const p of paths) expect((await asA().get(p)).status).toBe(404);
  });
  it("final I1: a successful balance read and a payouts sync each record a provider success", async () => {
    const stateNow = () => inA(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    const old = new Date(Date.now() - 3 * 3600000);
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "ok", lastSuccessAt: old } }, { upsert: true }));
    nock(ORIGIN).get(BALANCE).once().reply(...reply("balance"));
    expect((await asA().get("/courier-finance/steadfast/balance")).status).toBe(200);
    expect((await stateNow()).lastSuccessAt.getTime()).toBeGreaterThan(old.getTime());

    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { lastSuccessAt: old } }));
    listMock();
    detailMock();
    await syncJob();
    expect((await stateNow()).lastSuccessAt.getTime()).toBeGreaterThan(old.getTime());

    // A failed read leaves it alone
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { lastSuccessAt: old } }));
    nock(ORIGIN).get(PAYMENTS).query(true).times(3).reply(503, { message: "down" });
    await expect(syncJob()).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
    expect((await stateNow()).lastSuccessAt).toEqual(old);
  });

  // Round 2 N1: only a parcel that predates payout sync (finished before the 30-day unpaid window
  // syncPayouts re-reads) is left out of outstanding
  const DAYS = 24 * 3600000;
  const imported = (codAmount, daysAgo, over = {}) =>
    make("delivered", { codAmount, source: "legacy", importedFinal: true, sync: { finalAt: new Date(Date.now() - daysAgo * DAYS) }, ...over });

  it("final N1: an imported parcel delivered before the payout-sync window and never paid is not outstanding, and is reported as unreconciled", async () => {
    await make("delivered", { codAmount: 1000 });
    await imported(5000, 31);
    await imported(700, 40, { payout: { paymentId: "SFC-9", paidAt: new Date() } });
    // A legacy parcel still in transit at the switch is reconciled like any other
    await make("delivered", { codAmount: 300, source: "legacy", importedFinal: false });
    const res = await asA().get("/courier-finance/cod-report");
    expect(res.status).toBe(200);
    expect(res.body.data.summary).toMatchObject({
      delivered: 7000, // 1000 + 5000 + 700 + 300
      paidOut: 700,
      outstanding: 1300, // 1000 + 300: the unmatched 5000 predates payout sync
      unreconciled: 5000,
      counts: { booked: 4, delivered: 4, paidOut: 1 },
    });
  });

  it("final N1: an imported parcel delivered inside the payout-sync window with no paid payout is still outstanding", async () => {
    await imported(5000, 29);
    await imported(400, 2, { payout: { paymentId: "SFC-READY", paidAt: null } });
    const res = await asA().get("/courier-finance/cod-report");
    expect(res.body.data.summary).toMatchObject({ delivered: 5400, paidOut: 0, outstanding: 5400, unreconciled: 0 });
  });
});
