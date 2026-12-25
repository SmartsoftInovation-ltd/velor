const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { createUserIn } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { dhakaDay } = require("../helpers/day");
const { runForTenant, runAsPlatform } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Tenant = require("../../src/models/platform/tenant.model");
const Shipment = require("../../src/models/shipment.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const bulk = require("../../src/service/couriers/bulkBooking.service");
const mailer = require("../../src/service/couriers/courierAlertMail");
const { emailQueue } = require("../../src/queues/email.queue");
const { courierQueue } = require("../../src/queues/courier.queue");
const health = require("../../src/jobs/courierHealth.job");

const H = 3600000;
const NOW = new Date("2026-06-01T12:00:00.000Z");
const SLOT = dhakaDay(NOW).replace(/-/g, "");
const STORE = "Rose & <Co>";
const SENTENCE = "No answer from Steadfast for 2 hours. Tracking may be out of date.";
const CANARIES = {
  apiKey: "canary-api-key-aaaa",
  secretKey: "canary-secret-key-bbbb",
  webhookToken: "canary-webhook-token-cccc",
  phone: "01799887766",
  address: "canary-address-12-road",
};

describe("courier alert mail (FR-OP-5)", () => {
  useIntegrationApp();
  let A;
  let owner;
  let add;

  afterAll(async () => {
    await courierQueue.close();
    await emailQueue.close();
  });

  const inT = (fn) => runForTenant(A._id, fn);
  const alertsOf = async () =>
    (await inT(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean()))?.alerts?.map((a) => a.code) ?? [];
  const run = () => health.runCourierHealth({ now: NOW, redis: testRedis() });
  const unlock = () => testRedis().del(health.LOCK_KEY);

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a", name: STORE });
    owner = await createUserIn(A, { owner: true });
    await runAsPlatform(() => Tenant.updateOne({ _id: A._id }, { $set: { ownerUserId: owner._id } }));
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: CANARIES.apiKey, secretKey: CANARIES.secretKey,
      webhookToken: CANARIES.webhookToken, courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Shipment.init();
    await Shipment.collection.insertOne({
      tenantId: A._id, order: new mongoose.Types.ObjectId(), provider: "steadfast", invoice: "SL-AM1", attempt: 1,
      status: "in_transit", active: true, consignmentId: "C1",
      recipient: { name: "R", phone: CANARIES.phone, address: CANARIES.address },
      codAmount: 100, deliveryType: "home", sync: { nextPollAt: NOW }, createdAt: NOW, updatedAt: NOW,
    });
    await inT(() => CourierIntegrationState.updateOne(
      { provider: "steadfast" },
      { $set: { authStatus: "ok", lastSuccessAt: new Date(NOW.getTime() - 3 * H) } },
      { upsert: true },
    ));
    jest.spyOn(courierEvents, "publish").mockResolvedValue(true);
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    add = jest.spyOn(emailQueue, "add").mockResolvedValue({ id: "job" });
    delete process.env.COURIER_ALERT_EMAIL;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.COURIER_ALERT_EMAIL;
  });

  it("1. a newly raised NO_SUCCESS_2H mails the owner once, with the fixed sentence and a day-slot job id", async () => {
    await run();
    expect(await alertsOf()).toEqual(["NO_SUCCESS_2H"]);
    expect(add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = add.mock.calls[0];
    expect(name).toBe("send-courier-alert");
    expect(data.to).toBe(owner.email);
    expect(data.subject).toBe(`Steadfast alert: ${STORE}`);
    expect(data.html).toContain(SENTENCE);
    expect(data.html).toContain("Open Courier Settings: /courier/settings");
    expect(data.html).toContain("Rose &amp; &lt;Co&gt;");
    expect(data.html).not.toContain("<Co>");
    expect(opts).toEqual({ jobId: `courier-alert-${A._id}-NO_SUCCESS_2H-${SLOT}` });
    expect(mailer.alertJobId(A._id, "NO_SUCCESS_2H", NOW)).toBe(opts.jobId);
  });

  it("2. an alert already raised sends nothing; a clear and re-raise the same day sends nothing either", async () => {
    await run();
    await unlock();
    await run();
    expect(add).toHaveBeenCalledTimes(1);

    await inT(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { alerts: [] } }));
    await unlock();
    await run();
    expect(await alertsOf()).toEqual(["NO_SUCCESS_2H"]);
    // The day marker in Redis stops the second add before it reaches the queue
    expect(add).toHaveBeenCalledTimes(1);

    // The jobId stays as a second guard: the real queue keeps one job for two adds
    add.mockRestore();
    const jobId = mailer.alertJobId(A._id, "NO_SUCCESS_2H", NOW);
    try {
      await emailQueue.add("send-courier-alert", { to: "x@example.com", subject: "s", html: "h" }, { jobId });
      await emailQueue.add("send-courier-alert", { to: "x@example.com", subject: "s", html: "h" }, { jobId });
      const jobs = (await emailQueue.getJobs(["waiting", "delayed", "active", "completed"])).filter((j) => j.id === jobId);
      expect(jobs).toHaveLength(1);
    } finally {
      await emailQueue.remove(jobId);
    }
  });

  it("2b. a clear and re-raise after the mail job left the queue (removeOnComplete) still mails once that Dhaka day", async () => {
    add.mockRestore();
    add = jest.spyOn(emailQueue, "add"); // calls through to the real queue
    const jobId = mailer.alertJobId(A._id, "NO_SUCCESS_2H", NOW);
    try {
      await run();
      expect(add).toHaveBeenCalledTimes(1);
      expect(add.mock.calls[0][2]).toEqual({ jobId });
      expect(await emailQueue.getJob(jobId)).toBeTruthy();

      // The completed job is evicted, as the email queue does after 500 newer jobs
      await emailQueue.remove(jobId);
      expect(await emailQueue.getJob(jobId)).toBeFalsy();

      await inT(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { alerts: [] } }));
      await unlock();
      await run();
      expect(await alertsOf()).toEqual(["NO_SUCCESS_2H"]);
      expect(add).toHaveBeenCalledTimes(1);
      expect(await emailQueue.getJob(jobId)).toBeFalsy();
      expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW })).toBe("already-sent");

      // The next Dhaka day mails again
      const tomorrow = new Date(NOW.getTime() + 24 * H);
      add.mockResolvedValue({ id: "job" });
      expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: tomorrow })).toBe("queued");
      expect(add).toHaveBeenCalledTimes(2);
    } finally {
      await emailQueue.remove(jobId);
    }
  });

  it("2c. the day marker expires after the Dhaka day ends, with a margin, and never outlives two days", async () => {
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW })).toBe("queued");
    const key = mailer.alertMarkerKey(A._id, "NO_SUCCESS_2H", NOW);
    expect(key).toBe(`p:courier:alert-mail:${A._id}:NO_SUCCESS_2H:${SLOT}`);
    const ttl = await testRedis().ttl(key);
    // NOW is 18:00 in Dhaka: 6 hours left in the day
    expect(ttl).toBeGreaterThan(6 * 3600);
    expect(ttl).toBeLessThanOrEqual(mailer.alertMarkerTtlSec(NOW));
    expect(mailer.alertMarkerTtlSec(NOW)).toBeLessThanOrEqual(2 * 86400);
    // Just after Dhaka midnight a whole day is left
    expect(mailer.alertMarkerTtlSec(new Date("2026-06-01T18:00:01.000Z"))).toBeGreaterThan(24 * 3600 - 2);
  });

  it("2d. a Redis error fails open (the jobId still guards); a failed add releases the marker so a retry can mail", async () => {
    const broken = { set: jest.fn().mockRejectedValue(new Error("redis://secret@host")), del: jest.fn() };
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW, redis: broken })).toBe("queued");
    expect(add).toHaveBeenCalledTimes(1);

    add.mockRejectedValueOnce(new Error("down"));
    expect(await mailer.mailAlert("WEBHOOK_SILENT", { tenantId: A._id, now: NOW })).toBe("failed");
    expect(await testRedis().exists(mailer.alertMarkerKey(A._id, "WEBHOOK_SILENT", NOW))).toBe(0);
    expect(await mailer.mailAlert("WEBHOOK_SILENT", { tenantId: A._id, now: NOW })).toBe("queued");
    expect(add).toHaveBeenCalledTimes(3);
    const text = console.warn.mock.calls.flat().join(" ");
    expect(text).not.toContain("secret");
  });

  it("3. an owner without an email gives no-owner-email and the alert is still set; COURIER_ALERT_EMAIL=off gives off", async () => {
    await runAsPlatform(() => Tenant.updateOne({ _id: A._id }, { $set: { ownerUserId: null } }));
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW })).toBe("no-owner-email");
    await runForTenant(A._id, async () => {
      const User = require("../../src/models/user.model");
      await User.collection.updateOne({ _id: owner._id }, { $unset: { email: "" } });
    });
    await runAsPlatform(() => Tenant.updateOne({ _id: A._id }, { $set: { ownerUserId: owner._id } }));
    await run();
    expect(await alertsOf()).toEqual(["NO_SUCCESS_2H"]);
    expect(add).not.toHaveBeenCalled();
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW })).toBe("no-owner-email");

    process.env.COURIER_ALERT_EMAIL = "off";
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW })).toBe("off");
    expect(add).not.toHaveBeenCalled();
  });

  it("4. a rejecting queue gives failed, the health run continues, and the warning is fixed text", async () => {
    add.mockRejectedValue(new Error("redis://secret@host"));
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id, now: NOW })).toBe("failed");
    console.warn.mockClear();
    const out = await run();
    expect(out).toMatchObject({ result: "done", tenants: 1, raised: 1 });
    expect(await alertsOf()).toEqual(["NO_SUCCESS_2H"]);
    const text = console.warn.mock.calls.flat().join(" ");
    expect(text).toContain("[Courier:alertMail] failed");
    expect(text).not.toContain("secret");
    expect(console.warn.mock.calls.every((c) => c.length === 1 && typeof c[0] === "string")).toBe(true);
  });

  it("5. neither the html nor the job data holds a key, secret, token, phone or address", async () => {
    await run();
    const [, data, opts] = add.mock.calls[0];
    const text = JSON.stringify({ data, opts });
    for (const value of Object.values(CANARIES)) expect(text).not.toContain(value);
    expect(Object.keys(data).sort()).toEqual(["html", "subject", "to"]);
  });

  it("6. a batch finishing with more than a fifth failed raises BULK_FAILURE_RATE and mails once", async () => {
    const finish = (failed) => inT(async () => {
      const batch = await CourierBatch.create({
        provider: "steadfast", status: "running", total: 10,
        counts: { booked: 10 - failed, failed, skipped: 0, pending: 0, checking: 0 },
      });
      return bulk.finishIfDone(batch._id, { now: () => NOW });
    });
    await finish(3);
    expect(await alertsOf()).toEqual(["BULK_FAILURE_RATE"]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][1].html).toContain(mailer.ALERT_TEXT.BULK_FAILURE_RATE);
    expect(add.mock.calls[0][2].jobId).toBe(`courier-alert-${A._id}-BULK_FAILURE_RATE-${SLOT}`);
    await finish(4); // already raised: no second mail
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("9. every alert code has a fixed sentence", () => {
    expect(Object.keys(mailer.ALERT_TEXT).sort()).toEqual(["BULK_FAILURE_RATE", "NO_SUCCESS_2H", "WEBHOOK_SILENT", "WEBHOOK_UNSIGNED"]);
    expect(mailer.ALERT_TEXT.WEBHOOK_UNSIGNED).toBe("Steadfast's last webhooks failed the signature check. Generate a new token and paste it into Steadfast.");
    expect(mailer.ALERT_TEXT.WEBHOOK_SILENT).toBe("No signed webhooks for 24 hours. Polling keeps statuses current.");
  });

  it("10. an unknown code is not mailed", async () => {
    expect(await mailer.mailAlert("SOMETHING_ELSE", { tenantId: A._id, now: NOW })).toBe("failed");
    expect(add).not.toHaveBeenCalled();
  });

  it("11. no tenant in scope, an unknown tenant, or an owner user that is gone mail nothing", async () => {
    expect(await mailer.mailAlert("NO_SUCCESS_2H")).toBe("failed");
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: new mongoose.Types.ObjectId() })).toBe("no-owner-email");
    await runAsPlatform(() => Tenant.updateOne({ _id: A._id }, { $set: { ownerUserId: new mongoose.Types.ObjectId() } }));
    expect(await mailer.mailAlert("NO_SUCCESS_2H", { tenantId: A._id })).toBe("no-owner-email");
    expect(await runForTenant(A._id, () => mailer.mailAlert("NO_SUCCESS_2H"))).toBe("no-owner-email");
    expect(add).not.toHaveBeenCalled();
  });

  it("12. the injected queue is used when given", async () => {
    const queue = { add: jest.fn().mockResolvedValue({}) };
    expect(await mailer.mailAlert("WEBHOOK_SILENT", { tenantId: A._id, now: NOW, queue })).toBe("queued");
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(add).not.toHaveBeenCalled();
  });
});
