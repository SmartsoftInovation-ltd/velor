# Sprint 03 — Steadfast integration and first UI: queue, worker, reconcile job, socket bridge, rate limiter, Settings, Ready to Ship, Book modal, OrderView panel (implementation tasks)

> Spec: [../08-sprints/sprint-03.md](../08-sprints/sprint-03.md), [../08-sprints/sprint-overview.md](../08-sprints/sprint-overview.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) (§2 rate limit, §3 courierEvents, §4 legacy proxies, §6 queue and worker, §7 cron lock), [../05-architecture/frontend-design.md](../05-architecture/frontend-design.md) (§1 placement, §3 data fetching, §4 realtime, §6 order screens), [../05-architecture/proposed-architecture.md](../05-architecture/proposed-architecture.md) (§4 state machine), [../05-architecture/data-flow.md](../05-architecture/data-flow.md) (§1 single booking, §5 retry), [../06-ui-ux/wireframes.md](../06-ui-ux/wireframes.md) (§1 Settings, §2 banners, §4 Ready to Ship, §5 Book modal), [../06-ui-ux/component-design.md](../06-ui-ux/component-design.md), [../06-ui-ux/interaction-flows.md](../06-ui-ux/interaction-flows.md) (F1, F2, F8), [../06-ui-ux/dashboard-requirements.md](../06-ui-ux/dashboard-requirements.md) (screens 1, 2, 4, 14; §3 status presentation; §4 copy), [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) (H1, H2, H3, H11, H13, S1–S3, legacy, §3 socket events), [../09-dashboard-api-integration/api-integration-workflow.md](../09-dashboard-api-integration/api-integration-workflow.md), [../09-dashboard-api-integration/configuration-ui.md](../09-dashboard-api-integration/configuration-ui.md), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (FR-CM-1, FR-CM-5, FR-CM-6, FR-CM-7, FR-SH-1, FR-SH-2, FR-SH-9, FR-TR-6, FR-MG-2), [../07-implementation-plan/migration-strategy.md](../07-implementation-plan/migration-strategy.md) (S2/S3 stages, `COURIER_LEGACY_PROXY`), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (ADR-003, 008, 009, 010, 011, 012, 013), [sprint-02-tasks.md](sprint-02-tasks.md) (the modules this sprint builds on) and the Sprint 2 ledger `.superpowers/sdd/sprint-02-tasks/progress.md` (carry-overs). Owner decisions taken on 2026-12-22 (unchanged):
> - Q2: sellers enter their own keys. This shipped in Sprint 0.
> - Q12: keys are stored as plain text.
> - Webhooks are deferred.
> - Q3: automatic order status is off.
> - Q4: stock-in needs a manual confirm.
> - Q8: COD is sent as-is with 2 decimals and shown rounded.
>
> Rulings made for this sprint (open points closed here so work is not blocked):
> - **Ruling: one BullMQ queue `courier` (`src/queues/courier.queue.js`); Sprint 3 registers only the job name `reconcile`.** Job ids use `-`, not `:` as backend-design §6 wrote: `reconcile-<shipmentId>-<dueMinute>` (`dueMinute = Math.floor(dueAt / 60000)`). Why: BullMQ 5 throws `"Custom Id cannot contain :"` (`node_modules/bullmq/dist/cjs/classes/job.js:1039`), and a due-minute suffix keeps a re-enqueue after a refunded try from colliding with a completed job of the same id (BullMQ silently ignores a duplicate id).
> - **Ruling: reconcile delays are 1, 2, 5, 10 minutes after tries 0, 1, 2, ≥3; a run that could not ask (blocked re-send, store paused, not configured) waits 10 minutes.** `bookOne` and `retry` enqueue the first job when the outcome is `unknown`. Only the worker enqueues follow-ups, never `reconcile()` itself. Why: one owner per hop, and the service stays free of queue logic apart from the single enqueue after an unknown booking.
> - **Ruling (carry-over stop rule): a shipment whose invoice Steadfast FOUND but which came back without a consignment id stops after `COURIER_RECONCILE_MAX_TRIES`.** It becomes `reconcile.lastResult: "stalled"` and gets `error: {code: "COURIER_UNAVAILABLE", message: "Steadfast has this invoice but sent no consignment id. Check the parcel in the Steadfast portal."}`, one ShipmentEvent (`type "error"`, `dedupeKey "reconcile:stalled"`) and one fixed `console.warn("[Courier:reconcile] stalled shipment=<id>")` line. It stays `unknown_booking` and `active` (the lock stays: the parcel is real). Job and sweeper stop for it; `reconcile(id, {force: true})` still checks it. Why: it no longer counts tries forever, it never invites a second parcel, and Sprint 4's Needs Attention "Check again" uses `force`.
> - **Ruling: a sweeper cron (`COURIER_RECONCILE_SWEEP_CRON`, default `*/5 * * * *`, `off` disables) re-enqueues settleable shipments whose `reconcile.nextAt` is more than 2 minutes overdue, or is `null` on shipments older than 2 minutes.** Why: a lost Redis job (flush, crash between insert and enqueue) must not strand a shipment, and the `unknown_booking` rows left by Sprint 2's direct-call reconcile need picking up. New field `Shipment.reconcile.nextAt` (Date, default null).
> - **Ruling: `courierV2` stays OFF for real stores until Tasks 3–6 are deployed together with the `worker:courier` service; then it goes on for the internal UAT tenant only.** Why: the Sprint 2 rollout rule (no tenant on v2 before the reconcile job ships) now has its code. The UI tasks never flip it.
> - **Ruling: every courier socket event goes through the Redis channel `courier-events`, even when the publisher is the API process.** Only the API subscriber calls `emitToTenant`. Events: `courier:shipment-updated` `{shipmentId, orderId, status, providerStatus, trackingCode}` and `courier:integration-status` `{provider, authStatus, pausedUntil, pauseReason, providerSuspended}` (contract §3). `courier:batch-progress` is Sprint 4. Payloads are built field by field from an allowlist. A provider-wide suspension (no tenant) is not pushed; the dashboard refetches settings. Why: ADR-008/011 (no adapter dependency), one code path, and `emitToTenant` is a no-op in a worker process.
> - **Ruling: the events go to the store's staff room `tenant:<id>` (every staff socket), not per-permission rooms.** Why: per-permission rooms do not exist, and the payload is ids, status and tracking code only (the same tier the order list shows). The REST calls the UI makes in response stay permission-checked.
> - **Ruling: the cron lock is `acquireCronLock(key, ttlSeconds)` (`SET key 1 EX ttl NX`) in `src/jobs/cronLock.js`.** It fails closed when Redis errors (the run is skipped) and is never released early. The probe keeps its key `p:courier:cron:provider-probe`; the sweeper uses `p:courier:cron:reconcile-sweep`. Only courier crons use it in Sprint 3. Why: a skipped slot repeats in 5–10 minutes, a double run can double-send. Changing the non-courier crons (`reconcilePayments`, `purgeAuditLogs`, `cleanTempFiles`) is outside this sprint (Deferred).
> - **Ruling: the rate limiter is a Redis Lua token bucket on the `cache` client, key `p:courier:steadfast:rl:<keyHash>`, capacity `ceil(rpm/60)`, refill `rpm` per minute, max wait 2 s, TTL 120 s.** It fails open on a Redis error with the fixed line `[Courier:rl] redis unavailable`. One token is taken per client call, before the read-retry loop, as the client already calls `acquire` today. Why: the per-minute cap holds even after an idle burst, and Redis trouble must never block a booking (same rule as the pause store). Read retries are rare and back off already.
> - **Ruling: the seller may now edit `defaultNote`, `defaultDeliveryType` and `bookableFrom` (`ownerEditable: true`).** `autoUpdateOrderStatus` (Q3 off, first read in Sprint 5), `courierV2`, `bookingEnabled`, `baseUrl` and `webhookToken` stay platform-only. Why: FR-CM-6 and the Sprint 2 deferral. Q3 keeps the status switch hidden.
> - **Ruling: the session `features` gain `courierV2: boolean`** (the flag alone, not whether Steadfast is configured). The dashboard gates the new sidebar group, the routes, the OrderView panel, the OrderTable action and the sticker block on it. Why: a v2 tenant must reach Settings before it is configured, and the DoD says no legacy screen changes for tenants without the flag.
> - **Ruling: the legacy `POST /courier/steadfast-create-order` and `/courier/steadfast-bulk-create-orders` proxy to ShipmentService for every tenant, whatever `courierV2` says, while `COURIER_LEGACY_PROXY !== "false"` (default on).**
>   - `merchantId` is ignored.
>   - Single: the H3 response (201/202 + Shipment DTO, or the coded error) plus a `Deprecation: true` header.
>   - Bulk: a sequential `bookOne` per order, at most 100 ids, answering the legacy array shape, until H4 replaces it in Sprint 4.
>   - Both bodies are now Joi-validated (400), in both modes.
>   - A store with only a legacy Merchant document and no Courier Settings keys gets 422 `COURIER_NOT_CONFIGURED`.
>   - `COURIER_LEGACY_PROXY=false` is the rollback switch back to `SteadFastCourier` and brings BUG-073 back; that is documented in the `.env.sample` comment.
>   - Why: FR-MG-2 and internal-api-contracts "Legacy"; the Merchant path *is* the BUG-073 path; the only dashboard caller (`CourierTable.tsx` → `/courier/steadfast-create-order`) reads only `message`.
> - **Ruling: BUG-073 is struck through in `backend/BUGS_FOUND.md` (row AND `### BUG-073` heading) in Task 8**, and the legacy `test.failing` becomes a passing test. Why: after the proxy, every dashboard booking path runs through ShipmentService.
> - **Ruling: H1 rows carry their eligibility** (`eligible`, `reasons[]`, `fields`, `retryShipmentId`). An order whose latest shipment is `failed` comes back `eligible:false` with reason `RETRY_EXISTING` and `retryShipmentId`; the UI shows **Retry**, never Book. Mapper failures add reason `INVALID_FIELDS` plus `fields`. Rows are checked with attempt 1.
>   - Filters: `q` (invoice, name, phone; ≤ 100), `from` / `to` (`dateRangeMatch`, on `createdAt`), `status` (one of the bookable statuses), `payment` (`cod` | `paid`) and `sort` (`newest` | `oldest`).
>   - The default stays `newest` (Sprint 2 contract); the dashboard sends `oldest` (dashboard-requirements screen 4).
>   - Why: FR-SH-1 ("ineligible rows show the reason"), the Sprint 2 carry-over (/ready showed Book and the click gave 409), and the attempt only changes the `-R<n>` suffix.
> - **Ruling: no webhook panel and no S4 in Sprint 3** (webhooks deferred). FR-CM-5 is met only in part, and the gap is listed in Deferred. Why: a URL whose calls nothing verifies is worse than none.
> - **Ruling: no bulk selection, `BulkBookBar` or checkboxes on Ready to Ship in Sprint 3** (H4 is Sprint 4). **No timeline in `ShipmentPanel`** (`TrackingTimeline` is Sprint 4), and "View shipment" opens the order detail. Why: these UI pieces need endpoints that do not exist yet.
> - **Ruling: the sticker shows the Steadfast tracking code, consignment id and a tracking-code barcode only for `courierV2` stores, and only when `order.courier.name === "steadfast"` and `trackingId` is set.** Why: FR-SH-9 plus the DoD (legacy screens unchanged without the flag).
> - **Ruling: the default note input is a single line with a 200-character counter**, not a textarea. Why: the settings pattern `/^[^\r\n]{0,200}$/` forbids newlines; a textarea would let users type text the server rejects.
> - **Ruling: the real `create_order` check on the test account (Q1), the duplicate-invoice capture (U7) and the live `status_by_invoice` check are non-code UAT steps.** They are blocked until KYC is approved (R18). Code is tested against nock and the fixtures only. Why: no sandbox exists (S4), and a sample call books a real parcel.
> - **Ruling: `RATE_LIMITED_LOCAL` (503) is shown in the Book modal as "Too many bookings at once. Try again in a few seconds."** (local copy in the modal). It is not added to `CourierErrorCode`. Why: it is our own limiter, not a Steadfast state, and it clears within seconds.
> - **Ruling: no new npm dependency** (ADR-008). BullMQ, ioredis, node-cron, socket.io(-client), @tanstack/react-query and jsbarcode (via `utils/barcodeRender`) are already installed.

## Global Constraints

- **Branch `developement`.** Never push, and never touch `main`. Commit only your own task's files. Never commit `plan/` or `courier-api-report.md`. **Never stage the storefront work in progress** that was already modified when the sprint started (`frontend/src/**`, `plan/steadfast/08-sprints/sprint-06.md`, `frontend/src/proxy.ts`); stage files by explicit path, never `git add -A` / `git add .`.
- **Precondition.**
  - Sprint 2 is committed: `git log --oneline` shows `ed821fc test(courier): keep the probe 401 test output quiet` or later.
  - `git status` shows nothing beyond `plan/`, `courier-api-report.md` and the storefront files above. Otherwise stop and report.
  - Before Task 9 (the first dashboard task), run `npx vitest run` and `npx tsc -b` in `dashbaord/` and save both outputs to `.superpowers/sdd/sprint-03-tasks/baseline-dashboard.txt`.
- **Nothing changes for stores without `courierV2`, except the legacy Steadfast proxy (Ruling).**
  - `/shipments` stays 404 for them.
  - The dashboard shows the old "Courier & Merchant" group, the old OrderView Delivery fields and the old sticker.
  - `SteadFastCourier.js`, `PathaoCourier.js`, `BaseCourier.js` and every Pathao route stay unchanged.
- **Multi-tenancy.**
  - Jobs carry `tenantId` (`tenantAwareQueue` stamps it), and the processor runs inside `tenantJob`.
  - Cross-tenant scans (sweeper, probe) use `runAsPlatform` with the raw collection only to find `{_id, tenantId}`. Then every action runs in `runForTenant`.
  - A socket event is emitted only to the `tenantId` it was published with. A message without a string `tenantId` is dropped.
  - `providers/**` still has no Mongo access.
- **Secrets.** All Sprint 1–2 rules stay. In addition:
  - Job data holds ids only (never a payload, phone or key).
  - Socket payloads are allowlisted field by field.
  - Every new log line is fixed text plus ids.
  - The rate-limiter key uses `keyFingerprint`, never the raw key.
  - Dashboard code never logs a request body or a key.
