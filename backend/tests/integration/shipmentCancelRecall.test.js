const mongoose = require("mongoose");
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api, expectErrorEnvelope } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { eventually } = require("../helpers/wait");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { auditQueue } = require("../../src/queues/audit.queue");
const { PORTAL_URL, PORTAL_PHONE } = require("../../src/service/couriers/courierReturn.service");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const RETURN = "/api/v1/create_return_request";
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};
let seq = 0;

describe("H14 cancel request and H15 recall", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let ownerA;
  let ownerB;
  const inA = (fn) => runForTenant(A._id, fn);
  const asA = (token = tokenFor(ownerA)) => api(ctx.server, { token, tenant: "couriershop" });
  const asB = () => api(ctx.server, { token: tokenFor(ownerB), tenant: "othershop" });
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const events = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, ...(type ? { type } : {}) }).sort({ _id: 1 }).lean());

  const connect = async (tenant, extra = {}) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true, ...extra,
    });
    settings.clearSettingsCache();
  };
  const make = async (status = "booked", over = {}, tenant = A) => {
    seq += 1;
    const doc = await runForTenant(tenant._id, () => Shipment.create({
      order: new mongoose.Types.ObjectId(),
      provider: "steadfast",
      invoice: `INV-${seq}`,
      status,
      active: Shipment.isActiveStatus(status),
      consignmentId: String(7000 + seq),
      trackingCode: `TRK${seq}`,
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
      codAmount: 1060,
      ...over,
    }));
    return String(doc._id);
  };
  const cancel = (id, body = { reason: "Customer called" }, as = asA()) => as.post(`/shipments/${id}/cancel-request`).send(body);
  const recall = (id, body = { reason: "Customer refused" }, as = asA()) => as.post(`/shipments/${id}/return-request`).send(body);
  const auditJobs = async (type) => (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
    .filter((j) => j.data.entity?.type === type);

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await connect(A);
    await connect(B);
    ownerA = await createUserIn(A, { owner: true, name: "Owner A" });
    ownerB = await createUserIn(B, { owner: true });
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    delete process.env.COURIER_HTTP_WRITE_TIMEOUT_MS;
  });

  it("1. H14 on a booked parcel records the request and answers the portal instructions; no HTTP", async () => {
    const id = await make("booked");
    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Cancel request recorded");
    expect(res.body.data.instructions).toEqual({ portalUrl: PORTAL_URL, phone: PORTAL_PHONE });
    expect(PORTAL_URL).toBe("https://steadfast.com.bd/login");
    expect(PORTAL_PHONE).toBe("09678045045");
    expect(res.body.data.shipment.flags.cancelRequested).toBe(true);
    expect(res.body.data.shipment.actions.canCancelRequest).toBe(false);

    const doc = await load(id);
    expect(String(doc.cancelRequest.by)).toBe(String(ownerA._id));
    expect(doc.cancelRequest).toMatchObject({ reason: "Customer called" });
    expect(doc.status).toBe("booked");
    const rows = await events(id, "cancel_requested");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "staff" });
    expect(rows[0].actor).toMatchObject({ name: "Owner A" });

    const again = await cancel(id);
    expect(again.status).toBe(422);
    expectErrorEnvelope(again.body, 422);
    expect(again.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
    expect(again.body.data.reasons[0].code).toBe("CANCEL_ALREADY_REQUESTED");
    expect(again.body.message).not.toMatch(/booked yet/);
    expect(await events(id, "cancel_requested")).toHaveLength(1);

    const moving = await make("in_transit");
    const no = await cancel(moving);
    expect(no.status).toBe(422);
    expect(no.body.data.reasons[0].code).toBe("NOT_CANCELLABLE");
    expect(nock.pendingMocks()).toEqual([]);
  });

  it("2. H15 on an in-transit parcel: Steadfast 201 stores a pending request", async () => {
    const id = await make("in_transit", { consignmentId: "1424107" });
    nock(ORIGIN).post(RETURN, (b) => b.consignment_id === 1424107 && b.reason === "Customer refused").once().reply(...reply("return.created"));
    const res = await recall(id);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Recall requested");
    expect(res.body.data.outcome).toBe("requested");
    expect(res.body.data.shipment.actions.canRecall).toBe(false);
    expect(res.body.data.shipment.flags.returnStatus).toBe("pending");

    const doc = await load(id);
    expect(doc.returnRequest).toMatchObject({ externalId: "1", status: "pending", reason: "Customer refused" });
    expect(String(doc.returnRequest.by)).toBe(String(ownerA._id));
    const rows = await events(id, "return_requested");
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe("Recall requested");
  });

  it("3. a Steadfast 422 is RECALL_NOT_ALLOWED with Steadfast's sentence, and nothing stays stored", async () => {
    const id = await make("in_transit");
    const [status, body] = reply("return.422");
    nock(ORIGIN).post(RETURN).once().reply(status, body);
    const res = await recall(id);
    expect(res.status).toBe(422);
    expectErrorEnvelope(res.body, 422);
    expect(res.body.code).toBe("RECALL_NOT_ALLOWED");
    expect(res.body.data.reason).toBe(body.message);
    const doc = await load(id);
    expect(doc.returnRequest ?? null).toBeNull();
    expect(await events(id, "return_requested")).toHaveLength(0);
  });

  it("4. a timeout answers 200 unconfirmed and keeps a pending request without an external id", async () => {
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100";
    const id = await make("on_hold");
    nock(ORIGIN).post(RETURN).delay(600).reply(...reply("return.created"));
    const res = await recall(id);
    expect(res.status).toBe(200);
    expect(res.body.data.outcome).toBe("unconfirmed");
    expect(res.body.data.shipment.flags.returnStatus).toBe("pending");
    const doc = await load(id);
    expect(doc.returnRequest).toMatchObject({ externalId: null, status: "pending" });
    const rows = await events(id, "return_requested");
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe("Recall sent; Steadfast did not confirm");
  });

  it("5. delivered, returning, already requested and paused-store cases: no recall, no HTTP", async () => {
    const sent = nock(ORIGIN).post(RETURN).times(5).reply(...reply("return.created"));
    const delivered = await make("delivered");
    const returning = await make("in_transit", { returnProgress: { providerStatus: "cancelled_return_proccessing", at: new Date() } });
    const open = await make("in_transit", { returnRequest: { externalId: "9", status: "pending", at: new Date() } });
    for (const id of [delivered, returning, open]) {
      const res = await recall(id);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("SHIPMENT_NOT_ELIGIBLE");
      expect(res.body.data.reasons[0].code).toBe("NOT_RECALLABLE");
      expect(res.body.message).not.toMatch(/booked yet/);
    }

    const fresh = await make("in_transit");
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    const paused = await recall(fresh);
    expect(paused.status).toBe(502);
    expect(paused.body.code).toBe("COURIER_AUTH_FAILED");
    expect((await load(fresh)).returnRequest ?? null).toBeNull();
    expect(sent.isDone()).toBe(false);
  });

  it("6. two parallel recalls make one Steadfast call: one 200 and one 422", async () => {
    const id = await make("in_transit");
    let calls = 0;
    nock(ORIGIN).post(RETURN).times(2).delay(250).reply(() => {
      calls += 1;
      return reply("return.created");
    });
    const [x, y] = await Promise.all([recall(id), recall(id)]);
    expect([x.status, y.status].sort()).toEqual([200, 422]);
    const loser = x.status === 422 ? x : y;
    expect(loser.body.data.reasons[0].code).toBe("NOT_RECALLABLE");
    expect(calls).toBe(1);
    expect((await load(id)).returnRequest).toMatchObject({ externalId: "1", status: "pending" });
  });

  it("6b. an account error after the claim gives the claim back", async () => {
    const id = await make("in_transit");
    nock(ORIGIN).post(RETURN).once().reply(401, { status: 401, message: "Unauthorized" });
    const res = await recall(id);
    expect(res.status).toBe(502);
    expect((await load(id)).returnRequest ?? null).toBeNull();
    nock.cleanAll();
    await inA(() => CourierIntegrationState.deleteMany({}));
    nock(ORIGIN).post(RETURN).once().reply(...reply("return.created"));
    expect((await recall(id)).status).toBe(200);
  });

  describe("Sprint 6 T2: an uncertain recall failure keeps the claim (F6)", () => {
    const { steadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");
    const shipmentService = require("../../src/service/couriers/shipment.service");
    const { customError } = require("../../src/lib/CustomError");
    afterEach(() => jest.restoreAllMocks());

    it("S6-6. a plain Error from the provider call answers 200 unconfirmed, keeps the claim, and a second H15 is 422", async () => {
      const id = await make("in_transit");
      const spy = jest.spyOn(steadfastProvider, "requestReturn").mockRejectedValue(new Error("socket hang up"));
      const res = await recall(id);
      expect(res.status).toBe(200);
      expect(res.body.data.outcome).toBe("unconfirmed");
      expect(res.body.data.shipment.flags.returnStatus).toBe("pending");
      expect(spy).toHaveBeenCalledTimes(1);
      expect((await load(id)).returnRequest).toMatchObject({ externalId: null, status: "pending" });
      const rows = await events(id, "return_requested");
      expect(rows).toHaveLength(1);
      expect(rows[0].text).toBe("Recall sent; Steadfast did not confirm");

      const again = await recall(id);
      expect(again.status).toBe(422);
      expect(again.body.data.reasons[0].code).toBe("NOT_RECALLABLE");
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it("S6-6b. a coded account error from the provider call gives the claim back", async () => {
      const id = await make("in_transit");
      jest.spyOn(steadfastProvider, "requestReturn")
        .mockRejectedValue(new customError("Steadfast says this account is inactive", 502, "COURIER_ACCOUNT_RESTRICTED"));
      const res = await recall(id);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe("COURIER_ACCOUNT_RESTRICTED");
      expect((await load(id)).returnRequest ?? null).toBeNull();
      expect(await events(id, "return_requested")).toHaveLength(0);
    });

    it("S6-6d. a plain throw after the claim but before the provider call (providerCtx) gives the claim back", async () => {
      const id = await make("in_transit");
      const call = jest.spyOn(steadfastProvider, "requestReturn");
      jest.spyOn(shipmentService, "providerCtx").mockImplementationOnce(() => { throw new Error("ctx broken"); });
      const res = await recall(id);
      expect(res.status).toBe(500);
      expect(call).not.toHaveBeenCalled();
      expect((await load(id)).returnRequest ?? null).toBeNull();
      expect(await events(id, "return_requested")).toHaveLength(0);
      nock(ORIGIN).post(RETURN).once().reply(...reply("return.created"));
      expect((await recall(id)).status).toBe(200);
    });

    it("S6-6c. a throw from loadContext (before any call) claims nothing; a later H15 goes through", async () => {
      const id = await make("in_transit");
      jest.spyOn(shipmentService, "loadContext").mockRejectedValueOnce(new Error("settings unreadable"));
      expect((await recall(id)).status).toBe(500);
      expect((await load(id)).returnRequest ?? null).toBeNull();
      nock(ORIGIN).post(RETURN).once().reply(...reply("return.created"));
      expect((await recall(id)).status).toBe(200);
    });
  });

  it("7. permissions, flag and tenancy", async () => {
    const id = await make("booked");
    const viewer = tokenFor(await createUserIn(A, { grants: { "courier-return": ["view"], "courier-delivery": ["view", "add"] } }));
    expect((await recall(id, {}, asA(viewer))).status).toBe(403);
    expect((await cancel(id, {}, asA(viewer))).status).toBe(403);
    expect((await load(id)).cancelRequest ?? null).toBeNull();

    expect((await cancel(String(new mongoose.Types.ObjectId()))).status).toBe(404);
    expect((await cancel(id, {}, asB())).status).toBe(404);
    expect((await recall(id, {}, asB())).status).toBe(404);
    expect((await cancel(id, { reason: "x".repeat(251) })).status).toBe(400);
    expect((await recall(id, { reason: "x".repeat(501) })).status).toBe(400);

    await connect(A, { courierV2: false });
    expect((await cancel(id)).status).toBe(404);
    expect((await recall(id)).status).toBe(404);
    expect((await load(id)).cancelRequest ?? null).toBeNull();
  });

  it("8. one audit entry per action, with the reason length and never its text", async () => {
    const a = await make("booked");
    const b = await make("in_transit");
    nock(ORIGIN).post(RETURN).once().reply(...reply("return.created"));
    expect((await cancel(a, { reason: "secret cancel words" })).status).toBe(200);
    expect((await recall(b, { reason: "secret recall words" })).status).toBe(200);
    await eventually(async () => {
      const cancels = await auditJobs("courier-cancel-request");
      const recalls = await auditJobs("courier-recall");
      expect(cancels).toHaveLength(1);
      expect(recalls).toHaveLength(1);
      expect(cancels[0].data.action).toBe("CREATE");
      expect(cancels[0].data.entity.id).toBe(a);
      expect(cancels[0].data.after).toMatchObject({ shipmentId: a, reasonLength: 19 });
      expect(recalls[0].data.entity.id).toBe(b);
      expect(recalls[0].data.after).toMatchObject({ shipmentId: b, reasonLength: 19 });
      expect(JSON.stringify([cancels[0].data, recalls[0].data])).not.toMatch(/secret (cancel|recall) words/);
    });
  });
});
