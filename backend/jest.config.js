module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  globalSetup: "<rootDir>/tests/globalSetup.js",
  globalTeardown: "<rootDir>/tests/globalTeardown.js",
  setupFiles: ["<rootDir>/tests/setupEnv.js"],
  setupFilesAfterEnv: ["<rootDir>/tests/setup/bugAudit.js", "<rootDir>/tests/setup/netGuard.js"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    // Tests must never read the real backend/.env (production credentials)
    "^dotenv$": "<rootDir>/tests/mocks/dotenv.js",
    // Each test file takes its nock interceptor down when it ends (see tests/mocks/nock.js)
    "^nock$": "<rootDir>/tests/mocks/nock.js",
  },
  testTimeout: 30000,
  // All files share one in-memory replica set; unbounded parallelism starves it
  maxWorkers: 4,

  // `npm run test:coverage` — see TESTING.md for the per-module figures
  collectCoverageFrom: ["src/**/*.js", "!src/seeder/**", "!src/scripts/**", "!src/migrations/cli.js", "!src/socket/client.js"],
  coverageReporters: ["text-summary", "json-summary", "lcov", "html"],
  coverageThreshold: {
    // Measured at the end of Phase 1: lines 83 %, statements 82 %,
    // functions 83 %, branches 65 %. The 75 % branch target of the brief is
    // not reached (see TESTING.md "Coverage"); the gate stops regressions.
    global: { lines: 80, statements: 80, functions: 80, branches: 62 },
    // High-risk shared code: 90 %+ lines
    "./src/utils/saleProfit.util.js": { lines: 100, branches: 100 },
    "./src/utils/saleCost.util.js": { lines: 100, branches: 90 },
    "./src/utils/cache.util.js": { lines: 100, branches: 100 },
    "./src/middleware/checkPermission.middleware.js": { lines: 100, branches: 80 },
    "./src/middleware/authMiddleware.js": { lines: 95, branches: 80 },
    "./src/tenancy/tenantPlugin.js": { lines: 95, branches: 85 },
    "./src/tenancy/context.js": { lines: 100, branches: 100 },
    "./src/lib/GlobalErrorHandeler.js": { lines: 100, branches: 80 },
    "./src/controller/sales.controller.js": { lines: 90 },
    "./src/controller/user.controller.js": { lines: 90 },
    "./src/controller/purchase.controller.js": { lines: 90 },
    // Courier (Sprint 1): money, idempotency and secret-handling code
    "./src/service/couriers/providers/steadfast/steadfastMapper.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/steadfast/steadfastStatus.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/steadfast/steadfastResponse.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/steadfast/steadfastClient.js": { lines: 95, branches: 85 },
    "./src/service/couriers/providers/steadfast/steadfastProvider.js": { lines: 95, branches: 85 },
    "./src/service/couriers/providers/pathao/pathaoResponse.js": { lines: 95, branches: 95 },
    "./src/service/couriers/providers/pathao/pathaoMapper.js": { lines: 95, branches: 95 },
    "./src/service/couriers/providers/pathao/pathaoStatus.js": { lines: 95, branches: 95 },
    "./src/service/couriers/providers/pathao/pathaoWebhook.js": { lines: 95, branches: 95 },
    "./src/service/couriers/providers/pathao/pathaoTokenManager.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/pathao/pathaoClient.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/pathao/pathaoLocations.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/pathao/pathaoProvider.js": { lines: 95, branches: 90 },
    "./src/service/couriers/providers/CourierProvider.js": { lines: 95 },
    "./src/service/couriers/providers/index.js": { lines: 95 },
    "./src/service/couriers/courierLog.js": { lines: 95, branches: 90 },
    "./src/service/couriers/courierAlertMail.js": { lines: 95, branches: 85 },
    "./src/service/couriers/courierPauseStore.js": { lines: 95, branches: 85 },
    // Courier (Sprint 2): booking, idempotency and health
    "./src/service/couriers/shipment.service.js": { lines: 95, branches: 85 },
    "./src/service/couriers/bookingInput.js": { lines: 95, branches: 90 },
    "./src/service/couriers/shipmentDto.js": { lines: 95, branches: 90 },
    "./src/service/couriers/courierErrors.js": { lines: 95 },
    "./src/service/couriers/courierIntegrationState.service.js": { lines: 95, branches: 85 },
    "./src/service/couriers/courierApiLog.service.js": { lines: 95, branches: 85 },
    // Courier (Sprint 3): queue, worker, events, rate limit, cron
    "./src/service/couriers/courierRateLimiter.js": { lines: 95, branches: 90 },
    "./src/service/couriers/courierEvents.js": { lines: 95, branches: 85 },
    "./src/queues/courier.queue.js": { lines: 95, branches: 85 },
    "./src/workers/courier.worker.js": { lines: 90, branches: 85 }, // the require.main boot block is not run by tests
    "./src/jobs/cronLock.js": { lines: 100, branches: 100 },
    "./src/jobs/courierReconcileSweep.job.js": { lines: 95, branches: 85 },
    "./src/middleware/courierLegacyProxy.middleware.js": { lines: 95, branches: 90 },
    // Courier (Sprint 4): bulk, refresh, list
    "./src/service/couriers/bulkBooking.service.js": { lines: 99, branches: 86 },
    "./src/service/couriers/shipmentSync.service.js": { lines: 100, branches: 98 },
    "./src/service/couriers/shipmentQuery.service.js": { lines: 100, branches: 98 },
    // Courier (Sprint 5): sync, webhooks, returns, finance. shipmentSync.service.js keeps its Sprint 4 entry above.
    "./src/service/couriers/providers/steadfast/steadfastWebhook.js": { lines: 100, branches: 95 },
    "./src/service/couriers/courierWebhook.service.js": { lines: 95, branches: 85 },
    "./src/controller/courierHook.controller.js": { lines: 95, branches: 90 },
    "./src/service/couriers/courierOrderStatus.js": { lines: 100, branches: 95 },
    "./src/service/couriers/courierReturn.service.js": { lines: 95, branches: 85 },
    "./src/service/couriers/courierPayout.service.js": { lines: 95, branches: 85 },
    "./src/service/couriers/courierLogs.service.js": { lines: 95, branches: 85 },
    "./src/jobs/courierPollScheduler.job.js": { lines: 95, branches: 85 },
    "./src/jobs/courierNightly.job.js": { lines: 90, branches: 80 },
    "./src/jobs/courierHealth.job.js": { lines: 90, branches: 80 },
    "./src/migrations/022-backfill-steadfast-shipments.js": { lines: 95, branches: 85 },
    // Courier (Sprint 6): hardening, alerts, legacy gate, rollout
    "./src/middleware/redisRateStore.js": { lines: 100, branches: 95 },
    "./src/middleware/legacyCourier.middleware.js": { lines: 100, branches: 100 },
    "./src/jobs/courierBatchSweep.job.js": { lines: 95, branches: 85 },
    "./src/service/couriers/courierAlertMail.js": { lines: 100, branches: 90 },
    "./src/service/couriers/courierRollout.service.js": { lines: 90, branches: 80 },
    "./src/migrations/024-purge-merchant-secrets.js": { lines: 100, branches: 100 },
    "./src/migrations/025-repair-legacy-shipments.js": { lines: 95, branches: 85 },
    // Sprint 6 final fixes
    "./src/migrations/cliArgs.js": { lines: 100, branches: 100 },
    "./src/service/couriers/liveShipment.js": { lines: 100, branches: 100 },
  },
};
