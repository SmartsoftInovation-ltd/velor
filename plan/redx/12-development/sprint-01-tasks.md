# Sprint 01 — RedX provider foundation: pure modules, fixtures, client, sandbox gate (implementation tasks)

> Spec: [../08-sprints/sprint-01.md](../08-sprints/sprint-01.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) §1–2, §6, [../04-api-guide/api-matrix.md](../04-api-guide/api-matrix.md), [../04-api-guide/endpoints/](../04-api-guide/README.md), [../04-api-guide/business-rules/field-validation.md](../04-api-guide/business-rules/field-validation.md), [../04-api-guide/business-rules/status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md), [../04-api-guide/request-response/errors.md](../04-api-guide/request-response/errors.md), [../04-api-guide/webhooks/README.md](../04-api-guide/webhooks/README.md), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md), ADRs [RDX-002, 005, 006, 007, 015](../11-risk-and-decisions/architecture-decisions.md). Pattern to copy: Steadfast [sprint-01-tasks](../../steadfast/12-development/sprint-01-tasks.md) and `backend/src/service/couriers/providers/steadfast/*`.

## Global Constraints

- **Branch `developement`.** Never push or touch `main`. Commit only your task's files; never `plan/` or `courier-api-report.md`.
- **Precondition:** Sprint 00 committed (`git log` shows the RedX settings commit). Otherwise stop and report.
- **Nothing user-visible.** No routes, models, migrations, jobs, workers, React pages. Pure modules, the client, the provider, fixtures, the manual sandbox script and dashboard types only.
- **Layering:** no Mongo or model import under `providers/**`; no `axios` outside `redxClient.js`; Redis only through `courierPauseStore` (platform keys `p:courier:redx:…`, hashed token).
- **Secrets:** the token never appears in logs, thrown messages, `error.data`, return values or fixtures. Never log an axios response/config/request/error object. Log only through `logCall({provider: "redx", operation, httpStatus, ms, shipmentId, errorCode, attempt})`; every console argument a string.
- **Operation names:** `create_parcel`, `update_parcel`, `parcel_info`, `parcel_track`, `areas`, `pickup_stores`, `pickup_store_info`, `create_pickup_store`, `charge_calculator`.
- **RedX facts (S4) — use exactly:** header `API-ACCESS-TOKEN: Bearer <token>`; paths in the [api-matrix](../04-api-guide/api-matrix.md); create returns `{tracking_id}`; PATCH body `{entity_type: "parcel-tracking-id", entity_id, update_details: {property_name: "status", new_value: "cancelled", reason}}` → `{success, message}`; info `{parcel:{…}}`; track `{tracking:[{message_en, message_bn, time}]}`; areas `{areas:[…]}`; stores `{pickup_stores:[…]}` / `{pickup_store:{…}}`; create store returns the object unwrapped; charge `{deliveryCharge, codCharge}`.
- **Nothing beyond S4 is a fact.** Where S4 is silent, implement the default in [unverified-information](../04-api-guide/unverified-information.md) and keep it easy to change (one constant or one env).
- **HTTP rules:** 401 → `COURIER_AUTH_FAILED` (502), pause token reason `auth` (until cleared by a settings save, so use a long TTL such as 30 days and clear on save in Sprint 02), never retried. 403 → `COURIER_ACCOUNT_RESTRICTED` (502). 429 → `COURIER_RATE_LIMITED` (503, `data.retryAt`), pause for `Retry-After` or `COURIER_REDX_429_PAUSE_MIN` (5). Reads: 3 attempts on network error/5xx/non-JSON, `500 ms × 2^(n-1)` + jitter 0–249 ms, `Retry-After` honoured, cap 10 s. Writes: one attempt; 5xx/timeout/non-JSON/2xx failing the success test → `uncertain: true`. Timeouts: `COURIER_HTTP_READ_TIMEOUT_MS` (15 s), `COURIER_HTTP_WRITE_TIMEOUT_MS` (30 s).
- **Environment guard:** the client refuses (`COURIER_NOT_CONFIGURED`) when `ctx.environment === "sandbox"` and the base URL host does not start with `sandbox.`, or `live` and it does.
- **Weight:** input `weightGrams` integer; `weightUnit` argument `"g"` (default, send `String(Math.max(1, Math.round(g)))`) or `"kg"` (send `String(Math.round(g) / 1000)`, up to 3 decimals). The provider reads `process.env.COURIER_REDX_WEIGHT_UNIT` once per call.
- **Status rules:** exactly the [mapping table](../04-api-guide/business-rules/status-lifecycle.md#mapping-table); unknown/null/number/empty → `exception`/`exception`, `recognised: false`, never throws; require-time guard.
- **Error codes:** existing set plus `REDX_AREA_REQUIRED`, `REDX_PICKUP_STORE_REQUIRED` (422) from the mapper's `fields`.
- **No new npm dependency.** `axios`, `crypto`, `nock`, `jest`.
- **TDD in every task**; coverage gates added to `backend/jest.config.js` for each new file: mapper/status/response/webhook lines 95 branches 90; client/provider lines 95 branches 85.
- **Commits** end with the Co-Authored-By line given in your dispatch.

## Task 1: Fixtures from S4

Files: `backend/tests/fixtures/redx/index.js`, `create_parcel.request.json`, `create_parcel.success.json`, `update_parcel.cancel.request.json`, `update_parcel.accepted.json`, `parcel_info.pickup_pending.json`, `parcel_track.json`, `areas.json`, `pickup_store.created.json`, `pickup_stores.json`, `pickup_store_info.json`, `charge_calculator.json`, `webhook.delivered.json`, `webhook.partial.json`, `backend/tests/unit/redxFixtures.test.js`.

Copy the shapes from [S4](../04-api-guide/sources/courier-api-report-2026-12-22-redx.md) with fictional names/phones/addresses (S4's own examples are redacted). Test: every fixture parses, has the keys S4 shows, and contains no `eyJ` and no 11-digit phone other than `017000000xx` placeholders.

## Task 2: `CourierProvider` interface extensions

Files: `backend/src/service/couriers/providers/CourierProvider.js`, `backend/tests/unit/courierProvider.test.js` (new) and existing `courierProviderRegistry.test.js`.

Add the six methods (default `ACTION_NOT_SUPPORTED`), `mapStatus(providerStatus, extra = {})`, capability flags `reconcileByInvoice: false`, `areas: "none"`, `pickupStores: "none"`, and the JSDoc for the new `BookingInput` fields and provider-shaped `credentials`. Add `reconcileByInvoice: true` to `SteadfastProvider.capabilities()`. Run every `steadfast*.test.js`: unchanged and green.

## Task 3: `redxStatus.js`

Tests first for every table row, the `delivery_type` composites, `paid` → `{flagOnly: true, settlement: "paid", recognised: true}` with no `status`, `agent-area-change` → `attention: "area_change"`, case/whitespace normalisation, and unknown inputs. Export `REDX_STATUSES`, `REDX_DELIVERY_TYPES`, `mapStatus`.

## Task 4: `redxMapper.js`

Tests then code for `validate`, `toCreateParcelPayload(input, {weightUnit})`, `toCancelPayload(trackingId, reason)`, `toPickupStorePayload(input)`, `toChargeQuery(input)`, following [field-validation](../04-api-guide/business-rules/field-validation.md) and [create-parcel](../04-api-guide/endpoints/create-parcel.md). Field types as the S4 field table (strings for `cash_collection_amount`, `parcel_weight`, `value`, `pickup_store_id`); keep the type choice in one `FIELD_TYPES` constant so the sandbox result (RU2) is a one-line change. Missing area → `fields.destination = "Choose a RedX delivery area"`; missing store → `fields.pickupStoreId`.

## Task 5: `redxResponse.js`

Per-operation success tests and the classification table in [errors](../04-api-guide/request-response/errors.md); message extraction order; scrubbed and cut to 300 characters; `networkFailure(code)` for axios error codes. `uncertain` only for the three write operations.

## Task 6: `redxWebhook.js`

`parseWebhook(body)` (strings trimmed; unknown keys ignored; `occurredAt` from ISO, epoch seconds (10 digits) or milliseconds (13 digits), else `null`), `dedupeKey(body)` (sha256 hex of `tracking_number|status|timestamp`), `tokenMatches(given, {current, previous, previousValidUntil}, now)` with `crypto.timingSafeEqual`, false on any missing value or length mismatch.

## Task 7: `redxClient.js`

`createRedxClient({baseUrl, accessToken, environment, shipmentId, pauseStore, rateLimiter, timeouts, sleep, random, now})` with methods `createParcel`, `updateParcel`, `parcelInfo`, `parcelTrack`, `areas(filter)`, `pickupStores`, `pickupStoreInfo(id)`, `createPickupStore`, `chargeCalculator(query)`. `nock` tests: exact header; path encoding (`encodeURIComponent` on ids); every rule in Global Constraints; a log-capture test proving no token in output; pause store consulted before every call (paused → fail fast without HTTP). Rate limiter: `createRateLimiter({rpm: Number(process.env.COURIER_REDX_RPM_PER_TOKEN) || 30})` (stub stays a stub).

## Task 8: `redxProvider.js` + registry

`class RedxProvider extends CourierProvider` with `name` `"redx"`, `capabilities()` per [api-matrix](../04-api-guide/api-matrix.md#capability-flags-for-redxprovidercapabilities), `validate`, `book` (booked/rejected/unknown like `steadfastProvider.book`; `consignmentId = trackingCode = tracking_id`, `providerStatus: "pickup-pending"` marked `assumed: true`), `getStatus` (info → `{providerStatus, deliveryType, deliveryCharge, codAmount, areaId, weight, ...mapStatus}`), `getTracking`, `cancel` (`{accepted, message}`; `success !== true` → `rejected` with message), `listAreas`, `listPickupStores`, `getPickupStore` (null on 404), `createPickupStore`, `quoteCharge`, `parseWebhook`, `mapStatus`. `bookMany` and `findByInvoice` stay not supported. Add `redx` to `BUILT_IN` in `providers/index.js`; registry test lists `["redx", "steadfast"]`.

## Task 9: Sandbox check script (manual)

File: `backend/scripts/redx-sandbox-check.js`. Usage `node scripts/redx-sandbox-check.js --tenant <slug> [--only G4]`. Reads the tenant's `redx.sandboxToken` through the settings service inside `runForTenant`; refuses to run if the mode's base URL is not the sandbox host; runs G1–G11 from [testing-strategy §4](../07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate) through `redxProvider`; prints `PASS/FAIL/INFO` lines with no token, no phone and no address; writes scrubbed bodies to `backend/tests/fixtures/redx/sandbox/<check>.json`. Not run in CI (no test calls it); add a unit test only for its scrub function.

## Task 10: Dashboard types

File: `dashbaord/src/components/courier/types.ts` (+ a type test if the folder has one). Add `RedxStatus`, `RedxDeliveryType`, `CourierEnvironment = "sandbox" | "live"`, capability fields `reconcileByInvoice`, `areas`, `pickupStores`, `cancel`, `chargeQuote`. `npx tsc -b` green.

## Task 11: Owner/QA — run the gate

With the owner's test-account sandbox token saved in a local tenant: run the script, paste the PASS/FAIL table into [unverified-information](../04-api-guide/unverified-information.md) (close RU1, RU2, RU3, RU5, RU8, RU10, RU13–RU16, RU19, RU21, RU22, RU24 as far as the results allow), commit scrubbed captures as fixtures, and adjust `FIELD_TYPES` / weight unit / status table if needed (with tests). The owner then decides `COURIER_REDX_WEIGHT_UNIT`.

## Task 12: Full suites and commit

Backend `npm test` (coverage gates included), dashboard `npm test` + `npx tsc -b`. One commit per task is preferred, e.g. `feat(courier): map RedX statuses to shipment statuses (RDX-015)`.
