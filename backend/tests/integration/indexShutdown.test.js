// index.js must close the courier events bridge AND the api server on shutdown:
// onShutdown acts on the first registered handler only.
describe("index.js shutdown wiring", () => {
  it("registers one api handler that stops the bridge and closes io", async () => {
    const order = [];
    const handlers = [];
    const io = { close: jest.fn((cb) => (order.push("io"), cb())) };
    jest.isolateModules(() => {
      jest.doMock("module-alias/register", () => ({}), { virtual: true });
      jest.doMock("dotenv", () => ({ config: () => {} }));
      jest.doMock("../../src/config/timezone", () => ({}));
      jest.doMock("../../src/config/staffAuth.config", () => ({ assertStaffSecrets: () => {} }));
      jest.doMock("../../src/app", () => ({ server: { listen: jest.fn() }, io }));
      jest.doMock("../../src/database/db", () => ({ dbConnect: () => Promise.resolve() }));
      jest.doMock("../../src/lib/CustomError", () => ({ customError: Error }));
      for (const m of ["cleanTempFiles.job:scheduleTempCleanup", "purgeAuditLogs.job:scheduleAuditLogPurge", "reconcilePayments.job:schedulePaymentReconcile", "courierProviderProbe.job:scheduleProviderProbe"]) {
        const [file, fn] = m.split(":");
        jest.doMock(`../../src/jobs/${file}`, () => ({ [fn]: jest.fn() }));
      }
      jest.doMock("../../src/settings/settings.service", () => ({ startSettingsInvalidationListener: () => Promise.resolve() }));
      jest.doMock("../../src/service/couriers/courierEvents", () => ({
        startCourierEventsBridge: () => Promise.resolve(),
        stopCourierEventsBridge: jest.fn(async () => void order.push("bridge")),
      }));
      jest.doMock("../../src/lib/gracefulShutdown", () => ({ onShutdown: (name, fn) => handlers.push({ name, fn }) }));
      require("../../index");
    });
    await new Promise((r) => setImmediate(r));
    expect(handlers.map((h) => h.name)).toEqual(["api"]);
    await handlers[0].fn();
    expect(order).toEqual(["bridge", "io"]);
  });
});
