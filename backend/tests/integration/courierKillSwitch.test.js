// COURIER_ENABLED: the global courier kill switch. Off (unset or anything but "true") hides
// every courier surface: routes and webhooks answer 404, the features report courier off and
// no courier cron or worker starts. On, everything behaves as before.
const cron = require("node-cron");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { resetRateLimitCounters } = require("../../src/middleware/rateLimit.middleware");
const { isCourierEnabled } = require("../../src/config/courier.config");
const settings = require("../../src/settings/settings.service");
const { bootCourierWorker } = require("../../src/workers/courier.worker");

const JOBS = [
  ["courierPollScheduler", "schedulePollScheduler"],
  ["courierBatchSweep", "scheduleBatchSweep"],
  ["courierHealth", "scheduleCourierHealth"],
  ["courierNightly", "scheduleCourierNightly"],
  ["courierProviderProbe", "scheduleProviderProbe"],
  ["courierReconcileSweep", "scheduleReconcileSweep"],
].map(([file, fn]) => [fn, require(`../../src/jobs/${file}.job`)[fn]]);

const ORIGINAL = process.env.COURIER_ENABLED;
const setSwitch = (value) => {
  if (value === undefined) delete process.env.COURIER_ENABLED;
  else process.env.COURIER_ENABLED = value;
};

describe("isCourierEnabled", () => {
  afterEach(() => setSwitch(ORIGINAL));

  it.each([
    ["true", true],
    ["TRUE", true],
    ["True", true],
    [undefined, false],
    ["", false],
    ["false", false],
    ["1", false],
    ["yes", false],
    [" true", false],
  ])("COURIER_ENABLED=%p -> %p", (value, expected) => {
    setSwitch(value);
    expect(isCourierEnabled()).toBe(expected);
  });
});

describe("courier kill switch (COURIER_ENABLED)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let owner;

  beforeEach(async () => {
    resetRateLimitCounters();
    tenant = await tenantFactory.create({ slug: "killswitch" });
    owner = await createUserIn(tenant, { owner: true });
  });
  afterEach(() => {
    setSwitch(ORIGINAL);
    jest.restoreAllMocks();
  });

  const as = () => api(ctx.server, { token: tokenFor(owner), tenant: "killswitch" });

  describe("off", () => {
    beforeEach(() => setSwitch(undefined));

    it.each([
      ["get", "/courier/settings/steadfast"],
      ["patch", "/courier/settings/pathao"],
      ["get", "/courier/cities"],
      ["get", "/shipments"],
      ["get", "/courier-locations/pathao/cities"],
      ["get", "/courier-finance/steadfast/payouts"],
      ["post", "/courier-return/create-courier-return"],
      ["get", "/merchant/get-all-merchants"],
      ["get", "/order/getcourierinfo"],
      ["get", "/order/getallcourierpendingorder"],
      ["get", "/order/couriersendedorders"],
      ["post", "/invoice/courier-sendinfo"],
    ])("%s %s answers 404", async (method, path) => {
      const res = await as()[method](path).send({});
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Not found");
    });

    it("answers 404 before auth (the feature does not exist)", async () => {
      await api(ctx.server, { tenant: "killswitch" }).get("/shipments").expect(404);
    });

    it("courier webhooks answer 404", async () => {
      await api(ctx.server).post(`/hooks/steadfast/${tenant.webhookKey}`).send({}).expect(404);
      await api(ctx.server).post(`/hooks/pathao/${tenant.webhookKey}`).send({}).expect(404);
    });

    it("the rest of the app still works (order list)", async () => {
      await as().get("/order/allorders").expect((res) => expect(res.status).not.toBe(404));
    });

    it("features report courier off, whatever the store saved", async () => {
      setSwitch("true");
      await as()
        .patch("/courier/settings/steadfast")
        .send({ enabled: true, apiKey: "killswitch-api-key-01", secretKey: "killswitch-secret-02" })
        .expect(200);
      expect((await settings.getFeatures(tenant._id)).couriers.steadfast).toBe(true);

      setSwitch("false");
      const features = await settings.getFeatures(tenant._id);
      expect(features.courierEnabled).toBe(false);
      expect(features.couriers).toEqual({ pathao: false, steadfast: false });
      expect(features.courierV2).toBe(false);

      const me = await as().get("/auth/getme").expect(200);
      expect(me.body.data.features.courierEnabled).toBe(false);
    });

    it.each(JOBS)("%s registers no cron", (name, schedule) => {
      const spy = jest.spyOn(cron, "schedule").mockImplementation(() => ({}));
      schedule();
      expect(spy).not.toHaveBeenCalled();
    });

    it("the courier worker does not start", async () => {
      const deps = { connectDb: jest.fn(), startWorker: jest.fn() };
      await bootCourierWorker(deps);
      expect(deps.connectDb).not.toHaveBeenCalled();
      expect(deps.startWorker).not.toHaveBeenCalled();
    });
  });

  describe("on", () => {
    beforeEach(() => setSwitch("true"));

    it("courier routes are reachable", async () => {
      const res = await as().get("/courier/settings/steadfast").expect(200);
      expect(res.body.data).toBeTruthy();
    });

    it("features report courierEnabled: true", async () => {
      expect((await settings.getFeatures(tenant._id)).courierEnabled).toBe(true);
      const me = await as().get("/auth/getme").expect(200);
      expect(me.body.data.features.courierEnabled).toBe(true);
    });

    it("the poll scheduler registers its cron", () => {
      const spy = jest.spyOn(cron, "schedule").mockImplementation(() => ({}));
      const { schedulePollScheduler } = require("../../src/jobs/courierPollScheduler.job");
      schedulePollScheduler();
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });
});
