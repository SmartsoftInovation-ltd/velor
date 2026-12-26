# Sprint 02 — Database and backend core: models, settings, single booking API with reconcile (implementation tasks)

> Spec: [../08-sprints/sprint-02.md](../08-sprints/sprint-02.md), [../08-sprints/sprint-overview.md](../08-sprints/sprint-overview.md), [../05-architecture/database-design.md](../05-architecture/database-design.md) (§3 changes, §4 entities, §5 isolation, §7 migrations), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) (§3 ShipmentService, §4 routes, §5 validation, §9 errors), [../05-architecture/proposed-architecture.md](../05-architecture/proposed-architecture.md) (§4 state machine, §6 idempotency, §7 transactions), [../05-architecture/data-flow.md](../05-architecture/data-flow.md) (§1 single booking, §5 retry), [../05-architecture/security-design.md](../05-architecture/security-design.md), [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) (H1, H2, H3, H9, H10, H11, H13, S1–S3), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (FR-CM-2/3/4, FR-SH-2/3/4/7/8), [../04-api-guide/business-rules/field-validation.md](../04-api-guide/business-rules/field-validation.md#eligibility-rules-app), [../07-implementation-plan/migration-strategy.md](../07-implementation-plan/migration-strategy.md), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md) (§2 required scenarios), [../07-implementation-plan/coding-guidelines.md](../07-implementation-plan/coding-guidelines.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (ADR-001, 003, 006, 007, 009, 016), [sprint-01-tasks.md](sprint-01-tasks.md) (Sprint 1 modules this sprint builds on). Owner decisions taken on 2026-12-22:
> - Q2: sellers enter their own keys. This shipped in Sprint 0.
> - Q12: keys are stored as plain text.
> - Webhooks are deferred.
> - Q3: automatic order status is off.
> - Q4: stock-in needs a manual confirm.
> - Q8: COD is sent as-is with 2 decimals and shown rounded.
>
> Rulings made for this sprint (open points closed here so work is not blocked):
> - **Ruling: rollout flag `courierV2` (ADR-009) is a platform-only boolean in the `steadfast` settings section, default `false`.** Every `/shipments` route answers **404** (`"Not found"`, no code) while it is off. Why: one settings framework already holds per-tenant courier config, the flag must be invisible to sellers (not `ownerEditable`), and a 404 keeps the route matrix's "never 5xx / not 401/403" checks true for tenants without the feature.
> - **Ruling: the new booking-default fields are platform-only in Sprint 2.** None is `ownerEditable`, so the seller's Courier Settings form (`SteadfastSettings.tsx`) is unchanged. Why: the sprint must merge no UI change; Sprint 3 flips `defaultNote`, `defaultDeliveryType` and `bookableFrom` to `ownerEditable` together with the Settings page. `webhookTokenPrevious` / `webhookTokenRotatedAt` are not added (webhooks deferred).
> - **Ruling: S1–S3 stay at the Sprint 0 paths `/courier/settings/:courier[/test]`**, not `/courier-settings/steadfast`. Why: they shipped and the dashboard calls them; S1/S3 grow additively. **S4 (webhook token) is deferred** with webhooks: a token nothing verifies is useless, and `webhookToken` stays platform-only.
> - **Ruling: `getCourierConfig("steadfast")` keeps its legacy merchant shape**; a new `getCourierContext("steadfast")` returns the native shape. Why: `SteadFastCourier.js` and `tests/integration/integrationConfig.test.js` depend on the old keys until the legacy code is retired (Sprint 6).
> - **Ruling: booking never changes `orderStatus` in Sprint 2.** `finalizeBooked` writes only `Order.courier.*`. `autoUpdateOrderStatus` is stored (default `false`, Q3) and first read by the sync service (Sprint 5). Why: Q3 is off, and the order-status extraction ships with zero new callers, so the refactor stays a pure no-behaviour-change step (R11).
> - **Ruling: invoice = the order's `invoiceId` with every character outside `[A-Za-z0-9_-]` replaced by `-`, plus `-R<n>` for a rebook after a cancel.** No tenant short code. Why: each tenant books on its own Steadfast account (A1, Q2), so uniqueness is per account already, and the Sprint 1 fixtures use the bare invoice.
> - **Ruling: an order whose latest shipment is `failed` is not booked again through `POST /shipments`.** It answers 409 `SHIPMENT_EXISTS` with `data.status:"failed"`; staff use `POST /shipments/:id/retry`, which reuses the **same document and invoice**. Why: the unique `(tenantId, provider, invoice)` index forbids a second document with that invoice, and ADR-003 requires the same invoice on every retry.
> - **Ruling: COD = `order.finalAmount` (legacy parity, A5); `paidAmount` is 0** (Order has no paid-advance field). `total_lot` = the sum of line quantities (matches the S4 fixture). A COD override needs `codReason` and `courier-delivery:edit`.
> - **Ruling: a pre-flight stop (integration state `failed` / `restricted` / lock-out, kill switch, `bookingEnabled:false`) creates no Shipment.** A Steadfast-side 401/403/429/suspension during the call marks the Shipment `failed` (data-flow §1).
> - **Ruling: the real Redis token-bucket rate limiter moves to Sprint 3** (with the worker and polling). Why: Sprint 2 makes at most one Steadfast call per staff click behind the 409 lock and the 5-per-10-min test limiter, far below 800 rpm; the stub already sits in the call path.
> - **Ruling: the provider-probe job ships now** (the Sprint 1 rule: same sprint as the first wiring), as a node-cron job in the API process with its own `SET NX EX` lock. The shared cron-lock helper still comes in Sprint 3.
> - **Ruling: reconcile is a direct service call in Sprint 2** (no queue; tests call it). The `reconcile` job with 1/2/5/10-minute delays is Sprint 3. Max tries `COURIER_RECONCILE_MAX_TRIES` (default 4).
> - **Ruling: an adopted shipment (found by reconcile) has `trackingCode` and `trackingLink` null.** `status_by_invoice` and `trackings_by_invoice` return neither; sync fills them in Sprint 5. A lookup that finds the invoice but no consignment id leaves the shipment `unknown_booking`.
> - **Ruling: BUG-073 gets a new passing test against `POST /shipments`; the legacy `test.failing` in `courier.test.js` stays as it is, and the BUGS_FOUND row is annotated, not struck.** Why: the legacy route the dashboard still calls keeps the bug until Sprint 3 proxies it (FR-MG-2); striking it now would claim a fix users don't have.
> - **Ruling: courier errors carry their `data` to the client in every environment.** The production error handler today drops `error.data`, so `retryAt`, `fields` and `shipmentId` would never arrive. It now sends `data` when `error.code` is a string and `error.data` is a plain object. Only courier code sets `data` (checked: `grep -rn "\.data = " src`).

## Global Constraints

- **Branch `developement`.** Never push, and never touch `main`. Commit only your own task's files. Never commit `plan/` or `courier-api-report.md`.
- **Precondition.** Sprint 1 is committed (`git log --oneline` shows `ba14495 test(courier): add coverage gates for Steadfast pure modules` or later) and `git status` is clean apart from `plan/` and `courier-api-report.md`. Otherwise stop and report.
- **Nothing user-visible.** No file under `dashbaord/` changes in this sprint. `SteadFastCourier.js`, `PathaoCourier.js`, `BaseCourier.js`, `courier.controller.js` and the legacy `/courier/steadfast-*` and `/courier/pathao-*` routes stay unchanged. All `/shipments` routes sit behind `courierV2` (404 when off).
- **Multi-tenancy.**
  - Every new model applies `tenantPlugin`, declares its indexes with `schema.index(...)` **before** `schema.plugin(tenantPlugin)` (the plugin rewrites indexes when applied), and uses `partialFilterExpression`, never `sparse`.
  - TTL indexes stay unscoped (the plugin leaves them alone).
  - Tenant code reads and writes only inside the request's tenant context. Cross-tenant discovery (the probe job) uses `runAsPlatform` only to find a tenant, then `runForTenant`.
  - `providers/**` still has no Mongo access: Mongo writes triggered by the client go through injected callbacks (`onAccountEvent`, `onCall`).
- **Secrets.** All Sprint 1 rules stay. In addition:
  - `CourierApiLog.request` / `response` go through `courierLog.redact` and never hold a header.
  - DTOs are built field by field.
  - `GET /courier/settings/:courier` never returns a secret value.
  - Audit entries hold field names, not values.
  - Every thrown error has a fixed message. Steadfast's own text may appear only as `data.fields` or `error.message` that came from Steadfast's body, never from our request.
- **Idempotency (ADR-003).**
  - The lock is the unique partial index `(tenantId, order)` where `active:true`, inserted **before** any Steadfast call. E11000 → 409 `SHIPMENT_EXISTS`.
  - The same invoice is used on every retry and reconcile of a shipment document.
  - A write is never re-sent without a `findByInvoice` first.
  - `finalizeBooked` is conditional on `status ∈ {booking, unknown_booking}`, so a double finalize is a no-op.
- **Statuses.**
  - Shipment status values are `SHIPMENT_STATUSES` from `providers/CourierProvider.js`.
  - `active` is `false` only for `failed` and `cancelled`. Every update that sets `status` sets `active` in the same `$set`.
  - Steadfast strings go through `provider.mapStatus`. `_approval_pending` is never final (ADR-016).
- **Error codes** (`new customError(message, statusCode, code)` from `src/lib/CustomError.js`).
  - Reused from Sprint 1: `COURIER_NOT_CONFIGURED` (422), `COURIER_VALIDATION_FAILED` (422), `COURIER_AUTH_FAILED` (502), `COURIER_ACCOUNT_RESTRICTED` (502), `COURIER_RATE_LIMITED` (503, `data.retryAt`), `COURIER_SUSPENDED` (503, `data.alert`), `COURIER_UNAVAILABLE` (502), `ACTION_NOT_SUPPORTED` (422), `COURIER_UNKNOWN_PROVIDER` (422), `RATE_LIMITED_LOCAL` (503).
  - New in this sprint (backend-design §9): `SHIPMENT_EXISTS` (409, `data:{shipmentId, status}`), `SHIPMENT_NOT_ELIGIBLE` (422, `data:{reasons:[{code, message}]}`), `COURIER_DISABLED` (503).
  - Internal only, never sent to the client: `COURIER_DUPLICATE_INVOICE`, `COURIER_NOT_FOUND`, `FINALIZE_FAILED` (stored on `shipment.error`).
  - Joi validation errors stay **400** (existing `validate` middleware). Steadfast-limit failures are 422 `COURIER_VALIDATION_FAILED`.
- **Permissions (ADR-012, existing slugs):**
  - `courier-delivery:view` for H1, H9 and H10.
  - `courier-delivery:add` for H2, H3 and H13. A COD override additionally needs `courier-delivery:edit`.
  - `order:view` for H11.
  - `courier-merchant:view|edit` for S1–S3 (unchanged).
  - Route chain: `authGuard, authorize(slug, action), validate(schema[, "params"|"query"]), requireCourierV2, controller`.
- **Env (all optional, defaults in code).**
  - `COURIER_STEADFAST_ENABLED` (`"false"` = kill switch → 503 `COURIER_DISABLED`).
  - `COURIER_RECONCILE_MAX_TRIES` (4), `COURIER_LOG_RETENTION_DAYS` (30) and `COURIER_PROBE_CRON` (`*/10 * * * *`; `off` disables it).
  - The existing `COURIER_HTTP_*_TIMEOUT_MS` and `COURIER_STEADFAST_LOCKOUT_PAUSE_MIN`.
- **No new npm dependencies** (ADR-008). Use mongoose, joi, node-cron, axios (via the client only), nock and jest.
- **No real Steadfast calls.**
  - Integration tests use `nock` against `TEST_BASE_URL` from `tests/fixtures/steadfast` (host `https://steadfast.test.example`, path prefix `/api/v1`), saved as the tenant's `baseUrl`. Use the fixture bodies, never inline copies.
  - Call `nock.disableNetConnect(); nock.enableNetConnect(/127\.0\.0\.1|localhost/)` in `beforeAll`, `nock.cleanAll()` in `afterEach` and `nock.enableNetConnect()` in `afterAll`.
- **TDD is required in every task.** Write the failing test, run it and see it fail for the expected reason, implement, then run it green. Then run the other suites the task names.
- **Test commands** (from `backend/`):
  - `npx jest <file>` runs one file. `npm test` runs everything (globalSetup starts the in-memory replica set and the private test Redis).
  - Integration tests use `useIntegrationApp()` from `tests/setup/integration.js` (strict tenancy, real Redis, per-file DB), `api(ctx.server, {token, tenant})` from `tests/helpers/api.js`, `createUserIn` / `tokenFor` from `tests/helpers/auth.js` (`grants: {"courier-delivery": ["view","add"]}` for non-owners) and `tenantFactory` from `tests/factories`.
  - Model-only tests use `connectTestDb` / `clearTestDb` / `disconnectTestDb` from `tests/helpers/db.js` and `await Model.init()` in `beforeAll` so unique indexes exist.
  - Settings in tests: `settings.updateSection(tenant._id, "steadfast", {...})`, then `settings.clearSettingsCache()`.
- **Fixture order** used by integration tests ("the fixture order"), created with `runForTenant(tenant._id, () => Order.create(...))`:
  ```js
  { items: [{ name: "T-Shirt", quantity: 2, size: "L" }], totalAmount: 1000, finalAmount: 1060, paymentMethod: "cod",
    orderStatus: "Confirmed", invoiceId: "SL-1A2B3C4D",
    shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209", note: "Call before delivery" } }
  ```
  With default settings its Steadfast payload equals `loadFixture("create_order.request").body` exactly. Tasks 9–12 rely on this.
- **Code style.** CommonJS, 2-space indent, double quotes, `asynchandeler` + `apiResponse.sendSuccess` in controllers, `statusCodes.X` constants. Comments explain *why*.
- **Commits.** Every commit message ends with the Co-Authored-By line given in your dispatch.

## Task 1: Shipment and ShipmentEvent models, with the transaction + tenantPlugin spike (R8)

**Goal:** Add the two core tenant-scoped models with every index from database-design §4.1–4.2. On day 1, prove that a Mongo transaction inside a tenant context stamps and scopes correctly (risk R8), and that the unique partial index is a working double-booking lock.

**Files**
- Create: `backend/src/models/shipment.model.js`
- Create: `backend/src/models/shipmentEvent.model.js`
- Test: `backend/tests/integration/shipmentModels.test.js`

**Public interface: `shipment.model.js`**
```js
const { SHIPMENT_STATUSES } = require("../service/couriers/providers/CourierProvider");
const INACTIVE_STATUSES = ["failed", "cancelled"];
isActiveStatus(status) → !INACTIVE_STATUSES.includes(status)
// Schema (timestamps: true). Sub-objects are { _id: false } and default null unless stated.
order:        ObjectId ref "Order", required
provider:     String enum ["steadfast"], required
invoice:      String, required, maxlength 100
attempt:      Number, required, default 1, min 1          // 1, 2… a rebook after a Steadfast-side cancel (-R<attempt-1>)
status:       String enum SHIPMENT_STATUSES, required, default "booking"
active:       Boolean, required, default true
providerStatus, consignmentId, trackingCode, trackingLink: String, default null
recipient:    { name: String req, phone: String req, altPhone: String|null, email: String|null, address: String req }   // as sent (normalised)
codAmount:    Number, required, min 0, max 1000000
codOverride:  { original: Number, reason: String maxlength 250, by: ObjectId ref "User" }
note:         String maxlength 480, default null;  itemDescription: String maxlength 255, default null;  totalLot: Number, default null
deliveryType: String enum ["home","hub"], required, default "home"
deliveryCharge, codCollected: Number, default null
payout:       { payoutId: ObjectId ref "CourierPayout", paymentId: String, paidAt: Date }
cancelRequest:          { at: Date, by: ObjectId ref "User", reason: String }
providerCancelRequest:  { externalId, reasonId, reason, note, verifyStatus: String; requestedAt, syncedAt: Date }
returnRequest:          { externalId: String, status: enum pending|approved|processing|completed|cancelled, reason: String maxlength 500, at: Date, by: ObjectId, syncedAt: Date }
returnProgress:         { providerStatus: String, at: Date }
serviceAlert: { code: String|null, message: String, at: Date }
returnReceivedAt: Date, default null
batch:        ObjectId ref "CourierBatch", default null
source:       String enum ["dashboard","bulk","legacy"], required, default "dashboard"
error:        { code: String, message: String, fields: Mixed, httpStatus: Number|null, at: Date }
bookedAt:     Date, default null                           // set by finalizeBooked
reconcile:    { tries: Number default 0, lastAt: Date default null, lastResult: String default null }   // not _id; default {} so dotted $inc works
sync:         { nextPollAt, lastPolledAt, lastWebhookAt, providerUpdatedAt: Date default null; failures: Number default 0; stale: Boolean default false }
createdBy:    ObjectId ref "User", default null
module.exports = Shipment (mongoose.models.Shipment || mongoose.model("Shipment", schema)); also module.exports.INACTIVE_STATUSES, .isActiveStatus
```
Indexes (declared before the plugin; the plugin prefixes `tenantId`):
```js
schema.index({ order: 1 }, { unique: true, partialFilterExpression: { active: true } });
schema.index({ provider: 1, invoice: 1 }, { unique: true });
schema.index({ provider: 1, consignmentId: 1 }, { unique: true, partialFilterExpression: { consignmentId: { $type: "string" } } });
schema.index({ trackingCode: 1 });
schema.index({ status: 1, createdAt: -1 });
schema.index({ "sync.nextPollAt": 1 }, { partialFilterExpression: { active: true } });
schema.index({ batch: 1 });
schema.index({ "providerCancelRequest.verifyStatus": 1 }, { partialFilterExpression: { "providerCancelRequest.externalId": { $type: "string" } } });
schema.index({ createdAt: -1 });
```

**Public interface: `shipmentEvent.model.js`**
```js
const EVENT_TYPES = ["booking","status","tracking","error","cancel_requested","provider_cancel_request","consignment_changed",
  "return_requested","return_status","return_progress","return_received","cod_override","service_alert","note"];
const EVENT_SOURCES = ["dashboard","bulk","webhook","poll","tracking","system","staff"];
// Schema (timestamps: true)
shipment: ObjectId ref "Shipment", required;  order: ObjectId ref "Order", required
type: enum EVENT_TYPES, required;  source: enum EVENT_SOURCES, required
status, providerStatus: String default null;  text: String maxlength 500, default null
occurredAt: Date, required, default Date.now;  externalId: String default null
dedupeKey: String, required;  actor: { userId: ObjectId ref "User", name: String } (_id false, default null)
// Indexes: {shipment:1, dedupeKey:1} unique; {shipment:1, occurredAt:1}; {order:1, occurredAt:1}
module.exports = ShipmentEvent; module.exports.EVENT_TYPES, .EVENT_SOURCES
```

**Test cases** (`connectTestDb`; `await Promise.all([Shipment.init(), ShipmentEvent.init(), Order.init()])`; tenants `A`, `B` are new ObjectIds; `inA = (fn) => runForTenant(A, fn)`; `base()` gives a valid shipment doc for a fresh `order` id with invoice `SL-1`)
1. `Shipment.schema.indexes()` contains, in order, every index above with `tenantId: 1` as the first key. The `order` index keeps `partialFilterExpression: {active:true}` and `unique:true`. No index carries `sparse`.
2. Lock: in A, a second `Shipment.create({...base(), invoice:"SL-2"})` for the same `order` with `active:true` rejects with `code === 11000`. With the first set to `{status:"failed", active:false}`, the second succeeds.
3. Per-tenant uniqueness: the same `order` id and invoice `SL-1` in B succeed while A holds an active one.
4. `{provider, invoice}`: a second `SL-1` in A rejects with 11000 even when the first is inactive.
5. Many documents in A with `consignmentId: null` are allowed. Two with `"1424107"` reject with 11000.
6. `isActiveStatus("failed") === false`, `isActiveStatus("cancelled") === false` and `isActiveStatus("booked") === true`.
7. Validation: `codAmount: 1000000.01`, `invoice` of 101 chars, `status: "shipped"` and a missing `recipient.phone` each fail `validate()`.
8. **R8 spike, commit:**
   - In A, `inTransaction(async (session) => { const [s] = await Shipment.create([base()], {session}); await ShipmentEvent.create([{shipment:s._id, order:s.order, type:"booking", source:"dashboard", dedupeKey:"booking:booked"}], {session}); await Order.updateOne({_id: orderId}, {$set:{"courier.name":"steadfast"}}, {session}); })` (`inTransaction` from `src/utils/transaction.util.js`).
   - Afterwards both documents exist with `tenantId` equal to A, and the Order (created in A) is updated.
9. **R8 spike, abort:** the same block throwing after both creates leaves zero Shipments and zero events (read with `runAsPlatform` and `Model.collection.countDocuments`).
10. **R8 spike, scoping:** inside `runForTenant(B)`, `Shipment.findOne({_id: idFromA})` is `null`, also within a session. `Shipment.findOneAndUpdate({_id: idFromA}, {$set:{status:"booked"}}, {session})` in B matches nothing.
11. Strict mode: with `process.env.TENANCY_MODE = "strict"` and no context, `Shipment.find({})` rejects with `name === "TenancyError"`. Restore env afterwards.
12. Event dedupe: two events with the same `(shipment, dedupeKey)` reject with 11000; the same key on another shipment is allowed.

**TDD steps:** write the test, then `npx jest tests/integration/shipmentModels.test.js` (fails: module not found). Create both models and run again (green). Then run `npx jest tests/integration/tenancyRegistry.test.js` (green: both models are scoped).

**Acceptance:**
- All cases pass, and the transaction spike proves commit, abort and scoping.
- No model requires a controller or service other than `CourierProvider` (for the status list).

**Commit:** `feat(courier): add Shipment and ShipmentEvent models with the double-booking lock index`

## Task 2: Supporting courier models (CourierIntegrationState, CourierApiLog, CourierBatch, CourierWebhookEvent, CourierPayout)

**Goal:** Add the other five tenant-scoped collections from database-design §4.3–4.7, so migration 021 builds every courier index once. Only CourierIntegrationState and CourierApiLog get writers this sprint. CourierBatch (Sprint 4), CourierWebhookEvent (webhook sprint) and CourierPayout (Sprint 5) are schema and indexes only.

**Files**
- Create: `backend/src/models/courierIntegrationState.model.js`, `courierApiLog.model.js`, `courierBatch.model.js`, `courierWebhookEvent.model.js`, `courierPayout.model.js` (all under `backend/src/models/`; small schemas)
- Test: `backend/tests/integration/courierSupportModels.test.js`

**Schemas** (all `tenantPlugin`, indexes before the plugin; sub-objects `_id:false`)
```js
// CourierIntegrationState (timestamps)
provider: enum ["steadfast"], required
authStatus: enum ["unknown","ok","failed","restricted"], default "unknown"
lastAuthErrorAt, lastSuccessAt, lastWebhookAt, lastSignedWebhookAt, pausedUntil: Date default null
pauseReason: enum ["auth","restricted","lockout","manual", null], default null
consecutiveFailures: Number default 0
lastError: { code: String, message: String, at: Date } default null
index {provider:1} unique

// CourierApiLog (timestamps: { createdAt: true, updatedAt: false })
provider (req), operation (req), method, path: String;  httpStatus: Number|null;  ok: Boolean req;  durationMs: Number
errorCode: String|null;  shipment: ObjectId ref Shipment|null;  batch: ObjectId ref CourierBatch|null
request, response: Mixed (default null);  attempt: Number default 1
RETENTION_DAYS = Number(process.env.COURIER_LOG_RETENTION_DAYS) || 30      // read at require time
index {createdAt:1} { expireAfterSeconds: RETENTION_DAYS * 86400 }  (stays unscoped: TTL)
index {shipment:1, createdAt:-1};  index {ok:1, createdAt:-1}

// CourierBatch (timestamps)
provider: enum ["steadfast"] req;  status: enum ["queued","running","completed","completed_with_errors","failed","cancelled"], default "queued"
total: Number default 0;  counts: { booked, failed, skipped, pending: Number default 0 }
orderIds: [ObjectId ref Order], validator length ≤ 500 ("At most 500 orders per batch")
chunkSize: Number default 100;  createdBy: ObjectId ref User;  startedAt, finishedAt: Date default null
index {createdAt:-1};  index {status:1}

// CourierWebhookEvent (no timestamps; receivedAt explicit)
provider: enum ["steadfast"] req;  receivedAt: Date req default now;  authOk, signatureOk: Boolean default null
dedupeKey: String req;  headers: Mixed;  body: Mixed;  sourceIp: String
parsed: { notificationType, consignmentId, invoice, status: String; deliveryCharge, codAmount: Number; updatedAt: Date }
result: enum ["applied","duplicate","stale","ignored","unrecognised","error","unauthorized", null] default null
error: String;  shipment: ObjectId ref Shipment|null;  processedAt: Date|null
index {dedupeKey:1} unique;  index {receivedAt:1} {expireAfterSeconds: 30*86400};  index {result:1, receivedAt:-1}

// CourierPayout (timestamps)
provider: enum ["steadfast"] req;  paymentId: String req;  amount, charges, total, dueBills, paidBills: Number|null
method, statusLabel: String;  providerCreatedAt, readyAt, paidAt: Date|null
parcels: [{ consignmentId: String, invoice: String, codAmount: Number, charge: Number }]
matchedShipments: Number default 0;  raw: Mixed;  syncedAt: Date|null
index {provider:1, paymentId:1} unique;  index {providerCreatedAt:-1}
```
Every file exports the model with the `mongoose.models.X || mongoose.model("X", schema)` guard. `courierApiLog.model.js` also exports `RETENTION_DAYS`.

**Test cases** (`connectTestDb`, `init()` all five)
1. Each model's `schema.indexes()` matches the list above. Every non-TTL index starts with `tenantId`. The two TTL indexes are exactly `{createdAt:1}` and `{receivedAt:1}`, with `expireAfterSeconds` 2592000 by default.
2. With `COURIER_LOG_RETENTION_DAYS=7` set inside `jest.isolateModules` before requiring the model, `expireAfterSeconds === 604800`.
3. CourierIntegrationState: a second `{provider:"steadfast"}` in the same tenant rejects with 11000; one in another tenant succeeds. `authStatus: "bogus"` fails validation.
4. CourierBatch: 501 `orderIds` fail validation with the message above; 500 pass.
5. CourierWebhookEvent: a duplicate `dedupeKey` in a tenant rejects with 11000.
6. CourierPayout: a duplicate `(provider, paymentId)` in a tenant rejects with 11000.
7. CourierApiLog: a document without `updatedAt` saves, and `createdAt` is set.

**TDD steps:** write the test, then `npx jest tests/integration/courierSupportModels.test.js` (fails). Create the five models and run again (green). Then run `npx jest tests/integration/tenancyRegistry.test.js` (green: the sprint table's "registry test").

**Acceptance:** all cases pass. The tenancy registry covers all seven new models with no change to `GLOBAL_MODELS`.

**Commit:** `feat(courier): add integration state, API log, batch, webhook event and payout models`

## Task 3: Order.courier additive fields and CourierReturn fields

**Goal:** Extend the two existing models additively (database-design §3.2, §3.3), so old documents and the Pathao, storefront and report readers keep working.

**Files**
- Modify: `backend/src/models/order.model.js`
- Modify: `backend/src/models/courierReturn.model.js`
- Test: `backend/tests/integration/courierModelFields.test.js`

**Changes**
```js
// order.model.js — inside `courier: { … }`, after `status`:
shipmentId:    { type: mongoose.Schema.Types.ObjectId, ref: "Shipment", default: null },
consignmentId: { type: String, default: null },
updatedAt:     { type: Date, default: null },
// before orderSchema.plugin(tenantPlugin), next to the staffSeen index:
orderSchema.index({ invoiceId: 1 });                                   // webhook / legacy / reconcile lookups by invoice
orderSchema.index({ "courier.trackingId": 1 }, { partialFilterExpression: { "courier.trackingId": { $type: "string" } } });

// courierReturn.model.js — add fields (existing ones unchanged):
shipment:   { type: ObjectId, ref: "Shipment", default: null },
reason:     { type: String, enum: ["cancelled_return", "return_request", "partial_delivery", null], default: null },
receivedBy: { type: ObjectId, ref: "User", default: null },
receivedAt: { type: Date, default: null },
// before the plugin: one stock-in line per shipment + product + variant; legacy rows (no shipment) never collide
courierReturnSchema.index({ shipment: 1, product: 1, variant: 1 }, { unique: true, partialFilterExpression: { shipment: { $type: "objectId" } } });
```
`orderStatus` enum is unchanged. `courier.rawResponse` stays in the schema (Pathao still writes it), and nothing new writes it.

**Test cases** (`connectTestDb`, `Order.init()`, `CourierReturn.init()`)
1. A new Order has `courier` `{name:null, trackingId:null, rawResponse:null, status:"pending", shipmentId:null, consignmentId:null, updatedAt:null}`.
2. A raw-inserted legacy order (`Order.collection.insertOne` with `courier:{name:"pathao", trackingId:"P1", status:"x"}` and a `tenantId`) reads back through `Order.findById` inside its tenant with `courier.name "pathao"` and `trackingId "P1"`, and `shipmentId` is undefined or null without error.
3. `Order.schema.indexes()` contains `{tenantId:1, invoiceId:1}` and `{tenantId:1, "courier.trackingId":1}` with the partial filter.
4. CourierReturn: two legacy rows (no shipment) for the same product are allowed. Two rows with the same `shipment`, `product` and `variant:null` reject with 11000. A different variant is allowed.
5. `reason: "lost"` fails validation.

**TDD steps:** write the test, then `npx jest tests/integration/courierModelFields.test.js` (fails on cases 1, 3, 4). Edit both models and run again (green). Then run `npx jest tests/integration/courier.test.js tests/integration/commerce.routes.test.js tests/integration/webhookHooks.test.js tests/integration/tenancyRegistry.test.js` (unchanged and green; BUG-073 there is still `test.failing`).

**Acceptance:** all cases pass. Existing Order and Pathao tests are green with no edits.

**Commit:** `feat(courier): add shipment summary fields to Order.courier and stock-in fields to CourierReturn`

## Task 4: Migration `021-courier-indexes`

**Goal:** Build every courier index where `autoIndex` is off (production), following 014. Check locally that the hot queries use them. The perf-DB explain and the UAT rehearsal become ops follow-ups (see Non-code items).

**Files**
- Create: `backend/src/migrations/021-courier-indexes.js`
- Modify: `backend/src/migrations/runner.js` (append `require("./021-courier-indexes")` after 020)
- Modify: `backend/tests/integration/migrations.test.js` (add `["021-courier-indexes", "applied"]` to the "applies every migration in order" list, and nothing else)
- Test: `backend/tests/integration/migration021.test.js`

**Public interface**
```js
const { createTenantIndexes } = require("./003-create-tenant-indexes");
const COURIER_COLLECTIONS = ["shipments","shipmentevents","courierbatches","courierapilogs","courierwebhookevents",
  "courierpayouts","courierintegrationstates","orders","courierreturns"];
module.exports = {
  name: "021-courier-indexes",
  // Builds every declared index (idempotent; existing ones are left as they are, like 014).
  // Returns { created, conflicts, courier: created.filter(name => COURIER_COLLECTIONS.includes(name.split(".")[0])) }.
  // Reversible: drop the listed indexes (recorded in the result).
  up: async () => { const r = await createTenantIndexes(); return { ...r, courier: r.created.filter(…) }; },
  COURIER_COLLECTIONS,
};
```

**Test cases** (`migration021.test.js`: `connectTestDb` with `mongoose.set("autoIndex", false)` before requiring the models, so the migration is what builds them; restore afterwards)
1. Before `up()`, `Shipment.collection.indexes()` has only `_id_` (or the collection does not exist).
2. `up()` resolves with `conflicts: []`. Afterwards `shipments` has the 9 declared indexes plus `_id_` and the plugin's `tenantId_1`. `courierapilogs` has the TTL index, `orders` has `tenantId_1_invoiceId_1`, and `courierreturns` has the partial unique index.
3. `result.courier` lists only names from `COURIER_COLLECTIONS`.
4. Running `up()` twice succeeds; the second run creates nothing new and raises no error.
5. **Local explain checks** (insert 3 shipments and 3 orders in one tenant first; run inside `runForTenant`):
   - `Shipment.find({ active: true, "sync.nextPollAt": { $lte: new Date() } }).explain("queryPlanner")`: the winning plan has an `IXSCAN` whose `indexName` contains `sync.nextPollAt`.
   - `Shipment.findOne({ order: id, active: true }).explain(...)`: `IXSCAN` on the `order` partial index.
   - `Order.findOne({ invoiceId: "SL-1A2B3C4D" }).explain(...)`: `IXSCAN` `tenantId_1_invoiceId_1`.
   - Use a helper `stagesOf(plan)` that walks `inputStage` / `inputStages`.

**TDD steps:** write the test, then `npx jest tests/integration/migration021.test.js` (fails: module not found). Create the migration, add it to the runner, update `migrations.test.js` and run both (green).

**Acceptance:** all cases pass and `migrations.test.js` is green. The migration is idempotent and lists what it built.

**Commit:** `feat(courier): add migration 021 to build the courier indexes`

## Task 5: Steadfast settings fields and `getCourierContext`

**Goal:** Add the booking defaults, the safety switch and the rollout flag to the `steadfast` settings section (database-design §3.1), all platform-only (see Rulings). Give the booking code one native config object, leaving the legacy `getCourierConfig` shape untouched.

**Files**
- Modify: `backend/src/settings/definitions.js`
- Modify: `backend/src/integrations/config.js`
- Test: `backend/tests/integration/integrationConfig.test.js` (add a `describe("getCourierContext")`; existing cases unchanged)
- Test: `backend/tests/integration/courierSettings.test.js` (one added case only)

**Definitions** (append inside `steadfast.fields`, after `webhookToken`; none is `ownerEditable`)
```js
// Platform-only in Sprint 2 (Sprint 3 makes the booking defaults seller-editable with the Settings page)
courierV2: { type: "boolean", default: false },               // ADR-009 rollout flag; /shipments answers 404 while off
bookingEnabled: { type: "boolean", default: true },           // UAT safety switch; false → 503 COURIER_DISABLED
defaultNote: { type: "string", pattern: /^[^\r\n]{0,200}$/, default: "" },   // put before the order note
defaultDeliveryType: { type: "enum", values: ["home", "hub"], default: "home" },
bookableFrom: { type: "enum", values: ["confirmed", "packaging", "courier_pending"], default: "confirmed" },  // Q3 default
autoUpdateOrderStatus: { type: "boolean", default: false },   // Q3: off; first read by the sync service (Sprint 5)
```
`isActive` and `required` are unchanged, so `getFeatures` and "connected" behave as before.

**Public interface: `integrations/config.js`**
```js
// Native courier context for the shipment service (CourierProvider ctx + booking options).
getCourierContext(provider) → Promise<{
  tenantId, provider: "steadfast", baseUrl: string,
  credentials: { apiKey: string, secretKey: string },
  options: { courierV2: boolean, bookingEnabled: boolean, defaultNote: string|null,
             defaultDeliveryType: "home"|"hub", bookableFrom: "confirmed"|"packaging"|"courier_pending",
             autoUpdateOrderStatus: boolean } }>
// No tenant context → TenancyError (same as requireTenant). Not configured (disabled or a key missing) →
// customError("steadfast courier is not configured for this store", 422, "COURIER_NOT_CONFIGURED").
// provider other than "steadfast" → customError(`Unknown courier provider: ${provider}`, 422, "COURIER_UNKNOWN_PROVIDER").
// Empty defaultNote → null. Booleans coerced: courierV2 === true, bookingEnabled !== false, autoUpdateOrderStatus === true.
// Add getCourierContext to module.exports. getCourierConfig is unchanged.
```

**Test cases**
1. `getCourierContext("steadfast")` inside the tenant after `updateSection(T, "steadfast", {enabled:true, baseUrl:"https://portal.packzy.com/api/v1", apiKey:"sfkey", secretKey:"sfsec"})` deep-equals `{tenantId: T, provider:"steadfast", baseUrl:"https://portal.packzy.com/api/v1", credentials:{apiKey:"sfkey", secretKey:"sfsec"}, options:{courierV2:false, bookingEnabled:true, defaultNote:null, defaultDeliveryType:"home", bookableFrom:"confirmed", autoUpdateOrderStatus:false}}`.
2. After `updateSection(T, "steadfast", {courierV2:true, bookingEnabled:false, defaultNote:"Fragile", defaultDeliveryType:"hub", bookableFrom:"packaging"}, {allowReadOnly:true})`, the options reflect every value.
3. `enabled:false` rejects with `code "COURIER_NOT_CONFIGURED"` and `statusCode 422`.
4. Outside any tenant context the call rejects with `name "TenancyError"`. `getCourierContext("dhl")` inside a tenant rejects with `COURIER_UNKNOWN_PROVIDER`.
5. `defaultNote` of 201 chars, or one with a newline, is refused by `updateSection` (400). `defaultDeliveryType:"express"` is refused.
6. The existing `getCourierConfig("steadfast")` case still deep-equals the merchant shape (unchanged assertion).
7. (`courierSettings.test.js`) A seller `PATCH /courier/settings/steadfast` with `{courierV2:true}` gets 403, and so do `{bookingEnabled:false}` and `{defaultNote:"x"}`. The existing case asserting the form fields `["enabled","apiKey","secretKey"]` stays green unchanged.

**TDD steps:** add the tests, then `npx jest tests/integration/integrationConfig.test.js tests/integration/courierSettings.test.js` (new cases fail). Implement and run again (green). Then run `npx jest tests/integration/settingsService.test.js tests/integration/platformSettingsApi.test.js tests/integration/sellerSettingsRemoved.test.js tests/integration/migrations.test.js` (green).

**Acceptance:**
- All cases pass.
- The seller's form schema is unchanged.
- Secrets never appear in `options`.
- The platform console shows the new fields through the generic section schema (data-driven, no dashboard code change).

**Commit:** `feat(courier): add Steadfast booking defaults, safety switch and rollout flag; native courier context`

## Task 6: Extract `orderStatus.service.js` from `order.controller.updateOrder` (no behaviour change)

**Goal:** Move the stock-aware status change out of the controller (ADR-007) so courier sync (Sprint 5) and the controller share one implementation. Behaviour, messages, audit entries and the response are identical. Characterisation tests come first (R11). There are no new callers this sprint.

**Files**
- Create: `backend/src/service/orderStatus.service.js`
- Modify: `backend/src/controller/order.controller.js` (`updateOrder` only)
- Test: `backend/tests/integration/orderStatusService.test.js`

**Public interface**
```js
// Applies a status change and/or a shipping edit to a loaded Order document and saves it.
// Stock moves only on the transition into or out of "Cancelled" (restoreStock / retakeStock from onlinePayment.service).
changeOrderStatus(order, nextStatus, { actorId = null, shippingInfo = undefined } = {})
  → Promise<{ order, previousStatus, previousShipping }>
// - nextStatus falsy: status unchanged (shipping-only edit from the Edit form)
// - Cancelled → other and the stock is gone: throws customError("Not enough stock left to bring this order back", 409); order not saved
// - sets order.followUp = actorId; shippingInfo !== undefined → editShipping(previousShipping, shippingInfo), orderType "complete", isAutoPlaced false
// - no audit, no response: the caller does those
module.exports = { changeOrderStatus };
```
`updateOrder` becomes: find the order (404 as now), `const { order, previousStatus, previousShipping } = await changeOrderStatus(singleOrder, orderStatus, { actorId: req.user?._id || null, shippingInfo })`, then the same two `logAudit` calls and the same `apiResponse.sendSuccess`. Move the explanatory comment block into the service.

**Test cases** (characterisation: write them **against the current controller first** through `PUT /order/order-update/:id`, see them pass, then add the direct service calls; `useIntegrationApp`, owner token; products and variants via `forTenant(tenant).product.create(...)`)
1. Confirmed → Cancelled (route): product `stock` +qty and `totalSales` −qty. A variant line moves `stockVariant`.
2. Cancelled → Cancelled again: stock unchanged (no double restore).
3. Cancelled → Confirmed with stock available: stock −qty again. With stock 0: 409 `"Not enough stock left to bring this order back"`, and the order is still Cancelled in the DB.
4. Shipping-only edit (`{shippingInfo:{address:"New"}}`): status unchanged, `orderType "complete"`, `isAutoPlaced false`, and an audit `UPDATE` is queued (spy on `auditQueue.add`, as the existing audit tests do).
5. A status change queues one `STATUS_CHANGE` audit with `before.orderStatus` / `after.orderStatus`.
6. `followUp` equals the caller's user id.
7. Direct service: `changeOrderStatus(doc, "Cancelled", {actorId})` inside `runForTenant` returns `previousStatus "Confirmed"` and makes the same stock change as case 1. `changeOrderStatus(doc, undefined, {shippingInfo:{note:"x"}})` keeps the status.
8. Direct service, 409 case: rejects with `statusCode 409`, `doc.isModified()` effects are not persisted (`Order.findById` still shows Cancelled).

**TDD steps:**
1. Write cases 1–6, run `npx jest tests/integration/orderStatusService.test.js` (green against the old code; this is the characterisation baseline).
2. Add cases 7–8 (they fail: module missing). Create the service, slim the controller, and run again (all green).
3. Run the untouched suites: `npx jest tests/integration/commerce.routes.test.js tests/integration/storefrontBestSellers.test.js tests/integration/onlinePayment.test.js tests/integration/posOrder.test.js tests/integration/incompleteOrder.test.js tests/contract` (green, no edits).

**Acceptance:**
- No test file other than the new one changes.
- `git diff` of `order.controller.js` touches only `updateOrder`.
- The response body for every case is byte-identical to before (asserted in cases 1 and 4 with `toMatchObject` on `data.orderStatus` / `data.shippingInfo`).

**Commit:** `refactor(order): extract order status changes into orderStatus.service (no behaviour change)`

## Task 7: Client and provider hooks; CourierApiLog writer

**Goal:** Let Mongo-side code observe every Steadfast call without the provider touching Mongo (coding-guidelines Must #4). Add an `onCall` hook to the client and pass both hooks through the provider from `ctx`. Add a fire-and-forget, redacted `CourierApiLog` writer (FR-OP-1).

**Files**
- Modify: `backend/src/service/couriers/providers/steadfast/steadfastClient.js`
- Modify: `backend/src/service/couriers/providers/steadfast/steadfastProvider.js` (`client(ctx)` only)
- Create: `backend/src/service/couriers/courierApiLog.service.js`
- Tests: `backend/tests/unit/steadfastClient.test.js` (add cases), `backend/tests/unit/steadfastProvider.test.js` (add a case), `backend/tests/integration/courierApiLog.test.js` (new)

**Client change**
```js
createSteadfastClient({ …existing…, onCall = null })
// onCall(entry) is awaited once per HTTP attempt, right after logCall and BEFORE any throw; errors it throws are caught and ignored.
// entry = { provider:"steadfast", operation, method: "GET"|"POST", path,            // path as requested, no base URL, no query string
//           params: params || null, request: body ?? null,                         // our payload (not headers)
//           response: res ? res.data : null,                                      // null on network failure
//           httpStatus: env.httpStatus, ok: env.ok, durationMs, errorCode: env.error?.code ?? null, attempt }
// A call stopped before HTTP (key pause, suspension, local rate limit, local 422) produces no entry.
```
**Provider change:** `client(ctx)` also passes `onAccountEvent: ctx.onAccountEvent ?? null` and `onCall: ctx.onCall ?? null`. `ctx` is now `{tenantId, credentials, baseUrl, shipmentId?, batchId?, onAccountEvent?, onCall?}` (update the JSDoc in `CourierProvider.js` comment only if it lists ctx keys).

**Public interface: `courierApiLog.service.js`**
```js
const MAX_BODY_CHARS = 8192;
clip(value)   // redact(value) from ../courierLog; JSON.stringify length ≤ 8192 → the redacted value;
              // else { truncated: true, preview: json.slice(0, 8192) }; undefined → null
recordCall(entry, { shipmentId = null, batchId = null } = {})
  // CourierApiLog.create({ provider, operation, method, path, httpStatus, ok, durationMs, errorCode, attempt,
  //   shipment: shipmentId, batch: batchId, request: clip({ params: entry.params, body: entry.request }), response: clip(entry.response) })
  // never throws: any error → console.warn("[Courier:apilog] write failed") (one string argument) and resolve
createCallRecorder({ shipmentId = null, batchId = null } = {}) → (entry) => recordCall(entry, { shipmentId, batchId })
module.exports = { MAX_BODY_CHARS, clip, recordCall, createCallRecorder };
```
It runs in the caller's tenant context; the model is tenant-scoped.

**Test cases**
- `steadfastClient.test.js` (add):
  1. `onCall = jest.fn()` with a create_order success: called once with `operation:"create_order"`, `method:"POST"`, `path:"/create_order"`, `request` deep-equal to the payload, `response.consignment.consignment_id === 1424107`, `ok:true`, `attempt:1`, `errorCode:null`. `JSON.stringify(entry)` contains neither key.
  2. A read retried 502, 502, 200: called 3 times with attempts 1, 2, 3.
  3. A 401: `onCall` is called once (`httpStatus:401`, `errorCode:"COURIER_AUTH_FAILED"`) before the rejection.
  4. A paused key: no `onCall`.
  5. `onCall` throwing does not change the result.
- `steadfastProvider.test.js` (add):
  6. `book({...ctx, onCall, onAccountEvent}, input)` on a 401: `onAccountEvent` receives `{type:"auth_failed"}` and `onCall` was called (real client through the default factory with the mock pause store injected via `clientFactory`).
- `courierApiLog.test.js` (`connectTestDb`, `CourierApiLog.init()`):
  7. `recordCall(entry, {shipmentId})` in tenant A stores one document with `tenantId` A. `request.body.recipient_phone === "01*******78"`. No `"Api-Key"`, `"Secret-Key"` or key value appears anywhere in the stored document.
  8. A response body of 20 KB is stored as `{truncated:true, preview}` with `preview.length === 8192`.
  9. `CourierApiLog.create` mocked to reject: `recordCall` resolves, and `console.warn` was called with exactly `"[Courier:apilog] write failed"`.
  10. `clip(undefined) === null`.

**TDD steps:** add the cases, then `npx jest tests/unit/steadfastClient.test.js tests/unit/steadfastProvider.test.js tests/integration/courierApiLog.test.js` (new cases fail). Implement and run again (green). Then run `npx jest tests/unit/steadfast tests/unit/courier --coverage --collectCoverageFrom='src/service/couriers/providers/**/*.js'` (the Sprint 1 per-file thresholds still met).

**Acceptance:**
- All cases pass.
- `providers/**` still requires no model.
- The client is still the only file that requires axios.
- No stored log holds a header or a key.

**Commit:** `feat(courier): observe every Steadfast call through client hooks and keep a redacted API log`

## Task 8: CourierIntegrationState service, pause logic and the provider-probe job

**Goal:** Persist each tenant's courier health (FR-CM-7). The client's account events and successful calls update it. Bookings fail fast when the tenant is paused. Ship the job that clears the provider-wide suspension key, which has no TTL (Sprint 1 Deferred; see Rulings).

**Files**
- Create: `backend/src/service/couriers/courierIntegrationState.service.js`
- Create: `backend/src/jobs/courierProviderProbe.job.js`
- Modify: `backend/index.js` (require it and call `scheduleProviderProbe()` after `schedulePaymentReconcile()`)
- Test: `backend/tests/integration/courierIntegrationState.test.js`

**Public interface: `courierIntegrationState.service.js`** (all run inside a tenant context)
```js
const SUCCESS_DEBOUNCE_MS = 30000;
getState(provider)              // → lean doc, or the defaults {provider, authStatus:"unknown", lastAuthErrorAt:null, lastSuccessAt:null,
                                //    lastWebhookAt:null, lastSignedWebhookAt:null, pausedUntil:null, pauseReason:null, consecutiveFailures:0, lastError:null}
assertCanCall(provider, { now = new Date() } = {})   // resolves, or throws (no HTTP, no shipment):
  //  authStatus "failed"     → customError("Steadfast rejected the API key or secret key. Check both in Courier Settings, then test the connection.", 502, "COURIER_AUTH_FAILED")
  //  authStatus "restricted" → customError("Your Steadfast account is inactive or its KYC needs to be submitted.", 502, "COURIER_ACCOUNT_RESTRICTED")
  //  pausedUntil > now       → customError("Steadfast has paused this key after too many attempts. Try again later.", 503, "COURIER_RATE_LIMITED"), data {retryAt: ISO}
recordAccountEvent(provider, event, { now = new Date() } = {})   // event from the client's onAccountEvent; upserts:
  //  auth_failed → authStatus "failed", pauseReason "auth", lastAuthErrorAt now, consecutiveFailures +1, lastError {code:"COURIER_AUTH_FAILED", message, at}
  //  restricted  → authStatus "restricted", pauseReason "restricted", lastAuthErrorAt now, +1, lastError COURIER_ACCOUNT_RESTRICTED
  //  lockout     → pausedUntil event.until, pauseReason "lockout", +1, lastError COURIER_RATE_LIMITED
  //  suspended   → lastError {code:"COURIER_SUSPENDED", message: event.message, at}   (provider-wide state stays in Redis)
  //  never throws (console.warn("[Courier:state] write failed") and resolve)
recordSuccess(provider, { now = new Date() } = {})
  // authStatus "ok", lastSuccessAt now, consecutiveFailures 0, lastError null; clears pausedUntil/pauseReason unless pauseReason "manual".
  // Debounced: no write when authStatus is already "ok" and lastSuccessAt > now − 30 s. Never throws.
resetForNewKeys(provider)       // authStatus "unknown", pausedUntil null, pauseReason null, consecutiveFailures 0, lastError null
accountEventHandler(provider)   // → (event) => recordAccountEvent(provider, event)   (passed as ctx.onAccountEvent)
toHealth(state, { providerSuspended = null } = {})
  // → CourierHealth (dashbaord/src/components/courier/types.ts): {authStatus, lastSuccessAt, lastWebhookAt, lastSignedWebhookAt,
  //    pausedUntil, pauseReason, providerSuspended} with Dates as ISO strings or null; an expired pausedUntil reads as null
module.exports = { SUCCESS_DEBOUNCE_MS, getState, assertCanCall, recordAccountEvent, recordSuccess, resetForNewKeys, accountEventHandler, toHealth };
```
First-write races: use `updateOne({provider}, update, {upsert:true})`. On an E11000 from two concurrent first writes, retry once without upsert.

**Public interface: `jobs/courierProviderProbe.job.js`**
```js
const LOCK_KEY = "p:courier:cron:provider-probe";   // SET "1" EX 540 NX — one probe per 10-min slot across API replicas
probeProviderSuspension({ now = new Date(), pauseStore = createPauseStore(), clientFactory = createSteadfastClient,
                          redis = require("../config/redis.config").cache, maxTenants = 3 } = {})
  → { result: "idle" | "locked" | "cleared" | "still_suspended" | "no_tenant" }
  // 1. no suspension → "idle" (no lock taken, no Mongo, no HTTP)
  // 2. lock not acquired → "locked"
  // 3. runAsPlatform: TenantSettings.find({ "data.steadfast.enabled": true }).select("tenantId").limit(20) → for up to maxTenants tenants
  //    (runForTenant each): skip when getState("steadfast").authStatus ∈ {failed, restricted};
  //    values = settings.getSettings(tenantId).steadfast; client = clientFactory({baseUrl, apiKey, secretKey, pauseStore});
  //    (await client.ping()).ok && (await client.getBalance()).ok → pauseStore.clearProviderSuspension("steadfast") → "cleared"
  //    client throws COURIER_SUSPENDED (Steadfast still suspended; the client re-set the key) → "still_suspended" (stop)
  //    any other throw or not ok → try the next tenant
  // 4. no usable tenant → "no_tenant"
  // Logs one line: `[Courier:probe] ${result}`. Never throws.
scheduleProviderProbe()   // COURIER_PROBE_CRON (default "*/10 * * * *"); "off" → not scheduled; timezone "Asia/Dhaka"; one registration log line
module.exports = { LOCK_KEY, probeProviderSuspension, scheduleProviderProbe };
```

**Test cases** (`useIntegrationApp`; tenant `A` with Steadfast keys saved; `inA`; nock on `TEST_BASE_URL`; the pause store uses the real test Redis)
1. `getState` with no document returns the defaults. `assertCanCall` resolves.
2. `recordAccountEvent("steadfast", {type:"auth_failed"})`, then `assertCanCall` rejects `COURIER_AUTH_FAILED` 502. `toHealth(getState())` has `authStatus "failed"` and `pauseReason "auth"`.
3. `restricted` → `COURIER_ACCOUNT_RESTRICTED`.
4. `lockout` with `until = now + 60 min`, then `assertCanCall({now})` rejects `COURIER_RATE_LIMITED` with `data.retryAt === until.toISOString()`. With `now + 61 min` it resolves, and `toHealth` shows `pausedUntil: null`.
5. `recordSuccess` after a lockout clears `pausedUntil` and sets `authStatus "ok"`. A second `recordSuccess` within 30 s makes no write (spy `CourierIntegrationState.updateOne`; called once).
6. `resetForNewKeys` after `auth_failed`: `authStatus "unknown"` and `assertCanCall` resolves.
7. Tenant isolation: an `auth_failed` in A leaves `getState` in tenant B at defaults.
8. Two concurrent first `recordAccountEvent` calls (`Promise.all`) leave exactly one document and no rejection.
9. Probe idle: with no suspension, `probeProviderSuspension()` gives `"idle"` and nock has no pending calls consumed (net disabled).
10. Probe cleared: `setProviderSuspension("steadfast", {message:"x", at})` set; nock `GET /api/v1/ping` (`ping` fixture) and `GET /api/v1/get_balance` (`balance` fixture). The result is `"cleared"`, `getProviderSuspension` is `null`, and the Redis lock key exists with TTL ≤ 540.
11. Probe locked: a second call in the same test (lock held) gives `"locked"` with no HTTP.
12. Probe still suspended: `get_balance` replies with the `create_order.suspended` fixture body (503). The result is `"still_suspended"` and the suspension key is still set.
13. Probe skips a tenant whose state is `failed` (no HTTP for it) and gives `"no_tenant"` when it is the only one.
14. `scheduleProviderProbe()` with `COURIER_PROBE_CRON=off` registers nothing (spy `cron.schedule` not called). With it unset, it is called with `"*/10 * * * *"`.

**TDD steps:** write the test, then `npx jest tests/integration/courierIntegrationState.test.js` (fails). Implement both files, wire `index.js` and run again (green). Then run `npx jest tests/integration/appBoot.test.js` (green; it does not start the cron jobs).

**Acceptance:**
- All cases pass.
- A paused or failed tenant is refused without HTTP.
- The suspension key can be cleared by the job, and only one replica probes per slot.
- No key value is logged.

**Commit:** `feat(courier): track Steadfast health per store, fail fast while paused, probe a provider suspension`

## Task 9: Booking input, eligibility, preview, Shipment DTO and courier errors (H2 core)

**Goal:** Turn an Order and the tenant's options into a Sprint 1 `BookingInput`, decide eligibility (field-validation.md, FR-SH-7, FR-SH-8) and build the preview, with no Steadfast call. Add the Shipment DTO that every route returns (internal-api-contracts §2, matching `dashbaord/src/components/courier/types.ts`). Add the error factories, and let error `data` reach the client.

**Files**
- Create: `backend/src/service/couriers/bookingInput.js` (pure: no Mongo, no HTTP)
- Create: `backend/src/service/couriers/courierErrors.js`
- Create: `backend/src/service/couriers/shipmentDto.js` (pure)
- Create: `backend/src/service/couriers/shipment.service.js` (this task: `previewBooking` and helpers; Tasks 10–11 extend it)
- Modify: `backend/src/lib/GlobalErrorHandeler.js` (`productionError` only), `backend/src/constant/constant.js` (add `ACCEPTED: 202`, `BAD_GATEWAY: 502` to `statusCodes`)
- Tests: `backend/tests/unit/bookingInput.test.js`, `backend/tests/unit/shipmentDto.test.js`, `backend/tests/unit/globalErrorHandler.test.js`, `backend/tests/integration/shipmentPreview.test.js`

**Public interface: `bookingInput.js`**
```js
const BOOKABLE_ORDER_STATUSES = ["Confirmed", "Packaging", "CourierPending"];
const BOOKABLE_FROM = { confirmed: "Confirmed", packaging: "Packaging", courier_pending: "CourierPending" };
bookableStatuses(bookableFrom = "confirmed")   // → slice of BOOKABLE_ORDER_STATUSES from BOOKABLE_FROM[bookableFrom]; unknown → all three
invoiceFor(order, attempt = 1)                 // base = String(order.invoiceId ?? "").replace(/[^A-Za-z0-9_-]/g, "-"); "" → null;
                                               // else buildInvoice(base, attempt - 1)   (attempt 2 → "<base>-R1")
itemLines(order)   // order.items → [{ name: item.product?.name ?? item.name ?? "Item", quantity: Number(item.quantity) || 1,
                   //                 variant: [item.size, item.color].filter(Boolean).join(" / ") || undefined }]
totalLotOf(order)  // Σ quantities (integer ≥ 1) or undefined when there are no items
eligibilityReasons(order, { bookable, activeShipment = null, failedShipment = null })
  // → [{code, message}] in this order (empty = eligible):
  //  ALREADY_SHIPPED   activeShipment                          "This order already has an active shipment."
  //  RETRY_EXISTING    !activeShipment && failedShipment        "This order has a failed booking. Retry it instead."
  //  ORDER_STATUS      !bookable.includes(order.orderStatus)    `Orders in ${order.orderStatus} can't be booked (bookable: ${bookable.join(", ")}).`
  //  NO_INVOICE        invoiceFor(order) === null               "This order has no invoice number."
  //  UNPAID_ONLINE_ORDER / INVALID_AMOUNT  from computeCodAmount   "An online-payment order must be paid before it ships." / "The order's amount is not a valid COD amount."
buildBookingInput(order, options, overrides = {}, { attempt = 1 } = {})
  // → { input: BookingInput, codOriginal: number|null }  (call only when eligible)
  //  invoice      invoiceFor(order, attempt)
  //  recipient    { name: shippingInfo.fullName, phone: overrides.phone ?? shippingInfo.phone, altPhone: null,
  //                 email: shippingInfo.email || null, address: overrides.address ?? buildAddress({address, city, postalCode}) }
  //  codAmount    overrides.codAmount ?? computeCodAmount({paymentMethod, paymentStatus, finalAmount, paidAmount: 0}).codAmount
  //  codOriginal  the computed amount when overrides.codAmount is given, else null
  //  note         overrides.note ?? shippingInfo.note ?? null;  defaultNote: options.defaultNote
  //  itemDescription buildItemDescription(itemLines(order)) || undefined;  totalLot: totalLotOf(order)
  //  deliveryType overrides.deliveryType ?? options.defaultDeliveryType ?? "home";  exchange: false
snapshotFromPayload(payload, input)   // what Shipment stores "as sent":
  // { recipient: {name: payload.recipient_name, phone: payload.recipient_phone, altPhone: payload.alternative_phone ?? null,
  //   email: payload.recipient_email ?? null, address: payload.recipient_address}, codAmount: payload.cod_amount,
  //   note: payload.note ?? null, itemDescription: payload.item_description ?? null, totalLot: payload.total_lot ?? null,
  //   deliveryType: input.deliveryType ?? "home" }
inputFromSnapshot(shipment)           // BookingInput that re-sends exactly the stored parcel (same invoice, note already composed, defaultNote null)
module.exports = { BOOKABLE_ORDER_STATUSES, bookableStatuses, invoiceFor, itemLines, totalLotOf, eligibilityReasons,
  buildBookingInput, snapshotFromPayload, inputFromSnapshot };
```

**Public interface: `courierErrors.js`**
```js
shipmentExists(shipmentId, status)       // customError("This order already has a shipment.", 409, "SHIPMENT_EXISTS"), data {shipmentId: String(id), status}
notEligible(reasons)                     // customError("This order can't be booked yet.", 422, "SHIPMENT_NOT_ELIGIBLE"), data {reasons}
validationFailed(fields, { shipmentId = null, fieldSource = "local", message } = {})
                                         // customError(message || "Steadfast can't accept these details. Fix the highlighted fields.", 422,
                                         //   "COURIER_VALIDATION_FAILED"), data {fields, fieldSource, shipmentId}
courierDisabled()                        // customError("Courier booking is switched off right now.", 503, "COURIER_DISABLED")
withShipment(err, shipmentId)            // err.data = {...(err.data || {}), shipmentId: String(id)}; returns err
module.exports = { shipmentExists, notEligible, validationFailed, courierDisabled, withShipment };
```
**Error handler:** in `productionError`, inside the operational branch, add `...(typeof error.code === "string" && isPlainObject(error.data) ? { data: error.data } : {})`. Here `isPlainObject = (v) => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype`. The development shape is unchanged (it already sends `data`).

**Public interface: `shipmentDto.js`**
```js
const PRE_BOOKING = ["booking", "unknown_booking", "failed"];
toShipmentDto(shipment, { provider, can = () => false } = {})   // shipment lean, createdBy optionally populated {_id, name}
  // → { id, orderId, invoice, provider, status, bucket, providerStatus, consignmentId, trackingCode, trackingUrl: trackingLink,
  //     recipient: {name, phone, address}, codAmount, codCollected, deliveryCharge, deliveryType,
  //     flags: { cancelRequested: Boolean(cancelRequest), providerCancelRequest: pick(reason, note, verifyStatus, requestedAt ISO) | null,
  //              returnStatus: returnRequest?.status ?? null, returnProgress: returnProgress?.providerStatus ?? null, stale: Boolean(sync?.stale) },
  //     serviceAlert: {code, message} | null, error: {code, message, fields} | null,
  //     actions: { canRefresh, canRetry, canCancelRequest, canRecall, canReceive },
  //     lastSyncedAt: (sync?.lastPolledAt ?? bookedAt) ISO | null, createdAt ISO,
  //     createdBy: createdBy?.name ? {id, name} : null }
  // bucket: PRE_BOOKING → null; else provider.mapStatus(providerStatus).bucket
  // actions (server-side rules; caps = provider.capabilities()):
  //   canRefresh       active && consignmentId && !PRE_BOOKING.includes(status) && can("courier-delivery","edit")
  //   canRetry         status === "failed" && can("courier-delivery","add")
  //   canCancelRequest status === "booked" && !cancelRequest && can("courier-delivery","edit")
  //   canRecall        caps.returnRequest === "recall" && ["booked","in_transit","on_hold"].includes(status) && !returnRequest && !returnProgress && can("courier-return","add")
  //   canReceive       false (Sprint 5)
toEventDto(event) → { id, type, source, status, providerStatus, text, occurredAt ISO, actor: actor ? {id, name} : null }
module.exports = { toShipmentDto, toEventDto };
```

**Public interface: `shipment.service.js` (this task)**
```js
const { getProvider } = require("./providers");
loadContext()   // → getCourierContext("steadfast") (Task 5); provider = getProvider("steadfast")
findBookingState(orderId)   // → { activeShipment, failedShipment } (lean; failed = latest status "failed", sorted createdAt −1)
previewBooking(orderId, overrides = {})
  // Order.findById → null: customError("Order not found", 404)
  // → { eligible: boolean, reasons, invoice: string|null, codAmount: number|null, codOriginal: number|null,
  //     payload: object|null,            // the exact create_order body (snake_case) when eligible and valid
  //     fields: {}, warnings: [] }      // mapper.toCreateOrderPayload result when eligible
  // attempt = 1 + count of the order's "cancelled" shipments (FR-SH-10 rebook)
module.exports = { loadContext, findBookingState, previewBooking };   // Tasks 10–11 add bookOne, finalizeBooked, reconcile, retry
```

**Test cases**
- `bookingInput.test.js`:
  1. `bookableStatuses()` gives the 3 statuses. `bookableStatuses("packaging")` gives `["Packaging","CourierPending"]`. `bookableStatuses("courier_pending")` gives `["CourierPending"]`.
  2. `invoiceFor({invoiceId:"SL-1A2B3C4D"})` gives `"SL-1A2B3C4D"`. `invoiceFor({invoiceId:"INV/2026#7"})` gives `"INV-2026-7"`. Attempt 2 gives `"SL-1A2B3C4D-R1"`. A missing `invoiceId` gives `null`.
  3. `buildBookingInput(fixtureOrder, defaults)`, then `toCreateOrderPayload(input).payload` deep-equals `loadFixture("create_order.request").body` (the Global Constraints fixture order).
  4. Reasons: a `Pending` order gives `[ORDER_STATUS]`. An unpaid `sslcommerz` order gives `[UNPAID_ONLINE_ORDER]`. A paid one gives `[]`, and its COD is 0 (FR-SH-8). `finalAmount: -5` gives `INVALID_AMOUNT`. With `activeShipment` the first reason is `ALREADY_SHIPPED`. With a failed shipment only it is `RETRY_EXISTING`.
  5. Overrides: `{codAmount:1000, codReason:"x"}` gives `codAmount 1000` and `codOriginal 1060`. `{deliveryType:"hub"}` gives `deliveryType "hub"`. `options.defaultNote "Fragile"` composes `"Fragile | Call before delivery"` in the payload.
  6. `inputFromSnapshot(snapshotFromPayload(payload, input))` maps back to the identical payload (round trip).
- `shipmentDto.test.js`:
  7. A booked shipment with `can = () => true` gives `bucket "booked"`, `trackingUrl` equal to `trackingLink`, `actions {canRefresh:true, canRetry:false, canCancelRequest:true, canRecall:false, canReceive:false}` (Steadfast `returnRequest` is `"none"`), and the exact key set of the dashboard `Shipment` type.
  8. A failed shipment gives `bucket null`, and `canRetry` follows `can("courier-delivery","add")`. `unknown_booking` gives `bucket null`, all actions false.
  9. `providerStatus "delivered_approval_pending"` with status `awaiting_approval` gives `bucket "awaiting_approval"`. Neither the DTO nor `JSON.stringify` contains `codOverride`, `error.httpStatus` or `sync`.
- `globalErrorHandler.test.js` (`NODE_ENV=production`; fake `res` capturing `status` / `json`):
  10. A customError with code `SHIPMENT_EXISTS` and `data {shipmentId:"x"}` answers `{statusCode:409, message, code:"SHIPMENT_EXISTS", data:{shipmentId:"x"}}`.
  11. A customError without a code but with data gives no `data` key. A non-operational Error gives the generic message and no `data`.
- `shipmentPreview.test.js` (`useIntegrationApp`; tenant with keys; service called directly inside `runForTenant`; net disabled, no interceptors):
  12. The fixture order gives `eligible:true`, `invoice "SL-1A2B3C4D"`, `codAmount 1060` and a `payload` equal to the fixture request. No HTTP happens.
  13. Phone `"12345"` gives `eligible:true`, `payload:null` and `fields["recipient.phone"]` defined.
  14. With an active Shipment for the order, `reasons[0].code === "ALREADY_SHIPPED"`. With a cancelled one, `invoice "SL-1A2B3C4D-R1"`.
  15. An unknown order id gives a 404. Not configured gives `COURIER_NOT_CONFIGURED`. An order of tenant B previewed from tenant A gives a 404.

**TDD steps:** write the four tests, then `npx jest tests/unit/bookingInput.test.js tests/unit/shipmentDto.test.js tests/unit/globalErrorHandler.test.js tests/integration/shipmentPreview.test.js` (fail). Implement and run again (green). Then run `npx jest tests/contract/envelope.test.js` (green).

**Acceptance:**
- All cases pass.
- `bookingInput.js` and `shipmentDto.js` have no I/O.
- The fixture order maps to the S4 fixture payload byte for byte.
- Production error responses now carry courier `data`.

**Commit:** `feat(courier): build booking input, eligibility, preview and the Shipment DTO`

## Task 10: `bookOne` and `finalizeBooked` (the transaction)

**Goal:** Book one order safely (data-flow §1): pre-flight stops, the unique-index lock before any Steadfast call, one `create_order`, then either a transactional finalize (Shipment `booked` + event + `Order.courier`) or a `failed` / `unknown_booking` record. If Steadfast succeeded but our transaction failed, the shipment is left for reconcile (the BUG-073 situation, now recoverable).

**Files**
- Modify: `backend/src/service/couriers/shipment.service.js`
- Test: `backend/tests/integration/shipmentBooking.test.js`

**Public interface (added to `shipment.service.js`)**
```js
bookOne(orderId, { overrides = {}, actor = null, now = () => new Date() } = {})
  // actor = { id, name } | null
  // → { shipment (lean), outcome: "booked" | "unknown" }   — throws for everything else
  // 1. ctx = loadContext()                                   (422 COURIER_NOT_CONFIGURED)
  // 2. process.env.COURIER_STEADFAST_ENABLED === "false" || !ctx.options.bookingEnabled → courierDisabled()   (no Shipment)
  // 3. integrationState.assertCanCall("steadfast")           (502/503, no Shipment, no HTTP)
  // 4. preview = previewBooking(orderId, overrides)
  //      ALREADY_SHIPPED / RETRY_EXISTING → shipmentExists(id, status); other reasons → notEligible(reasons);
  //      payload null → validationFailed(fields)   (no Shipment, no HTTP)
  // 5. lock: Shipment.create({ order, provider:"steadfast", invoice, attempt, status:"booking", active:true, ...snapshotFromPayload(...),
  //      codOverride: codOriginal != null ? {original: codOriginal, reason: overrides.codReason, by: actor?.id} : null,
  //      source:"dashboard", createdBy: actor?.id ?? null })
  //      E11000 (order or invoice index) → load the conflicting shipment → shipmentExists(its _id, its status)
  //    event {type:"booking", source:"dashboard", status:"booking", text:"Booking sent to Steadfast", dedupeKey:`booking:requested:0`, actor}
  //    codOverride → event {type:"cod_override", text:`COD changed from ${codOriginal} to ${codAmount}: ${reason}`, dedupeKey:"cod_override:0"}
  // 6. return sendAndSettle(shipment, input, ctx, { actor, source:"dashboard", now })
sendAndSettle(shipment, input, ctx, { actor, source, now })   // shared with reconcile/retry (Task 11)
  // result = provider.book({ tenantId, credentials, baseUrl, shipmentId: String(_id),
  //            onAccountEvent: integrationState.accountEventHandler("steadfast"), onCall: createCallRecorder({ shipmentId: _id }) }, input)
  // thrown customError with a code → markFailed(shipment, {code, message, httpStatus:null}) → throw withShipment(err, _id)
  // thrown anything else (a bug, after Steadfast may have acted) → markUnknown(shipment, {code:"COURIER_UNAVAILABLE", message:"Booking result unknown"}) → {outcome:"unknown"}
  // booked   → recordSuccess("steadfast"); try finalizeBooked(shipment, result, {actor, source, now})
  //            catch → markUnknown(shipment, {code:"FINALIZE_FAILED", message:"Steadfast booked the parcel but saving it failed; it will be reconciled"}) → {outcome:"unknown"}
  // rejected → markFailed(shipment, result.error) → throw validationFailed(result.error.fields || {}, {shipmentId, fieldSource: result.error.fieldSource || "provider", message: result.error.message})
  // unknown  → markUnknown(shipment, result.error) → {outcome:"unknown"}
finalizeBooked(shipment, result, { actor = null, source = "dashboard", now = () => new Date() } = {}) → lean shipment
  // inTransaction(session):
  //   mapped = provider.mapStatus(result.providerStatus); status = mapped.recognised ? mapped.status : "booked"
  //   updated = Shipment.findOneAndUpdate({ _id, status: { $in: ["booking","unknown_booking"] } }, { $set: {
  //     status, active: isActiveStatus(status), providerStatus: result.providerStatus ?? "in_review", consignmentId: result.consignmentId,
  //     trackingCode: result.trackingCode ?? null, trackingLink: result.trackingLink ?? null,
  //     serviceAlert: result.serviceAlert ? { ...result.serviceAlert, at: now() } : null, error: null, bookedAt: now(),
  //     "sync.nextPollAt": new Date(now().getTime() + 60000) } }, { new: true, session })
  //   !updated → return the current document (already finalized: idempotent, no second event, no Order write)
  //   ShipmentEvent.create([{ type:"booking", source, status, providerStatus, text:`Booked with Steadfast: consignment ${consignmentId}`,
  //     occurredAt: now(), dedupeKey:"booking:booked", actor }], { session })
  //   serviceAlert → ShipmentEvent {type:"service_alert", text: message, dedupeKey:"service_alert:booking"}
  //   Order.updateOne({ _id: shipment.order }, { $set: { "courier.name":"steadfast", "courier.trackingId": trackingCode ?? null,
  //     "courier.status": status, "courier.shipmentId": _id, "courier.consignmentId": consignmentId, "courier.updatedAt": now() } }, { session })
  //   — orderStatus and courier.rawResponse are never written (Rulings, Q3)
markFailed(shipment, error, { now }) / markUnknown(shipment, error, { now })
  // conditional on status ∈ {booking, unknown_booking}; failed: {status:"failed", active:false, error:{code, message, fields ?? null, httpStatus ?? null, at}}
  // unknown: {status:"unknown_booking", active:true, error:{…}}; each adds one event (type "error" / "booking") with
  // dedupeKey `${kind}:${shipment.reconcile?.tries ?? 0}` where kind = "booking:failed" | "booking:unknown"
```
Audit is written by the controller (Task 12), not here.

**Test cases** (`useIntegrationApp`; tenant A with keys and `courierV2:true`; the fixture order; the service called inside `runForTenant(A)` with `actor {id: owner._id, name: "Owner"}`; nock `TEST_BASE_URL`)
1. **Happy path (FR-SH-2):** nock `.post("/api/v1/create_order", loadFixture("create_order.request").body)` replies with `create_order.success`.
   - The result is `outcome "booked"`.
   - The Shipment has status `booked`, `active:true`, `consignmentId "1424107"`, `trackingCode "15BAEB8A"`, `trackingLink`, `providerStatus "in_review"`, `bookedAt`, and `codAmount 1060`.
   - Events in order: `booking:requested:0`, then `booking:booked`.
   - The Order has `courier.{name:"steadfast", trackingId:"15BAEB8A", status:"booked", shipmentId, consignmentId:"1424107", updatedAt}`, `orderStatus` still `"Confirmed"` and `rawResponse` still `null`.
   - CourierIntegrationState `authStatus "ok"`. One CourierApiLog row with `operation "create_order"`, `ok:true`, `shipment` equal to the Shipment id.
2. **Service alert:** the `create_order.service_alert` fixture gives `booked` with `serviceAlert.code "DELAYED_DELIVERY"` stored and a `service_alert` event.
3. **SF validation (400):** `create_order.400_errors` rejects `COURIER_VALIDATION_FAILED` 422 with `data.fields.recipient_phone`, `data.fieldSource "provider"` and `data.shipmentId`. The Shipment is `failed`, `active:false`, `error.httpStatus 400`. The Order courier is untouched.
4. **Local validation:** address of 491 chars rejects 422 with `fields["recipient.address"]`. There is no Shipment and no HTTP (no interceptor; net disabled).
5. **Not eligible:** a `Pending` order rejects `SHIPMENT_NOT_ELIGIBLE` with `data.reasons[0].code "ORDER_STATUS"`, and no Shipment exists.
6. **409 lock, sequential:** after case 1, a second `bookOne` rejects `SHIPMENT_EXISTS` 409 with `data.shipmentId` and `data.status "booked"`. No second HTTP.
7. **409 concurrency (FR-SH-3):**
   - nock create_order `.once()` with `.delay(300)` replying success.
   - `Promise.allSettled([bookOne(id), bookOne(id)])` gives one fulfilled `booked` and one rejected `SHIPMENT_EXISTS`.
   - Exactly one Shipment exists and `nock.isDone()` is true (one Steadfast call).
8. **401 pause:**
   - `create_order.401` rejects `COURIER_AUTH_FAILED` 502 with `data.shipmentId`, and that Shipment is `failed`.
   - The state has `authStatus "failed"`.
   - `bookOne` for a second eligible order then rejects `COURIER_AUTH_FAILED` with no HTTP and no new Shipment.
9. **429:** rejects `COURIER_RATE_LIMITED` 503 with `data.retryAt`. The state has `pauseReason "lockout"` and the Redis key pause is set. A second order is refused before HTTP.
10. **Suspended:** the `create_order.suspended` fixture rejects `COURIER_SUSPENDED` with `data.alert`, and the first order's Shipment is `failed`. `bookOne` for a second order also rejects `COURIER_SUSPENDED`, stopped by the client's provider pause, so no `create_order` request is made (net disabled, no interceptor). Its Shipment is inserted and then marked `failed` with `error.code "COURIER_SUSPENDED"`: the pause is only known inside the client call, after the lock.
11. **Timeout → unknown (FR-SH-4):** with `process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "100"` and nock `.delay(500)`, the result is `outcome "unknown"`. The Shipment is `unknown_booking`, `active:true`, `error.code "COURIER_UNAVAILABLE"`. A 500 reply and `create_order.duplicate` give the same, the latter with `error.code "COURIER_DUPLICATE_INVOICE"`.
12. **Finalize fails after Steadfast success:** `jest.spyOn(Order, "updateOne").mockRejectedValueOnce(new Error("boom"))` with the success fixture gives `outcome "unknown"`. The Shipment is `unknown_booking`, `error.code "FINALIZE_FAILED"`, `consignmentId` still null (the transaction rolled back), no `booking:booked` event, and the Order courier is untouched.
13. **Idempotent finalize:** calling `finalizeBooked(bookedShipment, sameResult)` again returns the document. The event count is unchanged and `Order.updateOne` is not called again (spy).
14. **Kill switches:** `COURIER_STEADFAST_ENABLED=false` rejects `COURIER_DISABLED` 503. `bookingEnabled:false` rejects the same. Neither creates a Shipment or makes HTTP.
15. **COD override:** `{codAmount:1000, codReason:"Paid 60 by bKash"}` sends `cod_amount: 1000`. The Shipment has `codOverride {original:1060, reason, by: owner}` and a `cod_override` event.
16. **Tenant isolation:** tenant B's `bookOne(A's order id)` rejects 404. B's state and Shipments stay empty. A's Shipment is invisible from B.
17. **No secrets:** across cases 1, 8 and 11, the captured console output (spy on all five methods), every thrown `err.message`, `JSON.stringify(err.data)` and every stored Shipment, ShipmentEvent and CourierApiLog document contain neither `TEST_KEYS.apiKey` nor `TEST_KEYS.secretKey`.

**TDD steps:** write the test, then `npx jest tests/integration/shipmentBooking.test.js` (fails: `bookOne` missing). Implement and run again (green). Then run `npx jest tests/integration/shipmentPreview.test.js tests/integration/shipmentModels.test.js` (green).

**Acceptance:**
- All cases pass.
- At most one Steadfast call per order lock.
- The Order gets the tracking code inside the same transaction as the Shipment.
- `orderStatus` is never changed.

**Commit:** `feat(courier): book one order with an index lock and a transactional finalize`

## Task 11: `reconcile` and `retry`

**Goal:** Resolve an `unknown_booking` (or a stuck `booking`) by invoice before ever re-sending (ADR-003, FR-SH-4). Let staff retry a `failed` booking on the same document and invoice (H13 core). Reconcile is a direct call this sprint (see Rulings).

**Files**
- Modify: `backend/src/service/couriers/shipment.service.js`
- Test: `backend/tests/integration/shipmentReconcile.test.js`

**Public interface (added)**
```js
const RECONCILE_MAX_TRIES = Number(process.env.COURIER_RECONCILE_MAX_TRIES) || 4;   // read per call
reconcile(shipmentId, { now = () => new Date() } = {})
  // → { result: "adopted" | "retried_booked" | "retried_unknown" | "failed" | "undetermined" | "skipped", shipment }
  // status ∉ {booking, unknown_booking} → "skipped" (no HTTP)
  // ctx = loadContext(); assertCanCall (throws propagate; shipment unchanged)
  // claim: findOneAndUpdate({_id, status ∈ {booking, unknown_booking}}, {$inc:{"reconcile.tries":1}, $set:{"reconcile.lastAt": now()}}, {new:true}); null → "skipped"
  // found = provider.findByInvoice({...ctx-for-provider, shipmentId, onCall}, shipment.invoice)
  //   found:true && consignmentId → finalizeBooked(shipment, {outcome:"booked", consignmentId, trackingCode:null, trackingLink:null,
  //        providerStatus: found.providerStatus, serviceAlert:null}, {source:"system"}) → "adopted"   (no create_order)
  //   found:true && !consignmentId, or found:null → "undetermined"
  //   found:false → sendAndSettle(shipment, inputFromSnapshot(shipment), ctx, {source:"system"})   // SAME invoice and payload
  //        booked → "retried_booked"; unknown → "retried_unknown"; validation reject → "failed" (error swallowed, result returned)
  // then: still booking/unknown_booking and reconcile.tries ≥ RECONCILE_MAX_TRIES →
  //   markFailed(shipment, {code:"COURIER_UNAVAILABLE", message:`Steadfast could not confirm this booking after ${tries} checks`}) → "failed"
  // set reconcile.lastResult = result
retry(shipmentId, { overrides = {}, actor = null, now } = {}) → { shipment, outcome: "booked" | "unknown" }
  // Shipment.findById → null: customError("Shipment not found", 404)
  // status !== "failed" → notEligible([{code:"NOT_FAILED", message:"Only a failed booking can be retried."}])
  // ctx; kill switches → courierDisabled(); assertCanCall
  // order reloaded; rebuild input with buildBookingInput(order, options, overrides) but invoice = shipment.invoice (never a new one);
  //   mapper invalid → validationFailed(fields, {shipmentId})  (shipment stays failed)
  //   order reasons other than RETRY_EXISTING (e.g. ORDER_STATUS, UNPAID_ONLINE_ORDER) → notEligible(reasons)
  // flip: findOneAndUpdate({_id, status:"failed"}, {$set:{status:"booking", active:true, error:null, ...snapshot, codOverride}}, {new:true})
  //   E11000 (another active shipment for the order) → shipmentExists(thatId, thatStatus); null (another retry won) → shipmentExists(_id, current status)
  // event {type:"note", source:"dashboard", text:"Booking retried", dedupeKey:`retry:${crypto.randomUUID()}`, actor}
  // → sendAndSettle(flipped, input, ctx, {actor, source:"dashboard", now})
```

**Test cases** (setup as Task 10; create the `unknown_booking` shipment by running case 11 of Task 10 inside each test, so the state is real)
1. **Timeout → unknown → reconcile adopts:**
   - After a timed-out booking, nock `GET /api/v1/status_by_invoice/SL-1A2B3C4D` replies with the `status_by_invoice` fixture, and `GET /api/v1/trackings_by_invoice/SL-1A2B3C4D` with `trackings`.
   - `reconcile(id)` gives `"adopted"`. The Shipment is `in_transit` (mapped from `pending`), `consignmentId "1424107"`, `trackingCode null`.
   - The Order has `courier.consignmentId "1424107"`.
   - No second `create_order` (net disabled, no interceptor).
2. **Not found → same invoice resent:**
   - `status_by_invoice` replies 404 `{message:"Not found"}`, then nock `.post("/api/v1/create_order", body)` captures the body and replies success.
   - The captured body deep-equals the first attempt's body (same `invoice "SL-1A2B3C4D"`, same COD and note).
   - The result is `"retried_booked"`.
3. **Undetermined:** `status_by_invoice` 503 ×3 gives `"undetermined"`, `reconcile.tries 1`, and the status is still `unknown_booking`.
4. **Exhausted:** with `COURIER_RECONCILE_MAX_TRIES=2`, two undetermined runs give `"failed"` on the second. The Shipment is `failed`, `active:false`, `error.code "COURIER_UNAVAILABLE"`.
5. **Stuck `booking`:** a Shipment left in `booking` (finalize failure of Task 10 case 12 sets `unknown_booking`; for this case, insert one directly with `status:"booking"`) is reconciled the same way.
6. **Skipped:** reconcile on a `booked` shipment gives `"skipped"` with no HTTP.
7. **Concurrent reconcile:** `Promise.all([reconcile(id), reconcile(id)])` with the adopt fixtures registered `.once()` each gives exactly one `booking:booked` event. The second returns `skipped` or `adopted` without a second Order write. Assert that the event count is 1 and that `nock.pendingMocks()` holds no unused `create_order`.
8. **Retry a failed booking:**
   - After a `create_order.400_errors` failure, fix the order's phone (`Order.updateOne`), then `retry(id)` with a success reply.
   - The result is `booked`, on the same Shipment `_id` and the same invoice; the sent body has the fixed phone.
   - Events include `"Booking retried"`.
9. **Retry guards:**
   - `retry` on a `booked` shipment rejects `SHIPMENT_NOT_ELIGIBLE` with `reasons[0].code "NOT_FAILED"`.
   - Two concurrent retries with one success interceptor give one `booked` and one `SHIPMENT_EXISTS`, and one HTTP call.
   - A retry while another active shipment exists for the order (inserted directly) rejects `SHIPMENT_EXISTS`.
10. **Retry while paused:** after `recordAccountEvent({type:"auth_failed"})`, `retry` rejects `COURIER_AUTH_FAILED` with no HTTP, and the shipment stays `failed`.
11. **Tenant isolation:** `reconcile` and `retry` on A's shipment id from tenant B give `"skipped"` and 404 respectively (not found in B), with no HTTP.

**TDD steps:** write the test, then `npx jest tests/integration/shipmentReconcile.test.js` (fails). Implement and run again (green). Then run `npx jest tests/integration/shipmentBooking.test.js` (green).

**Acceptance:**
- All cases pass.
- Reconcile never sends `create_order` before `status_by_invoice` answers "not found".
- Every re-send uses the stored invoice and payload.
- A retry never creates a second document.

**Commit:** `feat(courier): reconcile unknown bookings by invoice and retry failed ones on the same invoice`

## Task 12: Shipment routes H1, H2, H3, H9, H10, H11, H13 with validation and the `courierV2` gate; BUG-073 test

**Goal:** Expose the service through `/shipments` (internal-api-contracts §1–2). Joi comes first, the rollout flag gates every route, and the responses are 201/202/409/422/502/503. Add the passing BUG-073 test against the new path.

**Files**
- Create: `backend/src/validation/shipment.validation.js`
- Create: `backend/src/controller/shipment.controller.js`
- Create: `backend/src/routes/api/shipment.api.js`
- Create: `backend/src/middleware/courierV2.middleware.js`
- Modify: `backend/src/routes/index.js` (`_.use("/shipments", require("./api/shipment.api"));` right after `_.use("/courier", courierRoutes);`)
- Modify: `backend/src/middleware/checkPermission.middleware.js` (export `hasPermission`)
- Modify: `backend/src/service/couriers/shipment.service.js` (add `listReady`, `getShipment`, `listEvents`, `listByOrder`)
- Test: `backend/tests/integration/shipments.test.js`
- Modify: `backend/BUGS_FOUND.md` (BUG-073 row and section: append the annotation below; **do not** strike through)

**Validation (`shipment.validation.js`)**
```js
const objectId = joi.string().pattern(/^[0-9a-fA-F]{24}$/).messages({ "string.pattern.base": "Invalid id" });
const overridesSchema = joi.object({
  codAmount: joi.number().min(0).max(1000000),
  codReason: joi.string().trim().min(1).max(250).when("codAmount", { is: joi.exist(), then: joi.required(), otherwise: joi.forbidden() }),
  note: joi.string().allow("").max(480),
  deliveryType: joi.string().valid("home", "hub"),
  address: joi.string().trim().min(1).max(490),
  phone: joi.string().trim().max(20),            // format is checked by the mapper after normalisation
}).default({});
const bookOneSchema = joi.object({ orderId: objectId.required(), overrides: overridesSchema });
const previewSchema = bookOneSchema;
const retrySchema = joi.object({ overrides: overridesSchema });
const idParamSchema = joi.object({ id: objectId.required() });
const orderIdParamSchema = joi.object({ orderId: objectId.required() });
const readyQuerySchema = joi.object({ cursor: objectId, limit: joi.number().integer().min(1).max(100).default(25) });
module.exports = { bookOneSchema, previewSchema, retrySchema, idParamSchema, orderIdParamSchema, readyQuerySchema };
```

**Gate (`courierV2.middleware.js`)**
```js
// Hides /shipments from stores without the rollout flag (ADR-009). 404, not 403: the feature does not exist for them.
requireCourierV2 = asynchandeler(async (req, res, next) => {
  const values = (await settings.getSettings(getTenantId())).steadfast;
  if (values.courierV2 !== true) throw new customError("Not found", statusCodes.NOT_FOUND);
  next();
});
module.exports = { requireCourierV2 };
```
**`hasPermission(user, moduleName, action)`**: `isSuperAdminUser(user) || actionsForModule(user, moduleName).has(action)`. Add it to `module.exports`.

**Routes (`shipment.api.js`; static paths before `/:id`)**
| # | Method + path | Chain after `authGuard` | Controller | Success |
|---|---|---|---|---|
| H1 | `GET /shipments/ready` | `authorize("courier-delivery","view")`, `validate(readyQuerySchema,"query")`, `requireCourierV2` | `listReady` | 200 `{items:[{orderId, invoiceId, orderStatus, recipient:{name, phone, address}, codAmount, itemsCount, createdAt}], nextCursor}` |
| H2 | `POST /shipments/preview` | `authorize("courier-delivery","add")`, `validate(previewSchema)`, `requireCourierV2` | `preview` | 200 `previewBooking` result |
| H3 | `POST /shipments` | `authorize("courier-delivery","add")`, `validate(bookOneSchema)`, `requireCourierV2` | `book` | 201 `Shipment` (booked) / 202 `Shipment` (`unknown_booking`) |
| H11 | `GET /shipments/by-order/:orderId` | `authorize("order","view")`, `validate(orderIdParamSchema,"params")`, `requireCourierV2` | `listByOrder` | 200 `{items: Shipment[]}` newest first |
| H9 | `GET /shipments/:id` | `authorize("courier-delivery","view")`, `validate(idParamSchema,"params")`, `requireCourierV2` | `getOne` | 200 `Shipment`; 404 when not in this store |
| H10 | `GET /shipments/:id/events` | as H9 | `listEvents` | 200 `{items: Event[], trackingFetchedAt: null}` (DB only; oldest first) |
| H13 | `POST /shipments/:id/retry` | `authorize("courier-delivery","add")`, `validate(idParamSchema,"params")`, `validate(retrySchema)`, `requireCourierV2` | `retry` | 200 `Shipment` (booked) / 202 (`unknown_booking`) |

**Service additions**
```js
listReady({ cursor, limit })   // Order.aggregate: $match {orderStatus ∈ bookableStatuses(options.bookableFrom), ...(cursor ? {_id: {$lt: cursor}} : {})},
                               // $sort {_id:-1}, $lookup shipments (pipeline $match {$expr: {$eq: ["$order","$$id"]}, active: true}, $limit 1) as active,
                               // $match {active: {$size: 0}}, $limit limit+1 → rows; nextCursor = String(last _id) when more. (Sprint 3 adds q/from/to filters.)
getShipment(id)                // Shipment.findById(id).populate("createdBy","name").lean() → null: customError("Shipment not found", 404)
listEvents(id)                 // getShipment(id) first (404 rule), then ShipmentEvent.find({shipment:id}).sort({occurredAt:1, _id:1}).lean()
listByOrder(orderId)           // Shipment.find({order: orderId}).sort({createdAt:-1}).populate("createdBy","name").lean()
```

**Controller rules (`shipment.controller.js`)**
- `const can = (req) => (m, a) => hasPermission(req.user, m, a)`. Every Shipment goes out through `toShipmentDto(s, {provider: getProvider("steadfast"), can: can(req)})`.
- `book`:
  - `overrides.codAmount !== undefined && !hasPermission(req.user, "courier-delivery", "edit")` → `customError("Changing the COD amount needs the courier-delivery edit permission", 403)`.
  - Then `bookOne(orderId, {overrides, actor: {id: req.user._id, name: req.user.name}})`.
  - Message "Shipment booked" (201) or "Steadfast is slow to answer; we are checking the booking" (202).
  - `logAudit({req, action:"CREATE", entityType:"shipment", entityId, entityLabel: invoice, after:{status, invoice, consignmentId, codAmount, ...(codOverride ? {codOverride:{original, reason}} : {})}})`.
- `retry`: the same COD rule. `logAudit` `action:"UPDATE"`, `before:{status:"failed"}`, `after:{status}`. 200 or 202.
- Errors are thrown, never caught. The global handler sends `code` and `data`.

**Test cases** (`shipments.test.js`; `useIntegrationApp`; tenants `couriershop` (A, `courierV2:true`, keys, `baseUrl: TEST_BASE_URL`) and `othershop` (B, same settings); owner tokens; the fixture order in A; nock as before)
1. **Gate:** with `courierV2:false` all 7 routes answer 404 with the error envelope, even for the owner. Steadfast is not called.
2. **H3 happy path + contract:**
   - `POST /shipments {orderId}` answers 201 with `body.status "OK"`, `statusCode 201`, and a `data` with exactly the DTO keys, `status "booked"`, `trackingCode "15BAEB8A"`, `trackingUrl`.
   - One audit `CREATE` is queued with no key in it.
3. **BUG-073 (passing) `"records the tracking code after a successful booking through POST /shipments [BUG-073]"`:** 201, and `Order.courier.trackingId === "15BAEB8A"`, `courier.name "steadfast"`, `orderStatus "Confirmed"` (a valid enum value; the save that failed before now succeeds).
4. **H3 409 concurrency:**
   - Two parallel `POST /shipments` for one order, with nock `.once()` and `.delay(300)`.
   - Statuses sorted are `[201, 409]`. The 409 body has `code "SHIPMENT_EXISTS"` and `data.shipmentId` equal to the 201's `data.id`.
   - One Shipment, one Steadfast call.
5. **H3 422:**
   - Phone `"12345"` gives 422 `COURIER_VALIDATION_FAILED` with `data.fields["recipient.phone"]`, no Shipment and no HTTP.
   - A `Pending` order gives 422 `SHIPMENT_NOT_ELIGIBLE` with `data.reasons`.
   - `create_order.400_errors` gives 422 with `data.shipmentId`, and `GET /shipments/:id` then shows `status "failed"` and `actions.canRetry true`.
6. **H3 400 (Joi):** `{}` gives 400. `{orderId:"x"}` gives 400. `{orderId, overrides:{codAmount:5}}` (no reason) gives 400. `{orderId, overrides:{codReason:"x"}}` (no amount) gives 400.
7. **H3 401 pause:** `create_order.401` answers 502 `COURIER_AUTH_FAILED`. A second order then answers 502 with no HTTP.
8. **H3 202 + reconcile:**
   - With `COURIER_HTTP_WRITE_TIMEOUT_MS=100` and `.delay(500)`, the call answers 202 with `data.status "unknown_booking"` and `bucket null`.
   - `shipmentService.reconcile(id)` (inside `runForTenant`) with the adopt fixtures, then `GET /shipments/:id`, shows `consignmentId "1424107"`.
9. **H3 503:** `COURIER_STEADFAST_ENABLED=false` gives 503 `COURIER_DISABLED`.
10. **Permissions:**
    - A user with `courier-delivery: ["view"]` gets 403 on H2, H3 and H13 and 200 on H1 and H9.
    - A user with `["view","add"]` gets 403 when sending `overrides.codAmount`, and 201 without it.
    - A user with `order: ["view"]` only gets 200 on H11 and 403 on H9.
11. **H2:** answers 200 with `eligible:true`, a `payload` deep-equal to the fixture request, and no HTTP.
12. **H1:** Confirmed orders without a shipment are listed. A `Pending` order and the booked order are not. `limit=1` gives `nextCursor`, and the next page returns the rest. `limit=101` gives 400.
13. **H9 / H10 / H11:**
    - H9 returns the DTO.
    - H10 returns the events oldest first, with `trackingFetchedAt: null` and no HTTP.
    - H11 returns `{items:[…]}` with the failed attempt and the booked one, newest first.
    - A malformed id gives 400. An unknown ObjectId gives 404.
14. **H13 retry:** after a 400 failure, `POST /shipments/:id/retry` with a success reply answers 200 `status "booked"`, with the same `id` and invoice. A retry on a booked one gives 422 `SHIPMENT_NOT_ELIGIBLE`.
15. **Tenant isolation:**
    - B's owner gets 404 on `GET /shipments/<A's id>`, `/events` and `/retry`.
    - B's owner gets 404 on `POST /shipments {orderId: A's order}`, with no HTTP and no Shipment in either tenant.
    - B's `GET /shipments/by-order/<A's order>` gives `{items:[]}`, and B's `GET /shipments/ready` never lists A's orders.
16. **No secrets:** across cases 2, 7 and 8, no response body, captured console line or audit payload contains a key value.

**BUGS_FOUND.md** (row and section; no strikethrough): append to the BUG-073 row text ` — fixed for \`POST /shipments\` (Sprint 2); the legacy route keeps the bug until it is proxied in Sprint 3`. In the section, add `- **Fix (new path):** \`POST /shipments\` books through ShipmentService; the order save no longer writes \`orderStatus\`, and \`tests/integration/shipments.test.js\` "[BUG-073]" passes. The legacy \`test.failing\` in \`courier.test.js\` stays until the legacy route is proxied.`

**TDD steps:** write the test, then `npx jest tests/integration/shipments.test.js` (fails: 404 for unknown route). Implement and run again (green). Then run `npx jest tests/contract/routeMatrix.test.js tests/integration/courier.test.js tests/integration/rbac.test.js` (green). The route matrix must pass for every new route: 401 without a session, 403 without the permission, never 5xx for a malformed or unknown id or an empty body (the gate answers 404 for the matrix tenant). `openapi.test.js` fails until Task 14; that is expected, so do not edit it here.

**Acceptance:**
- All cases pass.
- Every route follows the chain order.
- No business rule lives in the controller beyond the COD permission check and response shaping.
- BUG-073 has a passing test on the new path.

**Commit:** `feat(courier): shipment booking, preview, retry and read routes behind the courierV2 flag`

## Task 13: Courier settings routes S1–S3 on the new client and integration state

**Goal:**
- Grow `GET /courier/settings/:courier` (S1) additively with health, capabilities and the editable list.
- Reset health when keys change (S2).
- Run the connection test (S3) through `steadfastClient`, so it honours the key pause and records health. A locked-out key is never sent to Steadfast (FR-CM-2, FR-CM-3, FR-CM-4, FR-CM-7).
- Response shapes the dashboard already reads stay identical. S4 is deferred (see Rulings).

**Files**
- Modify: `backend/src/controller/courierSettings.controller.js`
- Modify: `backend/src/settings/testers.js` (the `steadfast` tester and `runSettingsTest` options)
- Test: `backend/tests/integration/courierSettings.test.js` (add cases; existing ones keep their assertions)
- Test: `backend/tests/integration/settingsTesters.test.js` (only the steadfast case changes from mocking `axios.get` to nock, with the same assertions on headers and result)

**Changes**
```js
// testers.js
runSettingsTest(sectionKey, values, options = {})   // options passed to the tester as its 2nd argument;
  // on failure copies error.reason and error.retryAt (when present) into the result: {ok:false, error, reason?, retryAt?}
TESTERS.steadfast = async (s, { onAccountEvent = null } = {}) => {
  // createSteadfastClient({ baseUrl: s.baseUrl, apiKey: s.apiKey, secretKey: s.secretKey, onAccountEvent }).getBalance()
  // env.ok → { current_balance: Number(env.data.current_balance) }
  // thrown COURIER_AUTH_FAILED       → Error(STEADFAST_REJECTIONS[401]) with reason "AUTH_FAILED"
  // thrown COURIER_ACCOUNT_RESTRICTED → Error(STEADFAST_REJECTIONS[403]) with reason "RESTRICTED"
  // thrown COURIER_RATE_LIMITED       → Error(STEADFAST_REJECTIONS[429]) with reason "RATE_LIMITED", retryAt = err.data.retryAt
  // thrown COURIER_SUSPENDED          → Error("Steadfast has temporarily suspended this service.") with reason "UNREACHABLE"
  // !env.ok                           → Error(env.error.message || "Steadfast rejected the credentials") with reason "UNREACHABLE"
};  // axios is no longer used by this tester; other testers unchanged

// courierSettings.controller.js
viewOf(courier) adds (existing keys schema, values, connected unchanged):
  health: integrationState.toHealth(await integrationState.getState(courier),
          { providerSuspended: (await createPauseStore().getProviderSuspension(courier))?.message ?? null }),
  capabilities: getProvider(courier).capabilities(),
  editable: ownerFields(courier)
saveCourierSettings: when result.changes includes "apiKey" or "secretKey" → await integrationState.resetForNewKeys(courier)
testCourierSettings: result = runSettingsTest(courier, values, { onAccountEvent: integrationState.accountEventHandler(courier) });
  result.ok → await integrationState.recordSuccess(courier)
  response data unchanged in shape: {ok:true, detail:{current_balance}} | {ok:false, error, reason?, retryAt?}
```

**Test cases** (`courierSettings.test.js`, added; nock against `https://portal.packzy.com` as the file does today)
1. S1 has `health` deep-equal to `{authStatus:"unknown", lastSuccessAt:null, lastWebhookAt:null, lastSignedWebhookAt:null, pausedUntil:null, pauseReason:null, providerSuspended:null}`, `capabilities` equal to `steadfastProvider.capabilities()`, and `editable` equal to `["enabled","apiKey","secretKey"]`. `schema`, `values` and `connected` are unchanged (existing first case still green).
2. A successful test sets `health.authStatus "ok"` and a `lastSuccessAt` on the next S1. The data is still `{ok:true, detail:{current_balance:1250}}`.
3. A 401 test gives `{ok:false, reason:"AUTH_FAILED"}` with the existing message text, and S1 shows `authStatus "failed"` and `pauseReason "auth"`. A `PATCH` with a new `apiKey` resets it to `"unknown"`.
4. A 403 gives `reason "RESTRICTED"` and `authStatus "restricted"`.
5. **Locked out → no Steadfast call:**
   - A 429 test gives `reason "RATE_LIMITED"` with a `retryAt` about 60 min ahead.
   - A second test (no interceptor; net disabled except localhost) gives `reason "RATE_LIMITED"` again and makes no HTTP request.
   - S1 shows `pauseReason "lockout"` and `pausedUntil` equal to that `retryAt`.
6. Suspension: with `setProviderSuspension("steadfast", {message:"Parcel booking is temporarily suspended.", at})` set, S1 shows `health.providerSuspended` equal to that message. A test still reaches Steadfast, because reads continue.
7. Isolation: a 401 in `couriershop` leaves `othershop`'s S1 health at `"unknown"`.
8. The existing "stops repeated tests before Steadfast locks the key" case still answers 429 on the 6th call (express limiter unchanged).
9. No response, audit payload or console line contains a key value (extend the existing assertion to the new cases).

**TDD steps:** add the cases, then `npx jest tests/integration/courierSettings.test.js tests/integration/settingsTesters.test.js` (new cases fail). Implement and run again (green). Then run `npx jest tests/integration/platformSettingsApi.test.js tests/integration/sellerSettingsRemoved.test.js tests/integration/integrationConfig.test.js` (green).

**Acceptance:**
- All cases pass.
- The dashboard's `SteadfastSettings.test.tsx` contract (`schema`, `values`, `connected`, `{ok, detail|error}`) is unchanged.
- `testers.js` no longer calls Steadfast with axios directly.
- A locked-out key is never sent.

**Commit:** `feat(courier): settings show Steadfast health and test through the courier client`

## Task 14: OpenAPI, env sample, coverage gates and the Sprint 2 gate

**Goal:** Document the new routes in the generated OpenAPI (keeping curated detail through regeneration), record the new env vars, lock coverage on the money and idempotency code, and prove the sprint is green end to end. Code fixes for failures go back into the task that owns them.

**Files**
- Modify: `backend/tests/scripts/generateInventory.js` (add `OVERRIDES` entries, plus `successResponses` support)
- Regenerate: `backend/docs/openapi.yaml`, `backend/tests/TEST_INVENTORY.md` (`npm run test:inventory`)
- Modify: `backend/.env.sample` (append a commented `# Courier (Steadfast)` block)
- Modify: `backend/jest.config.js` (per-file `coverageThreshold` entries)

**Generator change:** an override may carry `successResponses: ["202"]`, emitted as `"202": { $ref: "#/components/responses/Success" }` right after the 200/201 lines. Existing overrides are unchanged.

**OVERRIDES to add** (tag `shipments` for every `/shipments` route)
| Key | summary | body / query | successResponses | extraResponses |
|---|---|---|---|---|
| `GET /shipments/ready` | Orders that can be booked with Steadfast (cursor) | query `cursor` (string), `limit` (integer 1–100) | — | — |
| `POST /shipments/preview` | Preview the Steadfast payload and validation for one order (no Steadfast call) | body `{ type: object, required: [orderId], properties: { orderId: { type: string }, overrides: { type: object } } }` | — | `422` |
| `POST /shipments` | Book one order with Steadfast | same body | `202` | `409`, `422`, `502`, `503` |
| `GET /shipments/by-order/{orderId}` | Shipments of one order | — | — | — |
| `GET /shipments/{id}` | One shipment | — | — | — |
| `GET /shipments/{id}/events` | Shipment timeline (stored events) | — | — | — |
| `POST /shipments/{id}/retry` | Retry a failed booking with the same invoice | body `{ type: object, properties: { overrides: { type: object } } }` | `202` | `409`, `422`, `502`, `503` |
| `GET /courier/settings/{courier}` | The store's courier connection: form, masked keys, health, capabilities | — | — | — |
| `POST /courier/settings/{courier}/test` | Test the saved keys (Steadfast balance); never sends a locked-out key | — | — | — |

**`.env.sample` block** (values are the defaults; comments explain each): `COURIER_STEADFAST_ENABLED=true`, `COURIER_HTTP_READ_TIMEOUT_MS=15000`, `COURIER_HTTP_WRITE_TIMEOUT_MS=30000`, `COURIER_HTTP_BULK_TIMEOUT_MS=60000`, `COURIER_STEADFAST_LOCKOUT_PAUSE_MIN=60`, `COURIER_STEADFAST_RPM_PER_KEY=800`, `COURIER_RECONCILE_MAX_TRIES=4`, `COURIER_LOG_RETENTION_DAYS=30`, `COURIER_PROBE_CRON=*/10 * * * *`.

**Coverage thresholds** (under a comment `// Courier (Sprint 2): booking, idempotency and health`)
```js
"./src/service/couriers/shipment.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/bookingInput.js": { lines: 95, branches: 90 },
"./src/service/couriers/shipmentDto.js": { lines: 95, branches: 90 },
"./src/service/couriers/courierErrors.js": { lines: 95 },
"./src/service/couriers/courierIntegrationState.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/courierApiLog.service.js": { lines: 95, branches: 85 },
```

**Steps**
1. Edit the generator, then run `npm run test:inventory` (from `backend/`). Run `npx jest tests/contract`: `openapi.test.js` (every route documented, permissions and security recorded), `routeMatrix.test.js` and `envelope.test.js` are all green. Spot-check that `docs/openapi.yaml` has `x-permission: "courier-delivery:add"` and a `"202"` Success response on `POST /shipments`.
2. `git status`: only this sprint's files are changed, plus untracked `plan/` and `courier-api-report.md`. `git log --oneline -14` shows Tasks 1–13 on `developement`.
3. Backend `npm test`. Record passed, failed and skipped counts per suite. Every new or changed file in this sprint must pass. A failure outside courier code is proven pre-existing by re-running it on the commit before Task 1 (read-only `git worktree`), and listed separately.
4. `npm run test:coverage`: the global thresholds, the Sprint 1 courier thresholds and the new Sprint 2 ones pass. If a file is under, add tests in its own test file (no `istanbul ignore`, no lowering).
5. Secret and wiring scans:
   - `grep -rn "require(\"axios\")" backend/src/service/couriers` shows only `steadfastClient.js` and the legacy `steadFast/SteadFastCourier.js` / `PathaoCourier.js` / `PathaoAuth.js`.
   - `grep -rn "require(\"axios\")" backend/src/settings/testers.js` still matches (the other testers use it); its steadfast tester does not call `axios`.
   - `grep -rln "models/" backend/src/service/couriers/providers` is empty.
   - `grep -rn "rawResponse" backend/src/service/couriers/shipment.service.js` is empty.
6. No UI change: `git diff <commit before Task 1>..HEAD --stat -- dashbaord/` is empty. The dashboard is untouched, so no dashboard run is needed. If any task did touch `dashbaord/`, run `npm test` and `npx tsc -b` there and report them.
7. Report a table in your hand-off: suite → passed, failed, skipped, duration. Include the new-test count per file, the coverage per Sprint 2 file, and the acceptance criteria mapping (FR-CM-2 → courierSettings cases; FR-CM-3 → S3 cases; FR-CM-4 → Task 5 case 3 + Task 10 case 14; FR-SH-2 → Task 10 case 1 + Task 12 case 2; FR-SH-3 → Task 10 case 7 + Task 12 case 4; FR-SH-4 → Task 11 cases 1–4 + Task 12 case 8; FR-SH-7 → Task 10 case 4 + Task 12 case 5; FR-SH-8 → Task 9 case 4).

**Acceptance:**
- All suites are green, apart from proven pre-existing failures.
- The OpenAPI documents every new route.
- Coverage gates are met.
- No dashboard change.
- BUG-073 passes on the new path.

**Commit:** `docs(openapi): shipment routes and courier settings health; courier env sample and coverage gates`

## Deferred

| Item | Why deferred | Target |
|---|---|---|
| S4 `POST /courier/settings/steadfast/webhook-token`, `webhookTokenPrevious` / `webhookTokenRotatedAt`, webhook route rewrite, CourierWebhookEvent writers | Owner decision 2026-12-22: webhooks deferred | Webhook sprint (Sprint 5) |
| Booking defaults (`defaultNote`, `defaultDeliveryType`, `bookableFrom`) seller-editable | Ships with the Settings page so no UI changes in Sprint 2 | Sprint 3 |
| `reconcile` BullMQ job (delays 1/2/5/10 min), automatic enqueue on `unknown_booking`, the shared cron-lock helper | Queue/worker infrastructure is Sprint 3 | Sprint 3 |
| Real Redis token-bucket rate limiter `p:courier:steadfast:rl:<keyHash>` | One call per click in Sprint 2 (see Rulings) | Sprint 3 |
| H1 filters (`q`, `from`, `to`, status) and the eligibility column for ineligible rows | Sprint 3 Ready-to-Ship page | Sprint 3 |
| H4–H8, H12, H14–H19, S5, F1–F4 | Later sprints by design | Sprints 4–5 |
| Order status change on booking / sync (`autoUpdateOrderStatus`, `changeOrderStatus` caller) | Q3 off; sync service | Sprint 5 |
| Legacy `/courier/steadfast-*` proxy to ShipmentService (fixes BUG-073 for the legacy route) | FR-MG-2 transition | Sprint 3 |
| Block order delete while an active shipment exists (R16) | Touches the order controller; not needed until shipments are live | Sprint 4 |
| Two tenants sharing one Steadfast key (R7 key-hash uniqueness check at save) | Needs a cross-tenant read on settings save; no live tenants on v2 yet | Sprint 3 |
| Migration 022 backfill of legacy shipments, 023 permission grants | Need Q14 answered and GA plan | Sprints 3–4 |

## Non-code items (owner / ops follow-ups; not blocking)

| Item | Owner |
|---|---|
| **Rehearse migration 021 on a copy of UAT data** (`npm run migrate -- --tenant <slug>` per tenant; check the `migrations` collection result and `conflicts: []`) before production | DevOps |
| **Explain-plan check on the perf DB** (`npm run perf:up`, seed, then explain the scheduler query `{active:true, "sync.nextPollAt": {$lte: now}}`, `Shipment.findOne({order, active:true})` and `Order.findOne({invoiceId})`; expect IXSCAN, as Task 4 checks locally) | BE + DevOps |
| Turn `courierV2` on for the internal UAT tenant only (platform console, steadfast section) when Sprint 3 UI lands; keep `bookingEnabled` off except for controlled tests (Q1) | Platform operator |
| KYC approval (R18) and the test account (Q1) before any real `create_order` | Owner / PO |
| Q13 / Q14 (callback host, which account the live keys belong to) still gate real tests and the 022 backfill | Owner |
| Confirm Mongo encryption at rest and backup encryption (R9; keys are plain text, Q12) | DevOps |

### Critical Files for Implementation
- /home/desktop/Desktop/velor/backend/src/service/couriers/shipment.service.js (new; uses /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastProvider.js, /home/desktop/Desktop/velor/backend/src/utils/transaction.util.js and /home/desktop/Desktop/velor/backend/src/integrations/config.js)
- /home/desktop/Desktop/velor/backend/src/models/shipment.model.js (new; index order vs /home/desktop/Desktop/velor/backend/src/tenancy/tenantPlugin.js)
- /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastClient.js (onCall hook)
- /home/desktop/Desktop/velor/backend/src/lib/GlobalErrorHandeler.js (courier `data` in production)
- /home/desktop/Desktop/velor/backend/tests/contract/routeMatrix.test.js and /home/desktop/Desktop/velor/backend/tests/scripts/generateInventory.js (every new route must pass the matrix and be documented)
