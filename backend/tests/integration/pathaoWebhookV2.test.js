// Pathao Sprint 4: the signed Pathao webhook receiver behind flag pathaoWebhookV2. The request only
// verifies, stores and queues; pathaoWebhookJob.test.js covers what the worker does with the event.
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { courierQueue } = require("../../src/queues/courier.queue");
const { TEST_CREDS, TEST_WEBHOOK, webhookFixture, webhookNames } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const INTEGRATION_HEADER = "x-pathao-merchant-webhook-integration-secret";
const body = (event, over = {}) => ({ ...webhookFixture(event).body, ...over });

describe("Pathao webhook receiver V2", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  let add;

  const configure = (tenant, extra = {}) =>
    settings.updateSection(tenant._id, "pathao", {
      enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS,
      webhookSecret: TEST_WEBHOOK.secret, webhookIntegrationSecret: TEST_WEBHOOK.integration, webhookV2: true, ...extra,
    }, { allowReadOnly: true });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "pathaohooka" });
    B = await tenantFactory.create({ slug: "pathaohookb" });
    await configure(A);
    await configure(B, { webhookSecret: "whsec-of-store-b" });
    settings.clearSettingsCache();
    await Promise.all([CourierWebhookEvent.init(), CourierIntegrationState.init()]);
    add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.PATHAO_WEBHOOK_V2;
    delete process.env.COURIER_WEBHOOK_RATE_PER_MIN;
  });
  afterAll(async () => {
    await courierQueue.close();
  });

  const post = (payload, { tenant = A, secret = TEST_WEBHOOK.secret } = {}) => {
    const req = request(ctx.server).post(`/api/v1/hooks/pathao/${tenant.webhookKey}`);
    if (secret !== null) req.set("X-PATHAO-Signature", secret);
    return req.send(payload);
  };
  const events = (tenant = A) => runForTenant(tenant._id, () => CourierWebhookEvent.find().sort({ _id: 1 }).lean());
  const state = (tenant = A) => runForTenant(tenant._id, () => CourierIntegrationState.findOne({ provider: "pathao" }).lean());

  it("stores a signed event, queues one job, marks the webhook heard and answers 202 with the integration header", async () => {
    const res = await post(body("order.delivered"));
    expect(res.status).toBe(202);
    expect(res.headers[INTEGRATION_HEADER]).toBe(TEST_WEBHOOK.integration);

    const rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider: "pathao", authOk: true, signatureOk: true, result: null, processedAt: null,
      parsed: { notificationType: "order.delivered", consignmentId: "DL0000000001", invoice: "ORD-TEST-0001", codAmount: 60 },
    });
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toBe("webhook");
    expect(add.mock.calls[0][2].jobId).toBe(`webhook-${rows[0]._id}`);
    expect((await state()).lastSignedWebhookAt).toBeInstanceOf(Date);
  });

  it("never writes a shipment in the request, and never stores the secret", async () => {
    await post(body("order.created")).expect(202);
    expect(await runForTenant(A._id, () => Shipment.countDocuments({}))).toBe(0);
    const [row] = await events();
    expect(Object.keys(row.headers)).not.toContain("x-pathao-signature");
    expect(JSON.stringify(row)).not.toContain(TEST_WEBHOOK.secret);
  });

  it("accepts every documented event as recognised", async () => {
    const names = webhookNames().map((n) => n.replace("webhooks/", ""));
    expect(names).toHaveLength(24);
    for (const name of names) await post(body(name)).expect(202);
    const rows = await events();
    expect(rows.map((r) => r.parsed.notificationType).sort()).toEqual([...names].sort());
    expect(rows.every((r) => r.result === null)).toBe(true);
    expect(add).toHaveBeenCalledTimes(24);
  });

  it.each([["a wrong secret", "not-the-secret"], ["no secret", null]])(
    "refuses %s with 401, queues nothing and does not send the integration header", async (_name, secret) => {
      const res = await post(body("order.delivered"), { secret });
      expect(res.status).toBe(401);
      expect(res.headers[INTEGRATION_HEADER]).toBeUndefined();
      expect(add).not.toHaveBeenCalled();
      expect((await events()).filter((e) => e.authOk)).toHaveLength(0);
      expect((await state())?.lastSignedWebhookAt ?? null).toBeNull();
    },
  );

  it("refuses another store's secret", async () => {
    await post(body("order.delivered"), { tenant: B }).expect(401);
    expect((await events(B)).filter((e) => e.authOk)).toHaveLength(0);
    expect(await events(A)).toHaveLength(0);
  });

  it("refuses a store with Pathao switched off, even with the right secret", async () => {
    await configure(A, { enabled: false });
    settings.clearSettingsCache();
    await post(body("order.delivered")).expect(401);
    expect(add).not.toHaveBeenCalled();
  });

  it("stores a flood of bad requests once a minute and answers 429 past the failure budget", async () => {
    process.env.COURIER_WEBHOOK_RATE_PER_MIN = "2";
    const into = Date.now() % 60000;
    if (into > 50000) await new Promise((resolve) => setTimeout(resolve, 60050 - into));
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await post(body("order.delivered"), { secret: "bad" })).status);
    expect(statuses).toEqual([401, 401, 429, 429]);
    expect((await events()).filter((e) => e.result === "unauthorized")).toHaveLength(1);
  });

  it("answers a repeat 202 without a second row or job, but keeps a later event of the same kind", async () => {
    await post(body("order.on-hold")).expect(202);
    const repeat = await post(body("order.on-hold")).expect(202);
    expect(repeat.headers[INTEGRATION_HEADER]).toBe(TEST_WEBHOOK.integration);
    expect(await events()).toHaveLength(1);
    expect(add).toHaveBeenCalledTimes(1);

    await post(body("order.on-hold", { timestamp: "2026-01-02T12:00:00+00:00" })).expect(202);
    expect(await events()).toHaveLength(2);
    expect(add).toHaveBeenCalledTimes(2);
  });

  it("stores an unknown event as unrecognised and does not queue it", async () => {
    await post(body("order.created", { event: "order.teleported" })).expect(202);
    const [row] = await events();
    expect(row.result).toBe("unrecognised");
    expect(row.processedAt).toBeInstanceOf(Date);
    expect(add).not.toHaveBeenCalled();
  });

  it("answers 503 when the event cannot be stored, so Pathao sends it again", async () => {
    jest.spyOn(CourierWebhookEvent, "create").mockRejectedValueOnce(new Error("mongodb://secret@host"));
    const res = await post(body("order.delivered")).expect(503);
    expect(JSON.stringify(res.body)).not.toContain("secret@host");
    expect(add).not.toHaveBeenCalled();
  });

  it("keeps the event unprocessed for the sweeper when the queue is down", async () => {
    add.mockRejectedValueOnce(new Error("redis down"));
    await post(body("order.delivered")).expect(202);
    expect(await events()).toEqual([expect.objectContaining({ result: null, processedAt: null })]);
  });

  describe("the flag", () => {
    beforeEach(async () => {
      await configure(A, { webhookV2: false });
      settings.clearSettingsCache();
    });

    it("off: the legacy handler answers and nothing is stored", async () => {
      await post(body("order.delivered"));
      expect(await events()).toHaveLength(0);
      expect(add).not.toHaveBeenCalled();
    });

    it("PATHAO_WEBHOOK_V2=true turns it on for every store", async () => {
      process.env.PATHAO_WEBHOOK_V2 = "true";
      await post(body("order.delivered")).expect(202);
      expect(await events()).toHaveLength(1);
    });
  });
});