- **Idempotency (ADR-003).**
  - A reconcile job never re-sends without `findByInvoice` first (the service already guarantees this).
  - Two jobs for one shipment are safe: the claim is a conditional update.
  - The same invoice is used on every retry and reconcile.
  - Enqueueing and publishing are **best effort**: a throw is caught, logged with fixed text and never changes a booking result. The sweeper is the backstop.
- **Error codes.**
  - Reused: every code from Sprint 2 (`SHIPMENT_EXISTS` 409, `SHIPMENT_NOT_ELIGIBLE` 422, `COURIER_VALIDATION_FAILED` 422, `COURIER_DISABLED` 503, `COURIER_AUTH_FAILED` 502, `COURIER_ACCOUNT_RESTRICTED` 502, `COURIER_RATE_LIMITED` 503 with `data.retryAt`, `COURIER_SUSPENDED` 503 with `data.alert`, `COURIER_UNAVAILABLE` 502, `COURIER_NOT_CONFIGURED` 422, `RATE_LIMITED_LOCAL` 503).
  - No new code. New reason codes inside `data.reasons` / H1 `reasons`: `INVALID_FIELDS`.
  - Joi validation errors stay 400.
- **Permissions (ADR-012, existing slugs):**
  - `courier-delivery:view` for H1.
  - `courier-delivery:add` for booking actions (H2, H3, H13 and the legacy proxies, which keep their `authorize("courier-delivery","add")`). A COD change also needs `courier-delivery:edit`.
  - `order:view` for H11 (ShipmentPanel).
  - `courier-merchant:view` to open Courier Settings and `courier-merchant:edit` to save or test.
  - Dashboard checks use `usePermission(module, action)` and `<ProtectedRoute module action>`, as convenience only; the API enforces.
- **Env (all optional, defaults in code; added to `.env.sample` in Task 16):**
  - `COURIER_WORKER_CONCURRENCY` (5)
  - `COURIER_RECONCILE_SWEEP_CRON` (`*/5 * * * *`; `off` disables)
  - `COURIER_LEGACY_PROXY` (`true`; `false` = rollback to the legacy class)
  - Existing: `COURIER_STEADFAST_RPM_PER_KEY` (800, now enforced) and `COURIER_RECONCILE_MAX_TRIES` (4).
- **No real Steadfast calls.** Same nock rules as Sprint 2:
  - Use `TEST_BASE_URL` and `loadFixture` from `tests/fixtures/steadfast`; never inline copies of fixture bodies.
  - Call `nock.disableNetConnect(); nock.enableNetConnect(/127\.0\.0\.1|localhost/)` in `beforeAll`, `nock.cleanAll()` in `afterEach` and `nock.enableNetConnect()` in `afterAll`.
- **TDD is required in every task.** Write the failing test, run it and see it fail for the expected reason, implement, then run it green. Then run the other suites the task names.
- **Backend test commands** (from `backend/`):
  - `npx jest <file>` runs one file. `npm test` runs everything.
  - Integration tests use `useIntegrationApp()`, `api(ctx.server, {token, tenant})`, `createUserIn` / `tokenFor`, `tenantFactory` and `settings.updateSection(...)` + `settings.clearSettingsCache()`, exactly as in Sprint 2. The "fixture order" from sprint-02-tasks.md Global Constraints is reused.
  - Worker tests use `useWorkerEnv()` (`tests/helpers/workerEnv.js`), `waitForJob` / `eventually` (`tests/helpers/wait.js`), and close `courierQueue` in their own `afterAll`.
  - Tests that read Redis directly use `testRedis()` from `tests/helpers/redis.js`.
- **Dashboard test commands** (from `dashbaord/`):
  - `npx vitest run <file>` for one file. `npm test` (`vitest run`) for all, and `npx tsc -b` for types.
  - Tests mock `../../hooks/useAxiosSecure` and `usePermission` / `useAuth` as `SteadfastSettings.test.tsx` does.
  - They render inside `QueryClientProvider` with `retry: false`, and query by role and label (never by class).
- **Dashboard UI rules.**
  - Use the existing kit: `Modal` (`components/ui/modal`), `Button`, `ComponentCard`, `PageBreadcrumb`, `PageMeta`, `ListEmptyState`, `MobileCardList` / `MobileCardRow`, `OptionsMenu`, `Alert`, the `PILL` / `TONE_CLASSES` pills from `shipmentMeta.ts`, `taka()` from `orderMeta.ts`, `useIsMobile`, `useDebounce`, `showApiError` / `getApiErrorMessage`.
  - Follow `dashbaord/.claude/rules/ui-redesign.md`.
  - Accessibility, in every UI task:
    - Every input has a visible `<label htmlFor>`.
    - Icon-only buttons have `aria-label`.
    - Focus is visible.
    - Everything works from the keyboard (Enter/Space on buttons, Escape closes modals; `Modal` traps focus).
    - Async results (loading, booked, error, health changes) are announced in an `aria-live="polite"` region (`role="alert"` for errors).
    - Status pills carry text, not colour only.
  - Run the **`unslop` skill** on each UI task's screens for visual polish before committing.
- **Code style.**
  - Backend: CommonJS, 2-space indent, double quotes, `asynchandeler` + `apiResponse.sendSuccess`, `statusCodes.X`. Comments explain *why*.
  - Dashboard: TypeScript, function components, the existing import style.
- **Commits.** Every commit message ends with the Co-Authored-By line given in your dispatch.

## Task 1: Redis token-bucket rate limiter (replaces the Sprint 1 stub)

**Goal:** Enforce `COURIER_STEADFAST_RPM_PER_KEY` across every API and worker process (backend-design §2), keeping the Sprint 1 contract: `acquire(keyHash)` resolves, or rejects with `RATE_LIMITED_LOCAL` after waiting at most 2 s.

**Files**
- Modify: `backend/src/service/couriers/courierRateLimiter.js`
- Create: `backend/tests/integration/courierRateLimiter.test.js` (real test Redis)
- Modify: `backend/tests/unit/courierRateLimiter.test.js` (config and fail-open cases with a fake redis)
- Modify: `backend/tests/unit/steadfastClient.test.js` and `backend/tests/unit/steadfastProvider.test.js`: their client builders pass `rateLimiter: { acquire: async () => {} }`, so the unit suites open no Redis connection. Only the builder lines change.

**Public interface**
```js
const BUCKET_TTL_MS = 120000;
const MAX_WAIT_MS = 2000;
const rateLimitKey = (keyHash) => `p:courier:steadfast:rl:${keyHash}`;
// Lua (one round trip, atomic): HMGET t ts; refill = (now - ts) * refillPerMs; tokens = min(capacity, t + refill);
// tokens >= 1 → take one, HSET, PEXPIRE ttl, return 0; else HSET (tokens, now), PEXPIRE, return ceil((1 - tokens) / refillPerMs)
createRateLimiter({
  rpm = Number(process.env.COURIER_STEADFAST_RPM_PER_KEY) || 800,
  redis,                                   // default: require("../../config/redis.config").cache, resolved on first use
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) → {
  rpm, capacity: Math.max(1, Math.ceil(rpm / 60)),
  acquire: async (keyHash) => undefined,   // loops: wait = await eval(...); 0 → return;
                                           // waited + wait > MAX_WAIT_MS → throw customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL");
                                           // else sleep(wait) and try again. A redis throw → console.warn("[Courier:rl] redis unavailable"), return (fail open).
}
module.exports = { createRateLimiter, rateLimitKey, MAX_WAIT_MS };
```

**Test cases**
- Integration (`testRedis()` passed as `redis`; `flushdb` in `beforeEach`; `now` is a test clock):
  1. With `rpm: 60` (capacity 1), the first `acquire("aaaa")` resolves at once and writes `p:courier:steadfast:rl:aaaa` with a PTTL ≤ 120000.
  2. With `rpm: 60`, a second `acquire` at the same `now` sleeps about 1000 ms (fake `sleep` records it and advances the clock), then resolves.
  3. With `rpm: 6` (one token per 10 s), the second `acquire` rejects with `code "RATE_LIMITED_LOCAL"` and `statusCode 503` without calling `sleep` (the wait is over 2 s).
  4. Buckets are per key: `"aaaa"` exhausted, `"bbbb"` still resolves at once.
  5. Shared across limiter instances: two `createRateLimiter({rpm: 60, redis})` share the bucket. The second instance's call has to wait.
  6. With `rpm: 800`, capacity is 14: 14 calls at one instant resolve with no sleep, and the 15th sleeps.
- Unit (fake redis):
  7. `rpm` defaults to 800 and reads the env. `capacity === Math.ceil(rpm / 60)`.
  8. A `redis.eval` that rejects makes `acquire` resolve, and exactly one `console.warn` with `"[Courier:rl] redis unavailable"` is printed (spy).
  9. `rateLimitKey("abc") === "p:courier:steadfast:rl:abc"`.
- Client (existing `steadfastClient.test.js` case "a local rate-limit refusal..."): still green with the injected limiter.

**TDD steps:**
1. Write the new integration file and rewrite the unit file, then `npx jest tests/integration/courierRateLimiter.test.js tests/unit/courierRateLimiter.test.js` (fails: no bucket).
2. Implement and run again (green).
3. `npx jest tests/unit/steadfastClient.test.js tests/unit/steadfastProvider.test.js tests/integration/shipmentBooking.test.js tests/integration/shipments.test.js` (green, no open-handle warning).

**Acceptance:**
- All cases pass.
- No raw key reaches Redis (case 1 checks the stored key name).
- A Redis outage never blocks a call.

**Commit:** `feat(courier): enforce the Steadfast per-key rate limit with a Redis token bucket`

## Task 2: `courierEvents` — Redis publish and the API-side socket bridge

**Goal:** Let any process (API or `worker:courier`) push a courier event to a store's dashboards. The worker publishes on the Redis channel `courier-events`, and the API process subscribes and calls `emitToTenant` (ADR-011, backend-design §3 "Others").

**Files**
- Create: `backend/src/service/couriers/courierEvents.js`
- Modify: `backend/index.js` (start the bridge after `dbConnect`, register `onShutdown("courier-events", stopCourierEventsBridge)`)
- Create: `backend/tests/integration/courierEvents.test.js`

**Public interface**
```js
const CHANNEL = "courier-events";
const EVENTS = Object.freeze({ SHIPMENT_UPDATED: "courier:shipment-updated", INTEGRATION_STATUS: "courier:integration-status" });
const PAYLOAD_FIELDS = {                     // allowlist per event; anything else is dropped
  "courier:shipment-updated": ["shipmentId", "orderId", "status", "providerStatus", "trackingCode"],
  "courier:integration-status": ["provider", "authStatus", "pausedUntil", "pauseReason", "providerSuspended"],
};
shipmentUpdatedPayload(shipment) → { shipmentId: String(s._id), orderId: String(s.order?._id ?? s.order), status, providerStatus: s.providerStatus ?? null, trackingCode: s.trackingCode ?? null }
integrationStatusPayload(provider, health) → { provider, authStatus, pausedUntil, pauseReason, providerSuspended }   // health = integrationState.toHealth(...)
publish(tenantId, event, payload, { redis } = {}) → Promise<boolean>
  // never throws: no tenantId / unknown event → false (console.warn fixed text "[Courier:events] dropped");
  // redis (default: cache, lazy) .publish(CHANNEL, JSON.stringify({ tenantId: String(tenantId), event, payload: pick(payload) }));
  // a redis throw → console.warn("[Courier:events] publish failed"), false
publishShipmentUpdated(shipment, opts) → publish(getTenantId() ?? shipment.tenantId, EVENTS.SHIPMENT_UPDATED, shipmentUpdatedPayload(shipment), opts)
startCourierEventsBridge({ redisUrl = process.env.REDIS_URL, emit = require("../../socket/socket").emitToTenant } = {}) → Promise<subscriber>
  // idempotent (one subscriber per process); on "message": parse; ignore malformed JSON, a non-string tenantId,
  // an event outside EVENTS; emit(tenantId, event, pick(payload)); a throwing emit is swallowed
stopCourierEventsBridge() → Promise<void>
module.exports = { CHANNEL, EVENTS, shipmentUpdatedPayload, integrationStatusPayload, publish, publishShipmentUpdated, startCourierEventsBridge, stopCourierEventsBridge };
```

**Test cases** (real test Redis; `emit = jest.fn()`; `stopCourierEventsBridge()` in `afterEach`; `eventually` from `tests/helpers/wait.js`)
1. `publish(A, "courier:shipment-updated", {...5 fields, extra: "x"})` makes `emit` get called once with `(String(A), "courier:shipment-updated", <exactly the 5 fields>)`. `extra` is gone.
2. Tenant isolation: publishing for A then B gives two calls, each with its own tenant id and payload. There is never a call with `undefined`.
3. `publish(null, ...)` and `publish(A, "courier:unknown", {})` resolve `false`, publish nothing (a raw subscriber on `CHANNEL` sees no message), and `emit` is not called.
4. A raw `redis.publish(CHANNEL, "not json")` and `{"event":"courier:shipment-updated","payload":{}}` (no tenantId) are ignored, and the bridge keeps working for the next valid message.
5. `startCourierEventsBridge()` called twice returns the same subscriber, so one publish gives one `emit`.
6. A throwing `emit` does not kill the subscriber: the next message is still delivered.
7. `publish` with a `redis` whose `.publish` rejects resolves `false` and warns `"[Courier:events] publish failed"`.
8. `shipmentUpdatedPayload` of a lean shipment with a populated `order` gives `orderId` as a string. Null `providerStatus` / `trackingCode` stay `null`.
9. Socket end to end, using the `tenantSocket.test.js` pattern (`initSocket` on an http server, two stores `pizzashop` / `burgerhub`, staff sockets):
   - Start the bridge with the real `emitToTenant` and publish for pizzashop.
   - Only the pizzashop staff socket receives `courier:shipment-updated`; burgerhub's socket receives nothing within 300 ms.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierEvents.test.js` (fails: module not found).
2. Implement and run again (green).
3. `npx jest tests/integration/tenantSocket.test.js tests/integration/appBoot.test.js` (green).

