// module-alias must be registered before any @/ imports
require("module-alias/register");
require("dotenv").config();
// Bangladesh time for every date calculation; before anything else runs
require("./src/config/timezone");

const { assertStaffSecrets } = require("./src/config/staffAuth.config");
const { server, io } = require("./src/app");
const { dbConnect } = require("./src/database/db");
const { customError } = require("./src/lib/CustomError");
const { scheduleTempCleanup } = require("./src/jobs/cleanTempFiles.job");
const { scheduleAuditLogPurge } = require("./src/jobs/purgeAuditLogs.job");
const { schedulePaymentReconcile } = require("./src/jobs/reconcilePayments.job");
const { scheduleProviderProbe } = require("./src/jobs/courierProviderProbe.job");
const { scheduleReconcileSweep } = require("./src/jobs/courierReconcileSweep.job");
const { scheduleBatchSweep } = require("./src/jobs/courierBatchSweep.job");
const { schedulePollScheduler } = require("./src/jobs/courierPollScheduler.job");
const { scheduleCourierNightly } = require("./src/jobs/courierNightly.job");
const { scheduleCourierHealth } = require("./src/jobs/courierHealth.job");
const {
  startSettingsInvalidationListener,
} = require("./src/settings/settings.service");
const {
  startCourierEventsBridge,
  stopCourierEventsBridge,
} = require("./src/service/couriers/courierEvents");
const { onShutdown } = require("./src/lib/gracefulShutdown");
const { isCourierEnabled } = require("./src/config/courier.config");

// Before anything listens: a weak or missing token secret makes every tenant
// boundary forgeable, so in production this exits rather than serving traffic.
assertStaffSecrets();

dbConnect()
  .then(() => {
    scheduleTempCleanup();
    scheduleAuditLogPurge();
    schedulePaymentReconcile();
    scheduleProviderProbe();
    scheduleReconcileSweep();
    scheduleBatchSweep();
    schedulePollScheduler();
    scheduleCourierNightly();
    scheduleCourierHealth();
    startSettingsInvalidationListener().catch((err) =>
      console.error("Settings invalidation listener failed:", err.message),
    );
    // Fixed text only: a Redis error message can carry the host or credentials.
    // The courier crons above check COURIER_ENABLED themselves; the bridge is skipped here.
    if (isCourierEnabled()) {
      startCourierEventsBridge().catch(() =>
        console.error("[Courier:events] bridge failed to start"),
      );
    } else {
      console.log("[Courier] COURIER_ENABLED is not \"true\": courier management is off");
    }
    const PORT = process.env.PORT || 3000;
    server.listen(PORT, () => {
      console.log(`🚀 Server is running on http://localhost:${PORT}`);
      console.log(`🌐 Accessible externally via VPS IP at port ${PORT}`);
    });
    // io.close() disconnects every socket and then closes the HTTP server, which
    // stops new requests and waits for the ones in flight
    // The courier events subscriber stops first; onShutdown runs one handler per
    // process, so it cannot have a handler of its own.
    onShutdown("api", async () => {
      await stopCourierEventsBridge().catch(() => {});
      await new Promise((resolve) => io.close(() => resolve()));
    });
  })
  .catch((err) => {
    throw new customError("Startup error: " + err, 500);
  });