**Acceptance:**
- All cases pass.
- No event crosses tenants.
- Every payload is allowlisted.
- `index.js` starts the bridge once and closes it on shutdown.

**Commit:** `feat(courier): bridge courier events from any process to the store's dashboards over Redis`

## Task 3: Courier queue, `worker:courier` and the reconcile job

**Goal:** Run reconcile asynchronously with delays of 1, 2, 5 and 10 minutes (backend-design §6, data-flow §1). The worker follows `sms.worker.js`. The first enqueue (from booking) is wired in Task 4; this task supplies `scheduleReconcile` and the processor.

**Files**
- Create: `backend/src/queues/courier.queue.js`
- Create: `backend/src/workers/courier.worker.js`
- Modify: `backend/src/models/shipment.model.js` (`reconcile.nextAt: { type: Date, default: null }`)
- Modify: `backend/package.json` (`"worker:courier": "node src/workers/courier.worker.js"`; add `courier` to `worker:all`'s `--names` and command list)
- Create: `backend/tests/worker/courier.worker.test.js`

**Public interface: `courier.queue.js`**
```js
const COURIER_QUEUE_NAME = "courier";
const courierQueue = tenantAwareQueue(new Queue(COURIER_QUEUE_NAME, { prefix: queuePrefix(), connection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 1000, removeOnFail: 5000 } }));   // reconcile retries by re-enqueue, not BullMQ attempts
const RECONCILE_DELAYS_MIN = [1, 2, 5, 10];
const BLOCKED_DELAY_MIN = 10;
reconcileDelayMs(tries) → RECONCILE_DELAYS_MIN[Math.min(tries, 3)] * 60000      // tries = shipment.reconcile.tries already spent
reconcileJobId(shipmentId, dueAt) → `reconcile-${shipmentId}-${Math.floor(dueAt.getTime() / 60000)}`
scheduleReconcile(shipment, { delayMs = reconcileDelayMs(shipment.reconcile?.tries ?? 0), now = () => new Date() } = {}) → Promise<boolean>
  // inside the shipment's tenant context: dueAt = now + delayMs;
  // await courierQueue.add("reconcile", { shipmentId: String(shipment._id) }, { jobId: reconcileJobId(...), delay: delayMs });
  // await Shipment.updateOne({ _id }, { $set: { "reconcile.nextAt": dueAt } });
  // any throw → console.warn("[Courier:queue] reconcile enqueue failed shipment=<id>"), false. Never rethrows.
module.exports = { courierQueue, COURIER_QUEUE_NAME, RECONCILE_DELAYS_MIN, BLOCKED_DELAY_MIN, reconcileDelayMs, reconcileJobId, scheduleReconcile };
```

**Public interface: `courier.worker.js`** (`require.main === module` boot exactly like `sms.worker.js`: `dbConnect`, `startSettingsInvalidationListener`, `startCourierWorker()`, `onShutdown("courier-worker", () => worker.close())`)
```js
const TERMINAL = ["adopted", "retried_booked", "failed", "skipped", "stalled"];
processReconcileJob(job, { reconcile = shipmentService.reconcile, schedule = scheduleReconcile, now = () => new Date() } = {})
  // const { shipmentId } = job.data;
  // try { ({ result, shipment } = await reconcile(shipmentId, { now })) }
  // catch (err) { if (err instanceof customError && typeof err.code === "string") {          // paused store, not configured, disabled
  //   const s = await Shipment.findById(shipmentId).lean(); if (s && ["booking","unknown_booking"].includes(s.status)) await schedule(s, { delayMs: BLOCKED_DELAY_MIN*60000, now });
  //   return { result: "deferred", code: err.code } } throw err; }
  // TERMINAL.includes(result) → await Shipment.updateOne({_id: shipmentId}, {$set: {"reconcile.nextAt": null}}); return { result }
  // "undetermined" | "retried_unknown" → await schedule(shipment, { delayMs: reconcileDelayMs(shipment.reconcile.tries), now })
  //   (a blocked re-send refunded its try, so tries is unchanged and the same delay repeats; the due-minute job id keeps it unique)
  // return { result }
processCourierJob(job) → job.name === "reconcile" ? processReconcileJob(job) : throw new Error(`Unknown courier job ${job.name}`)
startCourierWorker(options = {}) → new Worker(COURIER_QUEUE_NAME, tenantJob(processCourierJob), { connection, prefix: queuePrefix(),
  concurrency: Number(process.env.COURIER_WORKER_CONCURRENCY) || 5, ...options })   // listeners log job id + result only
module.exports = { startCourierWorker, processCourierJob, processReconcileJob };
```
The processor emits nothing itself: the service publishes `courier:shipment-updated` when it changes a shipment (Task 4).

**Test cases** (`useWorkerEnv()`; the fixture order and a shipment created in `unknown_booking` with the fixture snapshot, as `shipmentReconcile.test.js` builds it; tenant settings with `baseUrl: TEST_BASE_URL`; nock)
1. `courierQueue.defaultJobOptions` is `{attempts: 1, removeOnComplete: 1000, removeOnFail: 5000}`, and its prefix equals `queuePrefix()` (`bull-test`).
2. `reconcileDelayMs(0..5)` is `[60000, 120000, 300000, 600000, 600000, 600000]`. `reconcileJobId` contains no `:`.
3. `scheduleReconcile(s)` (inside `runForTenant`) adds a delayed job:
   - The job is named `"reconcile"`, its data is `{shipmentId, tenantId}` and nothing else, and its `delay` is 60000.
   - `reconcile.nextAt` is now + 1 min.
   - Calling it twice in the same minute leaves one job, because the job id is the same.
4. `scheduleReconcile` with a queue whose `add` rejects (`jest.spyOn(courierQueue, "add")`) resolves `false`, warns with fixed text and leaves `nextAt` unchanged.
5. End to end, adopt:
   - With nock `status_by_invoice` (fixture) and `startCourierWorker()` tracked, enqueue with `delay: 0`. `waitForJob` reports `completed` with return value `{result: "adopted"}`.
   - The shipment is `booked` with `consignmentId "1424107"` and `reconcile.nextAt null`, and there was no `create_order` call.
6. Undetermined, then follow-up:
   - With `status_by_invoice` answering 503 (`create_order.unavailable_retryable` style fixture for reads, or `reply(503)`), the job completes `{result: "undetermined"}`.
   - A new delayed job exists with `delay` 120000 (tries now 1), and `nextAt` moved.
7. Retried-unknown follow-up: lookup "not found" plus a `create_order` timeout (`COURIER_HTTP_WRITE_TIMEOUT_MS=100`, `.delay(500)`) gives `{result: "retried_unknown"}` and a follow-up job.
8. Terminal results enqueue nothing:
   - `adopted`, `failed` (after exhaustion) and `skipped` (a booked shipment): no new job.
   - `stalled`: inject `reconcile: async () => ({result: "stalled", shipment})`; no new job and `nextAt null`.
9. Deferred: with the store paused (`CourierIntegrationState` `authStatus:"failed"`), the job completes `{result: "deferred", code: "COURIER_AUTH_FAILED"}`. There is no HTTP, the shipment stays `unknown_booking`, and a follow-up job exists with delay 600000.
10. A non-courier throw (inject `reconcile` rejecting `new Error("bug")`) fails the job (`state "failed"`) and enqueues nothing.
11. Tenant scoping:
    - A job carrying tenant B's id and A's shipment id resolves `{result: "skipped"}`. A's shipment is untouched.
    - In strict mode, a job without `tenantId` fails with "has no tenantId".
12. `processCourierJob({name: "bogus"})` rejects with `"Unknown courier job bogus"`.
13. The `package.json` scripts `worker:courier` and `worker:all` (includes `src/workers/courier.worker.js`) are asserted by reading the JSON.

**TDD steps:**
1. Write the test, then `npx jest tests/worker/courier.worker.test.js` (fails: module not found).
2. Implement and run again (green).
3. `npx jest tests/integration/shipmentModels.test.js tests/integration/shipmentReconcile.test.js tests/integration/tenancyRegistry.test.js tests/worker` (green).

**Acceptance:**
- All cases pass.
- No job data holds anything but ids.
- No job id contains `:`.
- `npm run worker:courier` boots locally against a dev Redis/Mongo (manual smoke, noted in the hand-off) and logs `✅ Courier Worker ready`.

**Commit:** `feat(courier): courier queue and worker run reconcile with 1/2/5/10-minute delays`

## Task 4: Shipment service wiring — enqueue reconcile, publish events, stop rule, try refund

**Goal:**
- Hook the Sprint 2 service into the queue and the event bridge.
- Close two Sprint 2 carry-overs:
  - the found-without-id shipment that counts tries forever (stop rule, Rulings);
  - a try counted before a lookup that threw a non-courier error is never given back.

**Files**
- Modify: `backend/src/service/couriers/shipment.service.js`
- Modify: `backend/src/service/couriers/courierIntegrationState.service.js` (publish `courier:integration-status` on a change)
- Modify: `backend/tests/integration/shipmentReconcile.test.js` (cases 3c, 4c updated; new cases)
- Create: `backend/tests/integration/shipmentNotify.test.js`

**Changes**
```js
// shipment.service.js
const notify = async (shipment) => { try { await courierEvents.publishShipmentUpdated(shipment); } catch { /* publish never throws; belt and braces */ } };
// call notify(updated) after: markState (when it changed the doc), finalizeBooked (after inTransaction resolves, only when it changed the doc),
// retry's flip to "booking", and the stall write below. Not inside the transaction (a rolled-back booking must not be announced).
const scheduleSafely = async (shipment) => { const { scheduleReconcile } = require("../../queues/courier.queue"); await scheduleReconcile(shipment); };  // scheduleReconcile never throws
// bookOne and retry: const settled = await sendAndSettle(...); if (settled.outcome === "unknown") await scheduleSafely(settled.shipment); return settled;
// reconcile(shipmentId, { now, force = false }):
//   - skip (no claim, no HTTP) when current.reconcile?.lastResult === "stalled" && !force → { result: "skipped", shipment: current }
//   - lookup throws a non-courier error → $inc "reconcile.tries": -1 on the claimed doc, then rethrow (carry-over fix)
//   - found.found === true && !found.consignmentId && shipment.reconcile.tries >= reconcileMaxTries():
//       $set { "reconcile.lastResult": "stalled", error: { code: "COURIER_UNAVAILABLE", message: STALLED_MESSAGE, fields: null, httpStatus: null, at } }
//       (status and active unchanged); ShipmentEvent { type: "error", status: "unknown_booking", source: "system",
//       text: STALLED_MESSAGE, dedupeKey: "reconcile:stalled" } (create; E11000 on a forced re-check is ignored);
//       console.warn(`[Courier:reconcile] stalled shipment=${id}`); notify; return { result: "stalled", shipment }
//   - a later forced check that finds the consignment adopts as usual (finalizeBooked clears error)
const STALLED_MESSAGE = "Steadfast has this invoice but sent no consignment id. Check the parcel in the Steadfast portal.";
module.exports adds: STALLED_MESSAGE

// courierIntegrationState.service.js
// after a write that changes authStatus, pausedUntil or pauseReason (recordAccountEvent, resetForNewKeys, and recordSuccess only when
// the previous authStatus was not "ok"): publish(getTenantId(), EVENTS.INTEGRATION_STATUS, integrationStatusPayload(provider,
//   toHealth(newState, { providerSuspended: (await createPauseStore().getProviderSuspension(provider))?.message ?? null })))
// best effort: wrapped so a publish problem never changes the caller's result. The debounced "ok → ok" success path publishes nothing.
```

**Test cases**
- `shipmentNotify.test.js`, booking and retry:
  - `useIntegrationApp`; tenant `couriershop` with `courierV2:true`, keys and `baseUrl: TEST_BASE_URL`; the fixture order.
  - `jest.spyOn(courierEvents, "publish")` records calls. Read the jobs with `courierQueue.getDelayed()`.
  1. A 201 booking publishes `courier:shipment-updated` for the booked shipment: tenant id = couriershop's, `status "booked"`, `trackingCode "15BAEB8A"`. No reconcile job is queued.
  2. A 202 booking (write timeout):
     - One delayed `reconcile` job with `data.shipmentId` equal to the shipment id, `delay` 60000 and `data.tenantId` set.
     - `reconcile.nextAt` is set.
     - One publish with `status "unknown_booking"`.
  3. A FINALIZE_FAILED booking (make `Order.updateOne` throw once, as Sprint 2's BUG-073 recovery test does) also queues one reconcile job.
  4. A 400 rejection publishes `status "failed"` and queues no job.
  5. A retry that times out queues a reconcile job. The flip to `booking` is published before the settle.
  6. Enqueue failure is invisible: with `courierQueue.add` rejecting, the 202 booking still answers 202 with the same body as case 2, and the warning is fixed text.
  7. Publish failure is invisible: with Redis `publish` rejecting, a 201 booking still answers 201.
  8. Integration status, on `courier:integration-status`:
     - A `create_order.401` booking publishes `{provider:"steadfast", authStatus:"failed", pauseReason:"auth", ...}` once.
     - A following key change (`PATCH /courier/settings/steadfast` with a new `apiKey`) publishes `authStatus "unknown"`.
     - A successful test publishes `"ok"` once. A second success within the debounce publishes nothing.
  9. Tenant isolation: a booking in `othershop` publishes only with othershop's tenant id.
- `shipmentReconcile.test.js` (update and add):
  10. 3c: found without id, below max tries, stays `undetermined` (unchanged).
  11. 4c becomes the stop rule:
      - Found without id at `COURIER_RECONCILE_MAX_TRIES=2`: the 2nd run returns `"stalled"`, with `status "unknown_booking"`, `active true`, `reconcile.lastResult "stalled"` and `error.message === STALLED_MESSAGE`.
      - Exactly one `reconcile:stalled` event and one warn line.
      - A 3rd run (no force) returns `"skipped"` with no HTTP and tries unchanged.
  12. `reconcile(id, {force: true})` on a stalled shipment asks Steadfast again (one `status_by_invoice` call). With a reply that has the consignment id it adopts (`booked`, `error null`). With the same no-id reply it stays stalled and writes no second event.
  13. Try refund: a lookup that throws a non-courier error rethrows (as 3d) and leaves `reconcile.tries` where it was before the call.
  14. A stalled shipment still blocks a new booking: `bookOne(orderId)` gives 409 `SHIPMENT_EXISTS`.

**TDD steps:**
1. Write and adjust the tests, then `npx jest tests/integration/shipmentNotify.test.js tests/integration/shipmentReconcile.test.js` (new cases fail).
2. Implement and run again (green).
3. `npx jest tests/integration/shipmentBooking.test.js tests/integration/shipments.test.js tests/integration/shipmentServiceBranches.test.js tests/integration/courierIntegrationState.test.js tests/integration/courierSettings.test.js tests/worker/courier.worker.test.js` (green).
4. `npx jest --coverage --collectCoverageFrom=src/service/couriers/shipment.service.js --collectCoverageFrom=src/service/couriers/courierIntegrationState.service.js tests/integration/shipment* tests/integration/courierIntegrationState.test.js` keeps the Sprint 2 per-file thresholds.

**Acceptance:**
- All cases pass.
- No booking result changes when Redis misbehaves.
- No found-without-id shipment is ever failed or re-checked automatically after it stalls.
- Nothing is published from inside a transaction.

**Commit:** `feat(courier): bookings enqueue reconcile and publish shipment and health events; a found invoice without a consignment id stalls instead of counting forever`

## Task 5: Cron lock helper, provider probe on it, and the reconcile sweeper

**Goal:**
- One shared multi-replica cron guard (ADR-013, backend-design §7).
- The probe job moves onto it, with no behaviour change.
- A sweeper cron re-enqueues reconcile for shipments whose job was lost, plus the Sprint 2 backlog (Rulings).

**Files**
- Create: `backend/src/jobs/cronLock.js`
- Modify: `backend/src/jobs/courierProviderProbe.job.js` (use `acquireCronLock(LOCK_KEY, LOCK_SECONDS, { redis })`; nothing else changes)
- Create: `backend/src/jobs/courierReconcileSweep.job.js`
- Modify: `backend/index.js` (`scheduleReconcileSweep()` next to `scheduleProviderProbe()`)
- Create: `backend/tests/integration/courierCron.test.js`

**Public interface**
```js
// cronLock.js
acquireCronLock(key, ttlSeconds, { redis = require("../config/redis.config").cache } = {}) → Promise<boolean>
  // (await redis.set(key, "1", "EX", ttlSeconds, "NX")) === "OK"; a throw → console.warn("[Cron:lock] redis unavailable"), false (fail closed)
module.exports = { acquireCronLock };

// courierReconcileSweep.job.js
const LOCK_KEY = "p:courier:cron:reconcile-sweep";
const LOCK_SECONDS = 240;
const OVERDUE_MS = 2 * 60000;
const BATCH = 200;
sweepReconcile({ now = new Date(), redis, schedule = scheduleReconcile } = {}) → { result: "locked" | "done", queued: number }
  // lock first; runAsPlatform(() => Shipment.collection.find({
  //   status: { $in: ["booking", "unknown_booking"] }, "reconcile.lastResult": { $ne: "stalled" },
  //   $or: [ { "reconcile.nextAt": { $lt: new Date(now - OVERDUE_MS) } },
  //          { "reconcile.nextAt": null, createdAt: { $lt: new Date(now - OVERDUE_MS) } } ] })
  //   .project({ _id: 1, tenantId: 1 }).limit(BATCH).toArray())
  // for each: runForTenant(tenantId, async () => { const s = await Shipment.findById(_id).lean(); if (s) await schedule(s, { delayMs: 0, now: () => now }) })
  // a per-shipment throw is caught (fixed text, id only) and the loop goes on; console.log(`[Courier:sweep] queued ${n}`) when n > 0
scheduleReconcileSweep() → expr = process.env.COURIER_RECONCILE_SWEEP_CRON || "*/5 * * * *"; "off" → return;
  cron.schedule(expr, () => sweepReconcile(), { timezone: "Asia/Dhaka" })
module.exports = { LOCK_KEY, sweepReconcile, scheduleReconcileSweep };
```

**Test cases** (`useIntegrationApp` or `connectTestDb` + `testRedis`; two tenants A and B)
1. `acquireCronLock("p:test:a", 60, {redis})`: the first call is `true`, the second is `false`, and the key has a TTL of 60 or less.
2. A redis whose `set` rejects gives `false` and one fixed warning.
3. Probe: `probeProviderSuspension()` still answers `"locked"` when `LOCK_KEY` is held. The existing probe cases in `courierIntegrationState.test.js` stay green, unchanged.
4. Sweeper picks overdue and backlog rows:
   - In A: one `unknown_booking` with `nextAt` 5 minutes ago, one `booking` with `nextAt null` created 10 minutes ago, one `unknown_booking` with `nextAt` 30 s ahead, one stalled, one `booked`, and one `unknown_booking` with `nextAt null` created 30 s ago.
   - In B: one overdue.
   - `sweepReconcile({now})` returns `{result:"done", queued: 3}`: the two overdue in A and the one in B. Each job runs in its own tenant (`data.tenantId` matches), with `delay` 0.
5. A second sweep in the same minute while the lock is held returns `"locked"` and queues nothing. After the lock is deleted, the same rows are re-queued under the same job id (`reconcileJobId` with the same minute), so there are no duplicate jobs (`courierQueue.getJobCounts()` unchanged).
6. One bad row (a `schedule` that throws for one id) does not stop the rest: the others are still queued.
7. `COURIER_RECONCILE_SWEEP_CRON=off` registers nothing (`jest.spyOn(cron, "schedule")` not called). The default registers `"*/5 * * * *"` with `timezone "Asia/Dhaka"`.
8. Strict tenancy: the sweep runs with `TENANCY_MODE=strict` without a `TenancyError`.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierCron.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/courierIntegrationState.test.js tests/worker/courier.worker.test.js` (green).

**Acceptance:**
- All cases pass.
- The probe's public behaviour and `LOCK_KEY` are unchanged.
- The sweeper never touches a stalled, booked, failed or cancelled shipment.

**Commit:** `feat(courier): shared cron lock, and a sweeper that re-queues reconcile for shipments whose job was lost`

## Task 6: H1 Ready to Ship — filters, sort, and per-row eligibility (Retry, not Book)

**Goal:**
- Give the Ready to Ship page what FR-SH-1 needs: search, date, status and payment filters, a sort, and the reason a row cannot be booked.
- Close the Sprint 2 carry-over: an order whose last shipment failed is shown for **Retry** with its shipment id.

**Files**
- Modify: `backend/src/validation/shipment.validation.js` (`readyQuerySchema`)
- Modify: `backend/src/service/couriers/shipment.service.js` (`listReady`)
- Modify: `backend/src/controller/shipment.controller.js` (`listReady` row shape)
- Create: `backend/tests/integration/shipmentReady.test.js`
- Modify: `backend/tests/integration/shipments.test.js` (case 12 only if it asserts the exact row keys: extend it with the new keys)

**Validation**
```js
const readyQuerySchema = joi.object({
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25),
  q: joi.string().trim().max(100).allow(""),
  from: joi.date().iso(), to: joi.date().iso(),
  status: joi.string().valid("Confirmed", "Packaging", "CourierPending"),
  payment: joi.string().valid("cod", "paid"),
  sort: joi.string().valid("newest", "oldest").default("newest"),
});
```

**Service (`listReady({cursor, limit, q, from, to, status, payment, sort})`)**
```js
// $match: orderStatus ∈ (status ? [status] ∩ bookable : bookable) (empty intersection → { items: [], nextCursor: null }, no query)
//   ...(createdAt range from dateRangeMatch({from, to}))
//   ...(payment === "paid" ? { paymentStatus: "success" } : payment === "cod" ? { paymentStatus: { $ne: "success" } } : {})
//   ...(q ? { $or: [ { invoiceId: rx }, { "shippingInfo.fullName": rx }, ...(digits.length >= 3 ? [{ "shippingInfo.phone": digitsRx }] : []) ] } : {})
//      rx = new RegExp(escapeRegex(q), "i"); digits = q.replace(/\D/g, ""); digitsRx = new RegExp(digits.split("").join("\\D*"))
//   cursor: sort === "oldest" ? { _id: { $gt: cursor } } : { _id: { $lt: cursor } }
// $sort { _id: sort === "oldest" ? 1 : -1 }
// $lookup active (as today) → $match { active: { $size: 0 } }
// $lookup failed: Shipment pipeline [{ $match: { tenantId, status: "failed", $expr: {$eq: ["$order","$$oid"]} } }, { $sort: { createdAt: -1 } }, { $limit: 1 }, { $project: { _id: 1, status: 1 } }] as "failed"
// $limit limit+1, $project { active: 0 }
// per row (pure): reasons = eligibilityReasons(order, { bookable, activeShipment: null, failedShipment: failed[0] ?? null });
//   if no reasons: ({ input } = buildBookingInput(order, ctx.options, {}, { attempt: 1 })); mapped = toCreateOrderPayload(input);
//   mapped.ok === false → reasons.push({ code: "INVALID_FIELDS", message: "Fix the highlighted shipping details first." }), fields = mapped.fields
// returns { items: [{ order, codAmount, eligible, reasons, fields, retryShipmentId: failed[0] ? String(failed[0]._id) : null }], nextCursor }
```
`escapeRegex` is a local helper (`s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")`). Never put user text into a regex unescaped.

**Controller row**
```js
{ orderId, invoiceId, orderStatus, paymentStatus, recipient: {name, phone, address}, codAmount, itemsCount, createdAt,   // Sprint 2 keys + paymentStatus
  eligible, reasons: [{code, message}], fields: {} | {[field]: string|string[]}, retryShipmentId: string|null }
```

**Test cases** (`useIntegrationApp`; `couriershop` with `courierV2:true`; orders created in A with distinct `invoiceId`, `shippingInfo`, `paymentStatus` and `createdAt`; nock with no interceptors, so any HTTP fails the test)
1. Default (`newest`): Confirmed orders come newest first, with `eligible true`, `reasons []`, `fields {}` and `retryShipmentId null`.
2. `sort=oldest` gives oldest first. With `limit=2`, the `nextCursor` page continues ascending with no overlap and no gaps over 5 orders.
3. A failed booking (`create_order.400_errors` through `POST /shipments`): the order is listed with `eligible false`, reason `RETRY_EXISTING` and `retryShipmentId` equal to the failed shipment's id.
4. After a successful retry, the order is gone from the list.
5. Phone `"12345"`: `eligible false`, reason `INVALID_FIELDS`, `fields["recipient.phone"]` set.
6. An unpaid online order (`paymentMethod "sslcommerz"`, `paymentStatus "Pending"`): `eligible false` with the `UNPAID_ONLINE_ORDER` reason, and `codAmount null`. Closes the Sprint 2 "codAmount null" minor: null only appears together with a reason.
7. `q`:
   - `q=1A2B` matches by invoice.
   - `q=rahim` matches by name, case-insensitive.
   - `q=01712` and `q=+880 1712` match the phone `"+880 1712-345678"`.
   - `q=.*` matches nothing (the text is escaped).
8. `from` / `to` keep only orders created in range. `from=not-a-date` gives 400.
9. `status=Packaging` keeps only Packaging orders. With `bookableFrom: "packaging"`, `status=Confirmed` gives `items []`. `status=Pending` gives 400.
10. `payment=paid` keeps only `paymentStatus "success"`. `payment=cod` keeps the rest. `payment=x` gives 400.
11. `limit=101`, `sort=x` and `q` of 101 characters each give 400.
12. Tenant isolation: a failed shipment in `othershop` for an order with the same invoice never sets `retryShipmentId` in A, and B never lists A's orders.
13. Permission: a `courier-delivery:["view"]` user gets 200. A user without `courier-delivery` gets 403. Flag off gives 404.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentReady.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/shipments.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- No regex is built from raw input.
- The Sprint 2 keys of the row are unchanged.
- H1 makes no Steadfast call.

**Commit:** `feat(courier): ready-to-ship list filters by search, date, status and payment, and says why a row can't be booked`

## Task 7: Seller-editable booking defaults and the `courierV2` session feature

**Goal:**
- FR-CM-6: the seller sets the default note, the delivery type and the earliest bookable status from Courier Settings.
- The dashboard learns whether the store is on `courierV2`.
- Carry-over: the S3 test never answers `current_balance: NaN`.

**Files**
- Modify: `backend/src/settings/definitions.js` (`ownerEditable: true` on `defaultNote`, `defaultDeliveryType`, `bookableFrom`; update the comment)
- Modify: `backend/src/settings/settings.service.js` (`getFeatures` adds `courierV2: settings.steadfast?.courierV2 === true`)
- Modify: `backend/src/settings/testers.js` (steadfast: `current_balance` is `Number(x)` when finite, else `null`)
- Modify: `backend/tests/integration/courierSettings.test.js`
- Modify: `backend/tests/integration/settingsService.test.js` (the `getFeatures` expectation gains `courierV2: false`; also `tests/integration/tenantAuth.test.js` if it asserts the features object exactly)

**Test cases** (`courierSettings.test.js`, added and updated)
1. S1 `editable` equals `["enabled","apiKey","secretKey","defaultNote","defaultDeliveryType","bookableFrom"]`, and `schema.fields` lists the same six names. `values.defaultDeliveryType === "home"`, `values.bookableFrom === "confirmed"` and `values.defaultNote === ""`.
2. An owner's `PATCH {defaultNote: "Handle with care", defaultDeliveryType: "hub", bookableFrom: "packaging"}` gives 200. The next H2 preview of the fixture order (Packaging) has `payload.delivery_type === 1` and a note starting with `"Handle with care"`, and H1 no longer lists Confirmed orders.
3. The audit entry holds the three field names only, no values.
4. Rejections:
   - `PATCH {defaultNote: "a\nb"}` and `{defaultNote: 201 chars}` give 400.
   - `{bookableFrom: "pending"}` gives 400.
   - `{autoUpdateOrderStatus: true}`, `{courierV2: true}`, `{bookingEnabled: false}` and `{baseUrl: "https://x"}` each give 403 ("Not allowed to change").
5. A `courier-merchant:["view"]` user gets 403 on PATCH. A `courier-merchant:["view","edit"]` non-owner can save the defaults.
6. A test whose balance body lacks `current_balance` gives `{ok:true, detail:{current_balance:null}}`.
7. `GET /auth/getme` (`user.controller.getMe`, which builds `features` at line 594) returns `features.courierV2 false` by default, and `true` after `updateSection(tenant, "steadfast", {courierV2: true})`. Another tenant stays `false`.
8. The platform console still edits `courierV2` and `autoUpdateOrderStatus`: `platformSettingsApi.test.js` stays green.

**TDD steps:**
1. Add the cases, then `npx jest tests/integration/courierSettings.test.js tests/integration/settingsService.test.js` (new cases fail).
2. Implement and run again (green).
3. `npx jest tests/integration/sellerSettingsRemoved.test.js tests/integration/platformSettingsApi.test.js tests/integration/tenantAuth.test.js tests/integration/settingsTesters.test.js tests/integration/integrationConfig.test.js` (green).

**Acceptance:**
- All cases pass.
- No platform-only field became seller-editable.
- `features` grows additively (existing dashboard consumers keep working).

**Commit:** `feat(courier): sellers edit their Steadfast booking defaults; session features say whether the store is on courierV2`

## Task 8: Legacy Steadfast routes proxy to ShipmentService; strike BUG-073

**Goal:**
- FR-MG-2: the legacy routes that `CourierTable.tsx` still calls book through ShipmentService.
- The BUG-073 path (order saved with `orderStatus "COURIER_<status>"`) is gone for every store, and the bug is struck.

**Files**
- Create: `backend/src/middleware/courierLegacyProxy.middleware.js`
- Modify: `backend/src/routes/api/courier.api.js` (Steadfast routes only: `authGuard, authorize("courier-delivery","add"), validate(schema), proxy, courierController.<legacy>`)
- Modify: `backend/src/validation/shipment.validation.js` (`legacyCreateSchema`, `legacyBulkSchema`)
- Modify: `backend/tests/integration/courier.test.js` (Steadfast block)
- Modify: `backend/BUGS_FOUND.md` (BUG-073 row and `### BUG-073` heading struck; add a **Fixed:** line)

**Public interface**
```js
// shipment.validation.js
const legacyCreateSchema = joi.object({ orderId: objectId.required(), merchantId: joi.any() });                // merchantId accepted, ignored
const legacyBulkSchema = joi.object({ orderIds: joi.array().items(objectId).min(1).max(100).unique().required(), merchantId: joi.any() });

// courierLegacyProxy.middleware.js
const legacyProxyEnabled = () => process.env.COURIER_LEGACY_PROXY !== "false";   // read per request
proxySteadfastCreate = (req, res, next) => {
  if (!legacyProxyEnabled()) return next();                // rollback: legacy SteadFastCourier (BUG-073 returns)
  res.set("Deprecation", "true");
  req.body = { orderId: req.body.orderId, overrides: {} };
  return shipmentController.book(req, res, next);           // same answer, audit and errors as H3
};
proxySteadfastBulk = asynchandeler(async (req, res, next) => {
  if (!legacyProxyEnabled()) return next();
  res.set("Deprecation", "true");
  const results = [];
  for (const orderId of req.body.orderIds) {                 // sequential: one lock and one Steadfast call at a time
    try {
      // bookOne enqueues reconcile itself on an unknown outcome (Task 4)
      const { shipment } = await shipmentService.bookOne(orderId, { overrides: {}, actor: { id: req.user._id, name: req.user.name } });
      results.push({ orderId, invoice: shipment.invoice, trackingId: shipment.trackingCode ?? null, status: shipment.status });
    } catch (err) {
      if (!(err instanceof customError)) throw err;          // a bug is a 500, not a row
      results.push({ orderId, error: err.message, code: err.code ?? null });
    }
  }
  return apiResponse.sendSuccess(res, statusCodes.CREATED, "Steadfast bulk orders created", results);
});
module.exports = { legacyProxyEnabled, proxySteadfastCreate, proxySteadfastBulk };
```
The bulk proxy writes one audit `CREATE` per booked shipment, with the same fields as `shipment.controller.book`. Add a small exported helper `auditBooking(req, shipment)` to `shipment.controller.js` only if that keeps the middleware free of copied audit code. If you do, the controller is the sixth file: note it in the hand-off.

**BUGS_FOUND.md:**
- Row: `| High | BUG-073 | ~~Every Steadfast booking fails after Steadfast accepts it~~ **Fixed** | ... |` (drop the Sprint 2 annotation text).
- Heading: `### ~~BUG-073 — Every Steadfast booking fails after Steadfast accepts it (High)~~`.
- Section: add `- **Fixed:** every Steadfast booking (POST /shipments and the legacy /courier/steadfast-* routes, now proxied) goes through ShipmentService, which never writes orderStatus; tests: shipments.test.js "[BUG-073]" and courier.test.js "[BUG-073]".`

**Test cases** (`courier.test.js` Steadfast block, rewritten with fixtures. The order becomes the "fixture order" from Sprint 2 (Confirmed), settings `baseUrl: TEST_BASE_URL`; `courierV2` stays **false** to prove the proxy needs no flag)
1. `[BUG-073]`, now a passing `it`, `"records the tracking code after a successful booking [BUG-073]"`:
   - `create_order.success` gives 201.
   - `Order.courier.trackingId === "15BAEB8A"` and `orderStatus` stays `"Confirmed"`.
   - One Shipment with `source "dashboard"`.
   - The response carries the `Deprecation: true` header.
2. The request reaches the store's Steadfast account with its own `Api-Key` / `Secret-Key` and the fixture body (`loadFixture("create_order.request").body`). `merchantId: "anything"` is ignored.
3. `COURIER_NOT_CONFIGURED`: with `enabled:false` → 422 `COURIER_NOT_CONFIGURED`, unchanged.
4. Double click: two parallel legacy creates for one order (nock `.once().delay(300)`) give statuses `[201, 409]` and one Steadfast call.
5. A 202 on a write timeout queues one reconcile job (`courierQueue.getDelayed()`).
6. `{}` → 400 and `{orderId:"x"}` → 400 (Joi). Bulk `{orderIds: []}`, 101 ids and duplicate ids → 400.
7. Bulk: three orders (booked, phone invalid, Pending) answer 201 with `[{orderId, invoice, trackingId:"15BAEB8A", status:"booked"}, {orderId, error, code:"COURIER_VALIDATION_FAILED"}, {orderId, error, code:"SHIPMENT_NOT_ELIGIBLE"}]` in request order. One Steadfast call.
8. Rollback: with `COURIER_LEGACY_PROXY=false`, the legacy class runs (nock on the legacy `create_order` shape) and no Shipment is created. The response has no `Deprecation` header.
9. Permission: a `courier-delivery:["view"]` user gets 403 on both routes.
10. Tenant isolation: `othershop`'s owner posting couriershop's `orderId` gets 404 `Order not found`, with no HTTP and no Shipment.
11. Pathao routes are untouched: the existing Pathao cases pass unchanged.

**TDD steps:**
1. Rewrite the Steadfast block, then `npx jest tests/integration/courier.test.js` (BUG-073 and the proxy cases fail).
2. Implement and run again (green).
3. `npx jest tests/contract/routeMatrix.test.js tests/integration/shipments.test.js tests/integration/rbac.test.js` (green: the route matrix's empty body now gets 400 on both legacy routes).
4. `npm run test:bugs` (BUG-073 passes).

**Acceptance:**
- All cases pass.
- No path left in the dashboard can write `orderStatus "COURIER_*"`.
- BUG-073 is struck in both places.
- The rollback switch works.

**Commit:** `fix(courier): legacy Steadfast routes book through ShipmentService (BUG-073)`

## Task 9: Dashboard courier client — `api.ts`, `queryKeys.ts`, types, `useCourierSocket`

**Goal:** One typed client and one set of cache keys for every courier screen (api-integration-workflow §1–3). One socket hook keeps the caches fresh on `courier:shipment-updated` and `courier:integration-status`, with handlers removed by the same reference (frontend-design §4, the D12 bug).

**Files**
- Create: `dashbaord/src/components/courier/api.ts`
- Create: `dashbaord/src/components/courier/queryKeys.ts`
- Modify: `dashbaord/src/components/courier/types.ts`
- Create: `dashbaord/src/components/courier/hooks/useCourierSocket.tsx` (the hook plus `CourierSocketBridge`, a null-rendering component)
- Create: `dashbaord/src/components/courier/courierClient.test.tsx`

**Public interface**
```ts
// types.ts (additions)
export type EligibilityReason = { code: string; message: string };
export type FieldErrors = Record<string, string | string[]>;
export type ReadyOrder = { orderId: string; invoiceId: string | null; orderStatus: string; paymentStatus: string;
  recipient: { name: string | null; phone: string | null; address: string | null }; codAmount: number | null; itemsCount: number;
  createdAt: string | null; eligible: boolean; reasons: EligibilityReason[]; fields: FieldErrors; retryShipmentId: string | null };
export type ReadyQuery = { q?: string; from?: string; to?: string; status?: "Confirmed" | "Packaging" | "CourierPending";
  payment?: "cod" | "paid"; sort?: "newest" | "oldest"; limit?: number; cursor?: string };
export type Paged<T> = { items: T[]; nextCursor: string | null };
export type BookOverrides = { codAmount?: number; codReason?: string; note?: string; deliveryType?: DeliveryType };
export type BookingPreview = { eligible: boolean; reasons: EligibilityReason[]; invoice: string | null; codAmount: number | null;
  codOriginal: number | null; payload: Record<string, unknown> | null; fields: FieldErrors; warnings: string[] };
export type CourierTestResult = { ok: true; detail: { current_balance: number | null } }
  | { ok: false; error: string; reason?: "AUTH_FAILED" | "RESTRICTED" | "RATE_LIMITED" | "UNREACHABLE"; retryAt?: string };
export type CourierSettingsView = { schema: SectionSchema; values: SectionValues; connected: boolean; health: CourierHealth;
  capabilities: CourierCapabilities; editable: string[] };            // SectionSchema/SectionValues from pages/Settings/StoreSettings/types
export type ShipmentUpdatedEvent = { shipmentId: string; orderId: string; status: ShipmentStatus; providerStatus: string | null; trackingCode: string | null };
export type IntegrationStatusEvent = { provider: "steadfast" } & Pick<CourierHealth, "authStatus" | "pausedUntil" | "pauseReason" | "providerSuspended">;
export type BookResult = { shipment: Shipment; httpStatus: 200 | 201 | 202; message: string };

// queryKeys.ts
export const ck = {
  all: ["courier"] as const,
  settings: () => [...ck.all, "settings"] as const,
  ready: (q: ReadyQuery = {}) => [...ck.all, "ready", q] as const,
  readyAll: () => [...ck.all, "ready"] as const,
  preview: (orderId: string) => [...ck.all, "preview", orderId] as const,
  shipment: (id: string) => [...ck.all, "shipment", id] as const,
  byOrder: (orderId: string) => [...ck.all, "by-order", orderId] as const,
};

// api.ts (typed, no React; paths are the real Sprint 2 paths)
export const courierApi = {
  settings: () => GET "/courier/settings/steadfast" → CourierSettingsView,
  saveSettings: (patch: Record<string, unknown>) => PATCH "/courier/settings/steadfast" → CourierSettingsView,
  test: () => POST "/courier/settings/steadfast/test" → CourierTestResult,
  ready: (q: ReadyQuery) => GET "/shipments/ready" { params: q } → Paged<ReadyOrder>,
  preview: (orderId: string, overrides?: BookOverrides) => POST "/shipments/preview" → BookingPreview,
  book: (orderId: string, overrides?: BookOverrides) => POST "/shipments" → BookResult,             // httpStatus from the response (201 | 202)
  retry: (shipmentId: string, overrides?: BookOverrides) => POST `/shipments/${shipmentId}/retry` → BookResult,   // 200 | 202
  byOrder: (orderId: string) => GET `/shipments/by-order/${orderId}` → Paged-less { items: Shipment[] },
  shipment: (id: string) => GET `/shipments/${id}` → Shipment,
};
export const courierErrorOf = (error: unknown) =>
  ({ status: number | null, code: string | null, message: string, data: Record<string, unknown> | null });  // reads axios error.response

// hooks/useCourierSocket.tsx
export function useCourierSocket(enabled: boolean): void
  // initSocket(); named handlers onShipment(e: ShipmentUpdatedEvent), onIntegration(e: IntegrationStatusEvent);
  // onShipment: invalidate ck.shipment(e.shipmentId), ck.byOrder(e.orderId), ["order", e.orderId] at once;
  //             ck.readyAll() and ["orders"] debounced 1 s (one timer, reset per event)
  // onIntegration: setQueryData(ck.settings(), (old) => old && { ...old, health: { ...old.health, ...pick(e) } })
  // cleanup: socket.off(event, sameHandler) for both, clear the debounce timer
export const CourierSocketBridge = () => { useCourierSocket(Boolean(useAuth().features?.courierV2)); return null; };
```
`SteadfastSettings.tsx` switches its query key to `ck.settings()` in Task 10, not here.

**Test cases** (`courierClient.test.tsx`; mock `useAxiosSecure`; mock `../../socket/socket` with a fake emitter that records `on` / `off` calls)
1. Every `courierApi` function calls the right method and path and returns `data.data`:
   - `ready({sort:"oldest", limit:50})` passes `params`.
   - `book` returns `httpStatus 202` when the mock answers status 202.
2. `courierErrorOf` of a 409 axios error gives `{status:409, code:"SHIPMENT_EXISTS", data:{shipmentId, status}}`. A network error gives `status null` and the "Cannot reach the server" message.
3. `useCourierSocket(true)` registers exactly two handlers. Unmount calls `off` with the **same** function references. `useCourierSocket(false)` registers none.
4. A `courier:shipment-updated` event invalidates `ck.shipment`, `ck.byOrder` and `["order", id]` at once. With fake timers, `ck.readyAll()` is invalidated once after 1 s for three quick events.
5. A `courier:integration-status` event patches the cached settings `health` (`authStatus "failed"`) and leaves `schema` and `values` untouched. With no cached settings, nothing throws.
6. The query keys are namespaced by workspace through the shared client: two workspaces' `ck.settings()` hash differently (`tenantQueryKeyHash`).

**TDD steps:**
1. Write the test, then `npx vitest run src/components/courier/courierClient.test.tsx` (fails: modules missing).
2. Implement and run again (green).
3. `npx tsc -b` (green) and `npx vitest run src/components/courier` (green).

**Acceptance:**
- All cases pass.
- No component imports `axiosSecure` for courier endpoints except through `courierApi` (new code only).
- Handlers are always removed by reference.

**Commit:** `feat(dashboard): typed courier API client, query keys and a courier socket hook`

## Task 10: Dashboard shell — `courierV2` feature, "Courier" sidebar group, socket bridge mount

**Goal:**
- Tenants on `courierV2` see the new **Courier** group (Ready to Ship, Courier Settings, Courier Return List) in place of "Courier & Merchant".
- `CourierSocketBridge` is mounted once in the layout.
- Tenants without the flag see exactly today's menu.

**Files**
- Modify: `dashbaord/src/context/AuthContext.tsx` (`Features.courierV2?: boolean`)
- Modify: `dashbaord/src/components/routes/FeatureGate.tsx` (`FeaturePath` adds `"courierV2"`; `isFeatureEnabled(features, "courierV2")` is `features.courierV2 === true`, and also `false` when `features` is null. The new screens must not appear on an API without the flag.)
- Modify: `dashbaord/src/layout/sidebarNav.tsx`
- Modify: `dashbaord/src/layout/AppLayout.tsx` (`<CourierSocketBridge />` inside `LayoutContent`)
- Modify: `dashbaord/src/layout/sidebarNav.test.tsx`

**Sidebar change** (`sidebarNav.tsx`)
```ts
const courierV2Item: NavItem = { name: "Courier", icon: <MdOutlineLocalShipping />, subItems: [
  { name: "Ready to Ship", path: "/courier/ready", module: PERMISSIONS.COURIER_DELIVERY, pro: false },
  { name: "Courier Settings", path: "/courier/settings", module: PERMISSIONS.COURIER_MERCHANT, pro: false },
  { name: "Courier Return List", path: "/courier-return-list", module: PERMISSIONS.COURIER_RETURN, pro: false },
] };
// in useSidebarSections: const courierV2 = isFeatureEnabled(useAuth().features, "courierV2");
// websiteManagementItems: replace the "Courier & Merchant" entry with courierV2Item when courierV2 (same position); else unchanged.
```

**Test cases**
- `sidebarNav.test.tsx`: mock `useAuth` with permissions and `features`.
  1. `features.courierV2` false or missing: the Website Management section holds "Courier & Merchant" with its four legacy entries, exactly as before (snapshot of names and paths).
  2. `courierV2 true`, owner: "Courier" with Ready to Ship `/courier/ready`, Courier Settings `/courier/settings` and Courier Return List. No "Courier & Merchant" and no "Create Courier Delivery".
  3. `courierV2 true` and a user with only `courier-merchant:view`: "Courier" shows only Courier Settings.
  4. `courierV2 true` and no courier permission: no "Courier" group.
- `FeatureGate.test.tsx` (existing file, add one case):
  5. `isFeatureEnabled({…, courierV2: true}, "courierV2") === true`, while `{…}` without it and `null` give `false`. The existing cases are unchanged.
- `AppLayout`: covered in `courierClient.test.tsx` case 3 via `CourierSocketBridge` (it registers handlers only when `features.courierV2`). Add one assertion there if `AppLayout` has no test.

**TDD steps:**
1. Write the cases, then `npx vitest run src/layout src/components/routes` (new cases fail).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/layout src/components/routes src/context` (green).
4. Use the `unslop` skill on the sidebar group (icon, spacing, labels in plain language).

**Acceptance:**
- All cases pass.
- No sidebar change without the flag.
- The bridge is mounted once and registers nothing for flag-off stores.

**Commit:** `feat(dashboard): Courier sidebar group and live courier updates for stores on courierV2`

## Task 11: Courier Settings page — connection, health, booking defaults, KYC and lock-out states

**Goal:** FR-CM-1, FR-CM-6 and FR-CM-7 at `/courier/settings`:
- The existing connection form, now with a health badge.
- A **Booking defaults** card.
- The 403 KYC message.
- Test disabled while Steadfast's 60-minute lock-out lasts.

Layout and copy: wireframes §1 (the webhook column is omitted, see Rulings) and configuration-ui.

**Files**
- Modify: `dashbaord/src/components/courier/SteadfastSettings.tsx` (query key `ck.settings()`, data via `courierApi`; the `IntegrationForm` gets only the connection fields `enabled`, `apiKey`, `secretKey`; adds a local `HealthBadge` and the test-result copy; mounts `BookingDefaultsCard`)
- Create: `dashbaord/src/components/courier/BookingDefaultsCard.tsx`
- Modify: `dashbaord/src/pages/Settings/StoreSettings/IntegrationForm.tsx` (optional prop `testBlockedReason?: string | null`: when set, the Test button is `disabled` with `aria-describedby` pointing at the reason text; nothing else changes)
- Create: `dashbaord/src/pages/Courier/CourierSettingsPage.tsx` (`PageMeta`, `PageBreadcrumb pageTitle="Courier Settings"`, `<SteadfastSettings />`; the route is added in Task 13)
- Modify: `dashbaord/src/components/courier/SteadfastSettings.test.tsx`

**Behaviour**
- **HealthBadge** (pill + text; never colour only). Labels by precedence:
  - "Not connected": `!connected`.
  - "Disabled": `values.enabled === false`.
  - "Steadfast suspended": `providerSuspended`.
  - "Auth failed": `authStatus "failed"`.
  - "Restricted (KYC)": `authStatus "restricted"`.
  - "Locked out until hh:mm": `pauseReason "lockout"` and `pausedUntil` in the future.
  - "Connected": `authStatus "ok"`.
  - "Not tested yet": `authStatus "unknown"`.
  - Next to it: "Last successful call <date time>" when `lastSuccessAt` is set.
  - The badge sits in an `aria-live="polite"` region, so a socket health change is announced.
- **Test result copy** (configuration-ui §Behaviour):
  - `ok`: "Connected · Balance ৳4,820" (`taka`, rounded; `null` balance gives "Connected").
  - `AUTH_FAILED`: "Steadfast rejected these keys. Re-copy them from the portal. Repeated failures can lock the key for an hour."
  - `RESTRICTED`: "Steadfast has restricted this account (inactive or KYC needed). Finish KYC in the Steadfast portal."
  - `RATE_LIMITED`: "Locked by Steadfast until hh:mm".
  - The express limiter's 429: "Too many tests. Try again in a few minutes."
  - After any test, `invalidateQueries(ck.settings())`.
- **Lock-out:** `testBlockedReason = "Locked by Steadfast until hh:mm. Testing now would extend the lock-out."` while `pausedUntil > now` and `pauseReason === "lockout"`.
- **BookingDefaultsCard**, rendered only when `editable` includes the three fields:
  - "Default note": single-line input, `maxLength 200`, visible counter `n/200`, helper "Added before the order's own note".
  - "Delivery type": radio group `Home delivery` / `Hub pick-up`, a `fieldset` + `legend`, arrow keys work.
  - "Book orders from": a `select` with Confirmed / Packaging / Courier pending.
  - Save is disabled until something changes (draft diff). It sends only the changed fields through `courierApi.saveSettings`, then `setQueryData(ck.settings(), res)` and the toast "Booking defaults saved".
  - A server 400 shows the message under the card (`role="alert"`).
  - Without `courier-merchant:edit`, every control is read-only (`disabled`) and Save is hidden.
- Loading: the existing skeleton (`aria-busy`). Error: "Could not load the Steadfast settings." with a **Try again** button (`refetch`).

**Test cases** (`SteadfastSettings.test.tsx`; the existing cases stay and pass)
1. The existing save-keys and test cases still pass. `IntegrationForm` shows only API key, Secret key and the enable switch, even though `schema.fields` now has six fields.
2. Health labels: each `health` / `values` fixture renders the matching label text. A locked-out fixture shows "Locked out until 13:41" (fixed clock, `vi.setSystemTime`).
3. Lock-out: the Test button is `disabled`, its accessible description contains "Testing now would extend the lock-out", and clicking does not call `post`.
4. Test result copy: mocking `post` with `reason "RESTRICTED"` shows the KYC text in an alert region. `AUTH_FAILED` and `RATE_LIMITED` show theirs. `ok` with `current_balance 4820` shows "Balance ৳4,820".
5. Defaults:
   - Change the note (the counter updates to `16/200`), pick Hub with the keyboard (arrow key) and choose Packaging. Save sends exactly `{defaultNote, defaultDeliveryType:"hub", bookableFrom:"packaging"}`, and the success toast fires.
   - Save is disabled with no change.
6. A note with 201 characters cannot be typed past 200 (`maxLength`). A server 400 shows the server message with `role="alert"`.
7. Read-only: with `canEdit false`, the defaults controls are disabled and there is no Save button.
8. Socket patch: after `queryClient.setQueryData(ck.settings(), {...view, health:{...authStatus:"failed"}})`, the badge reads "Auth failed".
9. Every input has an accessible name (`getByLabelText` for Default note, the Delivery type group and Book orders from).

**TDD steps:**
1. Write the cases, then `npx vitest run src/components/courier/SteadfastSettings.test.tsx` (new cases fail).
2. Implement and run again (green).
3. `npx vitest run src/pages/Settings/StoreSettings` (IntegrationForm users still green) and `npx tsc -b`.
4. Use the `unslop` skill on the page: two-column layout ≥ lg (connection + defaults left, health right), single column on mobile, no gradients or uppercase tracked labels.

**Acceptance:**
- All cases pass.
- The legacy `/courier` page (which also renders `SteadfastSettings`) still works and shows the same connection form plus the new cards. That is an accepted change for every store, because it is the seller's own settings card.
- No secret value is ever rendered.

**Commit:** `feat(dashboard): Courier Settings page with health, booking defaults, KYC and lock-out states`

## Task 12: `BookOrderModal` — preview, then book or retry, with every answer state

**Goal:** Interaction flow F2:
- Open with an order, show the H2 preview, allow a COD change (with reason and the edit permission), a note and the delivery type, then book (H3) or retry (H13).
- Show the 201, 202, 409, 422 and 502/503 states exactly as interaction-flows F2 and dashboard-requirements §4 say.

**Files**
- Create: `dashbaord/src/components/courier/booking/BookOrderModal.tsx`
- Create: `dashbaord/src/components/courier/booking/bookingForm.ts` (pure: initial values from a preview, overrides diff, client checks)
- Create: `dashbaord/src/components/courier/booking/BookOrderModal.test.tsx`
- Create: `dashbaord/src/components/courier/booking/bookingForm.test.ts`

**Public interface**
```ts
// bookingForm.ts
export type BookingForm = { codAmount: string; codReason: string; note: string; deliveryType: DeliveryType };
export const initialForm = (p: BookingPreview): BookingForm  // cod from p.codAmount; note = p.payload?.note ?? ""; deliveryType = p.payload?.delivery_type === 1 ? "hub" : "home"
export const overridesFrom = (form: BookingForm, initial: BookingForm): BookOverrides   // only changed fields; codAmount as Number; codReason trimmed with it
export const clientErrors = (form: BookingForm, initial: BookingForm): FieldErrors
  // codAmount: number 0..1,000,000 ("Enter an amount from 0 to 1,000,000"); codReason required (≤ 250) when COD changed;
  // note ≤ 480 ("Note is too long for Steadfast (max 480 characters)")
export const fieldMessage = (fields: FieldErrors, key: string): string | null    // first message for "recipient.phone" etc.

// BookOrderModal.tsx
type Props = { orderId: string | null; retryShipmentId?: string | null; invoiceId?: string | null;
  onClose: () => void; onBooked?: (s: Shipment) => void; onPrintSticker?: (orderId: string) => void };
export default function BookOrderModal(props: Props): JSX.Element   // <Modal isOpen={Boolean(orderId)} ...>
```

**States** (one `aria-live="polite"` status region; errors use `role="alert"`; focus moves to the state heading on change)
- **Loading preview:** a skeleton with `aria-busy`, and the title "Book with Steadfast" (or "Retry booking").
- **Preview not eligible:** list `reasons[].message`. For `RETRY_EXISTING`, a **Retry booking** button switches the modal to retry mode with the failed shipment id (from props or the 409 `data.shipmentId`). Book is disabled.
- **Form:**
  - Read-only: order invoice and items count, recipient name · phone, and the address with a counter "n/490".
  - "Cash to collect (COD)": a number input, editable only with `usePermission("courier-delivery","edit")`, else read-only text `taka(cod)`. Show "computed ৳X" and, once changed, a required "Reason for the change" input.
  - "Note": a counter to 480.
  - "Delivery": a Home / Hub radio group.
  - `fields` from the preview or a 422 show under the matching control. A field with no input (phone, address, name) shows in a list headed "Fix the shipping info first".
- **Book / Retry** button:
  - Disabled while pending, while client errors exist, and after a 502/503.
  - `useMutation` with a pending guard (a ref) so a double click sends one request.
  - The label switches to "Booking…".
- **201 / 200 booked:**
  - "Booked · Tracking <code>" with a **Copy** button (`navigator.clipboard.writeText`; announces "Copied").
  - **Print sticker** calls `onPrintSticker(orderId)`.
  - If `serviceAlert`: "Booked. Steadfast says: <alert>."
  - `onBooked(shipment)` is called.
- **202:** toast "Steadfast is slow to answer; we'll finish this automatically", then `onClose()`.
- **409 `SHIPMENT_EXISTS`:**
  - `data.status "failed"`: "This order has a failed booking" plus a **Retry booking** button (switches mode).
  - Otherwise: "Already booked" plus a link "Open the order" to `/orderdetails/<orderId>`.
- **422:** `COURIER_VALIDATION_FAILED` keeps the form with the field errors. `SHIPMENT_NOT_ELIGIBLE` lists `data.reasons`.
- **502 / 503:** `courierErrorText(code)`.
  - `COURIER_RATE_LIMITED` adds "Booking resumes at hh:mm" from `data.retryAt`.
  - `COURIER_SUSPENDED` shows "Steadfast has paused bookings: <data.alert>. We'll try again automatically."
  - `COURIER_DISABLED` uses its text.
  - `RATE_LIMITED_LOCAL` shows "Too many bookings at once. Try again in a few seconds." and does **not** disable Book.
- **Settled (any outcome):** invalidate `ck.readyAll()`, `ck.byOrder(orderId)`, `["order", orderId]` and `["orders"]`.

**Test cases**
- `bookingForm.test.ts`:
  1. `initialForm` maps `delivery_type 1` to `"hub"`. A `null` payload gives the defaults.
  2. `overridesFrom` returns `{}` when nothing changed. When COD changed it returns `{codAmount: 1000, codReason: "bKash advance"}` (trimmed). A changed note alone gives `{note}`.
  3. `clientErrors`: COD `-1`, `1000001` and `"abc"` are errors. A changed COD without a reason is an error. A reason of 251 characters is an error. A note of 481 characters is an error.
- `BookOrderModal.test.tsx` (mock `courierApi`, `usePermission`, `toast`):
  4. Preview then book:
     - The modal shows the invoice, the recipient and `৳1,060`.
     - Book sends `courierApi.book(orderId, {})`.
     - The success state shows "Tracking 15BAEB8A", and Copy writes it.
     - `onBooked` is called, and the four query keys are invalidated (spy on `invalidateQueries`).
  5. Double click: two fast clicks give one `book` call.
  6. COD change:
     - Without `courier-delivery:edit` the COD is plain text (no spinbutton).
     - With it, changing to 1000 reveals a required reason. Book stays disabled until the reason is typed, then sends `{codAmount:1000, codReason}`.
  7. 202: the toast with the slow-answer copy, and `onClose` is called.
  8. 409 failed: "This order has a failed booking". Clicking **Retry booking** then Book calls `courierApi.retry(shipmentId, {})`.
  9. 409 active: "Already booked" with a link to `/orderdetails/<id>`.
  10. 422 `COURIER_VALIDATION_FAILED` with `fields {"recipient.phone": "Phone must be 11 digits"}`: the message appears in an alert under "Fix the shipping info first", and the form stays.
  11. 503 `COURIER_RATE_LIMITED` with `retryAt`: the copy plus "Booking resumes at 13:41", and Book is disabled. `RATE_LIMITED_LOCAL`: the local copy, and Book stays enabled.
  12. A preview `eligible:false` with `RETRY_EXISTING` (`retryShipmentId` prop given) shows **Retry booking**. Retry mode calls `retry` and the success state says "Booked".
  13. Accessibility:
      - The dialog has an accessible name.
      - Every input has a label.
      - The status region has `aria-live="polite"`.
      - Escape closes the modal (calls `onClose`) when nothing is pending.
      - Focus starts inside the dialog.

**TDD steps:**
1. Write both test files, then `npx vitest run src/components/courier/booking` (fails).
2. Implement and run again (green).
3. `npx tsc -b`.
4. Use the `unslop` skill on the modal (bottom sheet on mobile via `Modal`; quiet hierarchy; one accent button).

**Acceptance:**
- All cases pass.
- No COD change can be sent without a reason.
- One click is one request.
- Every API answer state has its own visible text.

**Commit:** `feat(dashboard): book-with-Steadfast modal with preview, COD change, retry and every booking answer`

## Task 13: Ready to Ship page and the two courier routes

**Goal:**
- FR-SH-1 at `/courier/ready`: search, date, status and payment filters, oldest first, 50 a page with **Load more**.
- **Book** on eligible rows, **Retry** on rows whose last booking failed, and the reason chip on the rest.
- Register `/courier/ready` and `/courier/settings`, each behind `courierV2` and its permission.

**Files**
- Create: `dashbaord/src/components/tables/CourierTable/ReadyToShipTable.tsx`
- Create: `dashbaord/src/pages/Courier/ReadyToShip.tsx` (`PageMeta`, `PageBreadcrumb pageTitle="Ready to Ship"`, `<ReadyToShipTable />`)
- Create: `dashbaord/src/components/tables/CourierTable/ReadyToShipTable.test.tsx`
- Modify: `dashbaord/src/App.tsx`:
  - `/courier/ready`: `<ProtectedRoute module="courier-delivery" action="view"><FeatureGate feature="courierV2" label="Steadfast shipping"><ReadyToShip /></FeatureGate></ProtectedRoute>`.
  - `/courier/settings`: `<ProtectedRoute module="courier-merchant" action="view"><FeatureGate feature="courierV2" label="Steadfast shipping"><CourierSettingsPage /></FeatureGate></ProtectedRoute>`.
  - Both are lazy imports, placed before the existing `/courier` route.

**Behaviour**
- **Query:** `useInfiniteQuery({ queryKey: ck.ready(q), queryFn: ({pageParam}) => courierApi.ready({...q, cursor: pageParam, limit: 50, sort: "oldest"}), getNextPageParam: (p) => p.nextCursor ?? undefined, staleTime: 15000 })`, with `q` from the filters.
- **Toolbar:**
  - Search: label "Search invoice, name or phone", debounced 300 ms with `useDebounce`.
  - Date range: the existing `OrderDateFilter` or `DatePicker` pair, sending ISO instants.
  - Status select: All bookable / Confirmed / Packaging / Courier pending.
  - Payment segmented control: All / COD / Paid (`role="radiogroup"`).
  - Refresh button: `aria-label="Refresh"`.
- **Table** (≥ 768 px), with `colgroup` widths: Invoice (mono) · Customer · Phone · Address (truncated, full text in `title`) · COD (`taka`, `৳` rounded; "—" when null) · Items · Action.
  - The action is a `size-10` button. "Book" opens `BookOrderModal`. "Retry" opens it with `retryShipmentId` and shows when `retryShipmentId`.
  - An ineligible row without a retry shows a warning chip with the first reason's message and the field message, e.g. "Phone must be 11 digits". Its action is a "View order" link.
  - Book and Retry are hidden without `courier-delivery:add`.
  - Rows are keyboard reachable, and Enter on the invoice opens `/orderdetails/:id`.
- **Mobile** (< 768 px): `MobileCardList` cards with the same fields and the action at the bottom right.
- **States:**
  - Loading: 6 skeleton rows (`aria-busy`).
  - Empty, no filters: `ListEmptyState title="No orders ready" hint="Confirm orders first; they appear here when they can be booked."`.
  - Empty with filters: the same component with `onClearSearch`.
  - Error: the message plus **Try again**.
  - Load more: "Loading…" while fetching; hidden when there is no next cursor.
- After `onBooked`: the row disappears through the modal's invalidation. **Print sticker** opens `OrderStickerModal` (existing).
- **Live updates:** handled by `useCourierSocket` (Task 9); nothing extra here.

**Test cases** (`ReadyToShipTable.test.tsx`; mock `courierApi`, `usePermission`, `useIsMobile`)
1. The first page renders rows in order and calls `ready` with `{limit:50, sort:"oldest"}`. **Load more** calls it again with `cursor` and appends. The button is gone when `nextCursor` is null.
2. Typing "rahim" calls `ready` once with `q:"rahim"` after the debounce (fake timers), not on every key.
3. Status, payment and date changes each refetch with the matching params.
4. Row states:
   - An eligible row shows **Book**. Clicking it opens the modal with that order (the modal is mocked; assert the props).
   - A `retryShipmentId` row shows **Retry**, not Book, and opens the modal with `retryShipmentId`.
   - An `INVALID_FIELDS` row shows "Phone must be 11 digits" and no Book button.
5. Without `courier-delivery:add` there are no Book or Retry buttons, and the rows still render.
6. The empty state shows "No orders ready". The filtered empty state offers clearing the search. The error state shows **Try again**, and clicking it refetches.
7. Mobile renders cards with the same actions.
8. Accessibility: the search, status and payment controls have accessible names, the Refresh icon button has an `aria-label`, and the table has column headers.
9. Routes: rendering `App` routes is heavy, so cover them with a small render of the route elements for `/courier/ready`:
   - `features.courierV2 false` shows the FeatureGate "Steadfast shipping is not configured" text.
   - `true` with `courier-delivery:view` renders the page heading.
   - No permission renders the 403 view of `ProtectedRoute`.
   - Put this case in the same test file using `MemoryRouter`.

**TDD steps:**
1. Write the test, then `npx vitest run src/components/tables/CourierTable/ReadyToShipTable.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run` (whole dashboard).
4. Use the `unslop` skill on the page (table density like `OrderTable`, row action buttons `size-10 !rounded`, consistent spacing, no emoji).

**Acceptance:**
- All cases pass.
- A failed-last-shipment order shows Retry, never Book.
- No route is reachable without `courierV2` and its permission.

**Commit:** `feat(dashboard): Ready to Ship page with filters, Book and Retry, behind courierV2`

## Task 14: OrderView `ShipmentPanel`

**Goal:** dashboard-requirements screen 14, frontend-design §6:
- For `courierV2` stores, the Delivery section of `OrderView` gets a **Shipment** panel (H11) in place of the three Courier fields.
- It shows status, consignment id, tracking code (with Copy and the Steadfast link), COD, delivery charge, last update, the error or service alert, and **Book** / **Retry** through `BookOrderModal`.

**Files**
- Create: `dashbaord/src/components/courier/ShipmentPanel.tsx`
- Create: `dashbaord/src/components/courier/ShipmentPanel.test.tsx`
- Modify: `dashbaord/src/pages/Order/OrderView.tsx`:
  - `const courierV2 = useFeature("courierV2")`.
  - When true, the Delivery `Section` keeps Option and Charge and renders `<ShipmentPanel orderId={order._id} invoiceId={order.invoiceId} orderStatus={order.orderStatus} onPrintSticker={() => setStickerOpen(true)} />` instead of the three Courier `Field`s.
  - When false, nothing changes.

**Behaviour** (`ShipmentPanel`)
- **Query:** `useQuery({ queryKey: ck.byOrder(orderId), queryFn: () => courierApi.byOrder(orderId), staleTime: 15000 })`. `latest = items[0]`.
- **Loading:** a 3-line skeleton. **Error:** "Could not load the shipment." with **Try again**.
- **No shipment, or latest `cancelled`:**
  - "Not booked with Steadfast yet."
  - A **Book with Steadfast** button when `usePermission("courier-delivery","add")` and `orderStatus` is one of Confirmed / Packaging / CourierPending.
  - Otherwise the hint "Confirm the order to book it."
- **With a shipment:**
  - The status pill: `shipmentStatusMeta(status)`, with `providerStatusLabel` as secondary text when `providerStatus` is set.
  - Consignment id (mono) and tracking code (mono), with a **Copy** button (`aria-label="Copy tracking code"`, announces "Copied") and a link "Open in Steadfast" to `trackingUrl` (`target="_blank" rel="noopener noreferrer"`, only when set).
  - COD (`taka`, rounded, Q8), and delivery charge when not null.
  - "Last update <relative>" (title = absolute) from `lastSyncedAt`.
  - `unknown_booking`: "Checking with Steadfast. This finishes by itself." When `error.message` is set (the stalled case), it is shown as a warning `Alert`.
  - `failed`: `error.message` in a danger `Alert`, plus **Retry** when `actions.canRetry`.
  - `serviceAlert`: "Steadfast says: <message>".
  - **Print sticker** button when `trackingCode` is set.
- The whole panel body sits in an `aria-live="polite"` region, so a socket-driven status change is announced.
- `BookOrderModal` is opened from here, with `retryShipmentId` when retrying. `onBooked` → `refetch()`.

**Test cases** (`ShipmentPanel.test.tsx`)
1. No shipment, Confirmed order, `add` permission: "Not booked with Steadfast yet" and **Book with Steadfast**, which opens the modal (mocked) with the order id. Without `add`: no button. A `Pending` order: the hint and no button.
2. Booked: the pill "Booked", the consignment `1424107`, tracking `15BAEB8A`, Copy writes it (clipboard mock), the "Open in Steadfast" link has `rel="noopener noreferrer"`, and COD `৳1,060`.
3. `unknown_booking` with the stalled error: the "Checking with Steadfast" text plus the stalled message in an alert.
4. `failed` with `actions.canRetry true`: the error message plus **Retry**, which opens the modal with `retryShipmentId`. `canRetry false`: no Retry.
5. Latest `cancelled`: Book is offered again.
6. Loading skeleton (`aria-busy`). The error state's **Try again** refetches.
7. A socket-style cache update (`setQueryData(ck.byOrder(id), …status "booked"…)`) changes the rendered status, and the live region holds the new text.
8. `OrderView` (render with a mocked order query): with `courierV2 false`, the old "Courier" and "Tracking ID" fields render and `ShipmentPanel` does not. With `true`, the panel renders and the old fields do not. Put this case in this file by rendering `OrderView` with mocked hooks.

**TDD steps:**
1. Write the test, then `npx vitest run src/components/courier/ShipmentPanel.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/pages/Order src/components/courier` (green).
4. Use the `unslop` skill on the panel (fits the existing `Section` / `Field` look, mono ids, one action row).

**Acceptance:**
- All cases pass.
- Flag-off stores see the old Delivery section byte-for-byte (case 8).
- No timeline yet (Rulings).

**Commit:** `feat(dashboard): shipment panel on the order page with book, retry, tracking and live status`

## Task 15: OrderTable "Book with Steadfast" row action and the sticker's tracking code

**Goal:**
- From the order list, a `courierV2` store books an order without leaving the page.
- FR-SH-9: the sticker shows the Steadfast tracking code and consignment id, plus a barcode of the tracking code.

**Files**
- Modify: `dashbaord/src/components/tables/OrderTable/OrderTable.tsx`:
  - The row `OptionsMenu` gets "Book with Steadfast" (`TbTruckDelivery` icon) when `useFeature("courierV2") && usePermission("courier-delivery","add") && ["Confirmed","Packaging","CourierPending"].includes(order.orderStatus) && !order.courier?.trackingId`.
  - It gets "View shipment" (navigates to `/orderdetails/:id`) when `useFeature("courierV2") && order.courier?.shipmentId`.
  - One `BookOrderModal` per table (state `bookingOrder`). `onPrintSticker` opens the existing sticker modal.
- Modify: `dashbaord/src/components/tables/OrderTable/OrderStickerModal.tsx`:
  - Under the existing content, when `courierV2 && order.courier?.name === "steadfast" && order.courier?.trackingId`, add a "Steadfast" block: "Tracking <code>" and "Consignment <id>" when `consignmentId` is set.
  - A second `<svg>` barcode of the tracking code via `renderBarcodeToSvg(ref, trackingId, {height: 48, displayValue: true})`.
  - The block has `aria-label="Steadfast tracking"`.
- Modify: `dashbaord/src/components/tables/OrderTable/OrderTable.test.tsx`
- Modify: `dashbaord/src/components/tables/OrderTable/OrderStickerModal.test.tsx`

**Test cases**
- `OrderTable.test.tsx`:
  1. With `courierV2 true` and `add`: a Confirmed row's menu has "Book with Steadfast". Choosing it opens `BookOrderModal` (mocked) with the order id and invoice.
  2. A `Pending` row, a row with `courier.trackingId`, a user without `add`, and `courierV2 false` each have no "Book with Steadfast". With `courierV2 false` the menu items equal today's list exactly.
  3. A row with `courier.shipmentId` shows "View shipment", which navigates to `/orderdetails/<id>`.
  4. Keyboard: the menu opens with Enter, the new item is reachable with arrow keys and activates with Enter (existing `OptionsMenu` behaviour).
- `OrderStickerModal.test.tsx`:
  5. `courierV2 true` with `courier {name:"steadfast", trackingId:"15BAEB8A", consignmentId:"1424107"}`: shows "Tracking 15BAEB8A" and "Consignment 1424107", and `renderBarcodeToSvg` is called twice (invoice, then tracking code).
  6. `courierV2 false`, or no `trackingId`, or `courier.name "pathao"`: no Steadfast block and one barcode call (today's behaviour).

**TDD steps:**
1. Write the cases, then `npx vitest run src/components/tables/OrderTable` (new cases fail).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run` (whole dashboard).
4. Use the `unslop` skill on the sticker block (it must still print at 100×150 mm; check with the existing print preview).

**Acceptance:**
- All cases pass.
- Flag-off stores see an unchanged menu and sticker.
- The sticker barcode is drawn in the browser (no third party).

**Commit:** `feat(dashboard): book with Steadfast from the order list; sticker shows the tracking code and consignment`

## Task 16: OpenAPI, env sample, coverage gates and the Sprint 3 gate

**Goal:** Document the changed routes, record the new env vars, lock coverage on the new async code, and prove the sprint is green end to end against the baselines. Code fixes for failures go back into the task that owns them.

**Files**
- Modify: `backend/tests/scripts/generateInventory.js` (OVERRIDES below)
- Regenerate: `backend/docs/openapi.yaml`, `backend/tests/TEST_INVENTORY.md` (`npm run test:inventory`)
- Modify: `backend/.env.sample` (append to the `# Courier (Steadfast)` block)
- Modify: `backend/jest.config.js` (per-file `coverageThreshold` entries)

**OVERRIDES to add or change**

| Key | summary | body / query | successResponses | extraResponses |
|---|---|---|---|---|
| `GET /shipments/ready` | Orders that can be booked with Steadfast, with the reason a row can't (cursor) | query `cursor`, `limit` (1–100), `q` (≤ 100), `from`, `to` (date-time), `status` (enum), `payment` (`cod`\|`paid`), `sort` (`newest`\|`oldest`) | — | — |
| `POST /courier/steadfast-create-order` | Deprecated: books one order through the shipment service (same answer as POST /shipments) | body `{ type: object, required: [orderId], properties: { orderId: { type: string }, merchantId: {} } }`, `deprecated: true` | `202` | `409`, `422`, `502`, `503` |
| `POST /courier/steadfast-bulk-create-orders` | Deprecated: books up to 100 orders one by one through the shipment service | body `{ type: object, required: [orderIds], properties: { orderIds: { type: array, maxItems: 100, items: { type: string } }, merchantId: {} } }`, `deprecated: true` | — | — |

If the generator has no `deprecated` support, add it the same way Sprint 2 added `successResponses`: an override key emitted as `deprecated: true` on the operation.

**`.env.sample` lines** (commented, defaults):
- `COURIER_WORKER_CONCURRENCY=5`
- `COURIER_RECONCILE_SWEEP_CRON=*/5 * * * *`
- `COURIER_LEGACY_PROXY=true`, with the comment "false = the legacy SteadFastCourier books directly again (rollback only; brings BUG-073 back)".
- Update the `COURIER_STEADFAST_RPM_PER_KEY` comment to "enforced per key across all processes (Redis token bucket)".

**Coverage thresholds** (under a comment `// Courier (Sprint 3): queue, worker, events, rate limit, cron`)
```js
"./src/service/couriers/courierRateLimiter.js": { lines: 95, branches: 90 },
"./src/service/couriers/courierEvents.js": { lines: 95, branches: 85 },
"./src/queues/courier.queue.js": { lines: 95, branches: 85 },
"./src/workers/courier.worker.js": { lines: 90, branches: 85 },     // the require.main boot block is not run by tests
"./src/jobs/cronLock.js": { lines: 100, branches: 100 },
"./src/jobs/courierReconcileSweep.job.js": { lines: 95, branches: 85 },
"./src/middleware/courierLegacyProxy.middleware.js": { lines: 95, branches: 90 },
```

**Steps**
1. Edit the generator, then run `npm run test:inventory` (from `backend/`).
   - Run `npx jest tests/contract`: `openapi.test.js`, `routeMatrix.test.js` and `envelope.test.js` are green.
   - Spot-check `docs/openapi.yaml`: `deprecated: true` and a `"202"` on the legacy create, and the H1 query params.
2. `git status`: only this sprint's files are changed, plus untracked `plan/`, `courier-api-report.md` and the storefront WIP files that were already modified at the start (unstaged, untouched). `git log --oneline -16` shows Tasks 1–15 on `developement`.
3. Backend `npm test` (from `backend/`; `--maxWorkers=2` if the in-memory replica set starves).
   - Compare failing suites with `.superpowers/sdd/sprint-02-tasks/baseline-backend.txt` (10 suites at 7ee7a61; 9 suites / 23 tests at the Sprint 2 gate).
   - **Gate:** no failing suite that is not in the baseline. `courier.test.js` must now **pass** (its BUG-073 case is no longer `test.failing`).
   - Any other failure outside courier code is proven pre-existing by re-running it at `ed821fc` (read-only `git worktree`) and listed separately.
4. `npm run test:coverage`: the global thresholds and the Sprint 1, 2 and 3 courier thresholds pass. If a file is under, add tests in its own test file (no `istanbul ignore`, no lowering).
5. Scans:
   - `grep -rn "require(\"axios\")" backend/src/service/couriers` lists only `steadfastClient.js` and the legacy `SteadFastCourier.js` / `PathaoCourier.js` / `PathaoAuth.js`.
   - `grep -rln "models/" backend/src/service/couriers/providers` is empty.
   - `grep -rn "jobId: \`reconcile:" backend/src` is empty (no `:` job ids).
   - `grep -rn "emitToTenant" backend/src/workers/courier.worker.js` is empty (the worker publishes, never emits).
   - `grep -rn "orderStatus = \`COURIER_" backend/src` only matches `SteadFastCourier.js` (rollback path).
6. Dashboard (from `dashbaord/`): `npx tsc -b` (clean) and `npm test` (`vitest run`). Compare with `.superpowers/sdd/sprint-03-tasks/baseline-dashboard.txt`: no new failing file, and every new or changed test file in Tasks 9–15 passes.
7. Worker smoke (no booking, no Steadfast call): run `npm run worker:courier` once against local Mongo and Redis, confirm it logs `✅ Courier Worker ready`, stop it with Ctrl-C (graceful shutdown line), and note the result.
8. Hand-off report:
   - A table of suite → passed, failed, skipped, duration (backend and dashboard).
   - New tests per file, and coverage for each Sprint 3 file.
   - The acceptance mapping:
     - FR-CM-1 → Tasks 10 and 13 route cases.
     - FR-CM-5 → partial (Deferred).
     - FR-CM-6 → Task 7 cases 1–2 and Task 11 case 5.
     - FR-CM-7 → Task 11 cases 2–4 and Task 4 case 8.
     - FR-SH-1 → Task 6 and Task 13.
     - FR-SH-2 → Task 12 cases 4–6.
     - FR-SH-9 → Task 15 case 5.
     - FR-TR-6 (booking events) → Task 2 case 9, Task 4 cases 1–2 and Task 9 case 4.
     - FR-MG-2 → Task 8.
     - Reconcile job → Task 3 cases 5–9 and Task 5 case 4.

**Acceptance:**
- All suites are green apart from proven pre-existing failures.
- The OpenAPI documents the changed routes.
- The coverage gates are met.
- `tsc` is clean.
- BUG-073 is struck and its tests pass.

**Commit:** `docs(openapi): ready-list filters and deprecated legacy Steadfast routes; courier env sample and Sprint 3 coverage gates`

## Deferred

| Item | Why deferred | Target |
|---|---|---|
| Webhook panel (FR-CM-5: callback URL, token, setup steps), S4 token route, webhook route rewrite | Owner decision 2026-12-22: webhooks deferred | Webhook sprint (Sprint 5) |
| `courier:batch-progress`, H4–H6, bulk selection / `BulkBookBar` / `BulkProgressModal`; legacy bulk proxy switching to H4 | Bulk is Sprint 4 | Sprint 4 |
| Shipments list (H7/H8), shipment detail, `TrackingTimeline`, Needs Attention (incl. a "Check again" that calls `reconcile(id, {force:true})` for stalled shipments), courier status column on OrderTable | Sprint 4 UI | Sprint 4 |
| `CourierAuthBanner` on every courier page (F8 banners) | Only two courier pages exist; Settings shows the health badge and the modal shows the error copy | Sprint 4 (with the Shipments pages) |
| `sync`, `tracking`, `returns-sync`, `payouts-sync` jobs, poll scheduler, nightly job | Sync / finance sprint | Sprint 5 |
| `autoUpdateOrderStatus` seller-editable + its mapping explanation | Q3 off; first read by sync | Sprint 5 |
| Push of provider-wide suspension changes (`courier:integration-status` for every tenant) | Needs a cross-tenant fan-out; the dashboard refetches settings meanwhile | Sprint 5 |
| Cron lock for non-courier crons (`reconcilePayments`, `purgeAuditLogs`, `cleanTempFiles`) | Outside the courier scope; behaviour change for other teams | Separate hardening ticket (Sprint 6) |
| Probe: a `ping` failing without an auth error still uses one probe of the budget each run (Sprint 2 minor) | Harmless (3 probes per 10 min) | Sprint 6 hardening |
| Two tenants sharing one Steadfast key (R7 key-hash uniqueness check at save) | Still no live tenants on v2; needs a cross-tenant settings read | Sprint 4 |
| Old dashboard routes redirect (`/create-courier-delivery` etc.) and legacy component deletion | GA / retirement stages | Sprint 6 |
| Migration 022 (legacy shipments backfill), 023 (permission grants) | Q14 unanswered; GA plan | Sprints 4–5 |
| Block order delete while an active shipment exists (R16) | Touches the order controller | Sprint 4 |

## Non-code items (owner / ops follow-ups; not blocking)

| Item | Owner |
|---|---|
| **Dokploy: new service `worker:courier`** (same image, command `npm run worker:courier`, env from `03-credentials/environment-variables.example` incl. `REDIS_URL`, `DATABASE_URL`, `COURIER_WORKER_CONCURRENCY`). Deploy it **with or before** the API release that contains Task 8 (the legacy proxy creates Shipments and reconcile jobs for every store) | DevOps |
| Before the release: list tenants that have a Steadfast `Merchant` document but no Courier Settings keys (read-only query) and ask them to connect in Courier Settings; after Task 8 their legacy bookings answer `COURIER_NOT_CONFIGURED` | Platform operator |
| Turn `courierV2` on for the internal UAT tenant only, after API + `worker:courier` are deployed; keep `bookingEnabled` off except for controlled tests (Q1) | Platform operator |
| **UAT script steps 1–3** (record the demo for the DoD): 1. connect keys and Test in Courier Settings (expect Connected / KYC copy); 2. set booking defaults and see them in the Book modal preview; 3. book one order from Ready to Ship, see the tracking code, print the sticker, open the order's Shipment panel | QA + PO |
| **Real `create_order` on the test account (Q1)** — only after KYC approval (R18): one booking; capture the single-create duplicate-invoice response (U7) by re-sending the same invoice once; confirm `status_by_invoice` returns the consignment (reconcile adopt path). Save the redacted bodies as new fixtures in a follow-up commit | Owner / BE |
| Watch after enabling: `unknown_booking` count, `stalled` count (`reconcile.lastResult`), courier queue depth (`bull-production:courier`), 429 lock-outs, `[Courier:rl] redis unavailable` lines | DevOps |
| Rehearse the rollback: `COURIER_LEGACY_PROXY=false` and `courierV2` off on a copy of UAT | DevOps |
| Q13 / Q14 (callback host, which account the live keys belong to) still gate real tests and the 022 backfill | Owner |

### Critical Files for Implementation
- /home/desktop/Desktop/velor/backend/src/service/couriers/shipment.service.js (enqueue, publish, stop rule, H1)
- /home/desktop/Desktop/velor/backend/src/queues/courier.queue.js and /home/desktop/Desktop/velor/backend/src/workers/courier.worker.js (new; pattern: src/queues/sms.queue.js, src/workers/sms.worker.js, src/tenancy/queue.js)
- /home/desktop/Desktop/velor/backend/src/service/couriers/courierEvents.js (new; pattern: settings.service.js `startSettingsInvalidationListener`; emits through src/socket/socket.js `emitToTenant`)
- /home/desktop/Desktop/velor/backend/src/service/couriers/courierRateLimiter.js (stub replaced; called from providers/steadfast/steadfastClient.js line 106)
- /home/desktop/Desktop/velor/backend/src/routes/api/courier.api.js and /home/desktop/Desktop/velor/backend/BUGS_FOUND.md (legacy proxy, BUG-073)
- /home/desktop/Desktop/velor/dashbaord/src/components/courier/ (api.ts, queryKeys.ts, hooks/useCourierSocket.tsx, booking/BookOrderModal.tsx, ShipmentPanel.tsx, SteadfastSettings.tsx)
- /home/desktop/Desktop/velor/dashbaord/src/layout/sidebarNav.tsx and /home/desktop/Desktop/velor/dashbaord/src/App.tsx (gating on `features.courierV2`)
