# Pathao Sprint 01 — Pure provider, client, token manager (implementation tasks)

> Spec: [../08-sprints/sprint-01.md](../08-sprints/sprint-01.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md), [../04-api-guide/api-matrix.md](../04-api-guide/api-matrix.md), [../04-api-guide/business-rules/field-validation.md](../04-api-guide/business-rules/field-validation.md), [../04-api-guide/business-rules/status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md), [../04-api-guide/webhooks/README.md](../04-api-guide/webhooks/README.md), [../04-api-guide/request-response/errors.md](../04-api-guide/request-response/errors.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (PTH-002 … PTH-012). Pattern to copy: the built Steadfast tasks ([../../steadfast/12-development/sprint-01-tasks.md](../../steadfast/12-development/sprint-01-tasks.md)) and code under `backend/src/service/couriers/providers/steadfast/`.

## Global Constraints

- **Branch `developement`.** Never push or touch `main`. Commit only your task's files; never `plan/` or `courier-api-report.md`.
- **Precondition:** Pathao Sprint 00 committed (no token log in `PathaoCourier.js`).
- **Nothing user-visible.** No routes, models, migrations, jobs, settings fields or React pages. Legacy `PathaoCourier.js`, `PathaoAuth.js`, `pathaoTokenStore.js`, `courierCityZone.js` stay untouched.
- **No Mongo, no models** under `providers/**`. Redis only through injected clients (tests use an in-memory fake with `get/set/del` and `set(..., "NX", "PX", ms)`).
- **Secrets.** Tokens, `client_secret`, `password`, webhook secrets never appear in logs, thrown messages, `error.data`, return values or fixtures with real values. Only log format: `[Courier:pathao] <operation> <httpStatus|ERR> <ms>ms shipment=<id|->` (+ ` code=` / ` attempt=`). Every console argument is a string.
- **No axios outside `pathaoClient.js`.** No new npm dependencies (`axios`, `crypto`, `nock`, `jest` only).
- **Never call a real Pathao host.** `nock.disableNetConnect()` in every test file.
- **Pathao limits (S4), exact.** name 3–100; phone `^01[3-9]\d{8}$` after normalisation; secondary phone same, optional; address 10–220; weight 0.5–10 kg; COD integer ≥ 0 (`Math.round`, PQ3 default), max `PATHAO_MAX_COD` (100000); `delivery_type ∈ {48,12}`; `item_type ∈ {1,2}`; `item_quantity` integer ≥ 1; `recipient_city/zone/area` positive integers or **absent** (never `null`).
- Coverage: add `providers/pathao/{pathaoResponse,pathaoMapper,pathaoStatus,pathaoWebhook}.js` to the ≥ 95 % gate in `backend/jest.config.js`.

## Task 1: Fixtures from S4

**Files:** `backend/tests/fixtures/pathao/index.js`, JSON files listed in [folder-structure](../07-implementation-plan/folder-structure-proposal.md), `webhooks/<event>.json` × 24; test `backend/tests/unit/pathaoFixtures.test.js`.

Build every body from the examples in [the S4 copy](../04-api-guide/sources/courier-api-report-2026-12-22-pathao.md) with placeholder ids (`DL0000000001`, store `130820`). Webhook files: common fields + the extras in [events.md](../04-api-guide/webhooks/events.md). Export `TEST_CREDS = {clientId:"cid-test", clientSecret:"csecret-test-0000", username:"owner@example.test", password:"pw-test-0000"}` and `TEST_WEBHOOK = {secret:"whsec-test", integration:"int-test-000000000000000000000000000"}` (36 chars).

**Tests:** `loadFixture(name)` returns parsed JSON; unknown name throws; 24 webhook fixtures, each with a distinct `event`; three return fixtures carry `return_consignment_id`; no file contains a value from the real report (`test@pathao.com` excluded too).

**Commit:** `test(courier): add Pathao fixtures from the portal guide (S4)`

## Task 2: Interface extension (PTH-002)

**Files:** `providers/CourierProvider.js`, `providers/steadfast/steadfastProvider.js` (capabilities only), `backend/tests/unit/courierProviderRegistry.test.js`, `backend/tests/unit/steadfastProvider.test.js`.

- `DEFAULT_CAPABILITIES` gains `statusSource:"poll"`, `locations:false`, `stores:false`. Document `bulk: "sync"|"async"|"queued"|"none"`.
- New default methods throwing `ACTION_NOT_SUPPORTED`: `testConnection`, `listStores`, `createStore`, `lookupLocations`, `quoteCharge`. `webhookResponseHeaders()` returns `{}`; `nextPollDelay()` returns `null`.
- JSDoc: `CourierContext.credentials` provider-shaped; `environment?`, `storeId?`; `BookingInput` additions from [backend-design §1.2](../05-architecture/backend-design.md#12-bookinginput-additions-ignored-by-steadfast).
- Steadfast capabilities add `statusSource:"poll", locations:false, stores:false`.

**Tests:** new defaults; Steadfast capability snapshot updated; every existing test still passes.

**Commit:** `feat(courier): extend the provider contract for OAuth couriers, stores, locations and quotes`

## Task 3: `pathaoResponse.js` (pure)

`normalizeResponse({operation, httpStatus, body})` → `{ok, httpStatus, data, error:{code,message,fields,retryable}|null, uncertain}` per [errors.md](../04-api-guide/request-response/errors.md); `networkFailure(code)`; `stripTags(text)`. Writes (`create_order`, `bulk_order`, `create_store`) set `uncertain:true` on 5xx / network / 2xx-without-expected-data. issue-token bodies are recognised without the envelope.

**Tests:** one per table row; `<br>` stripped; HTML gateway page on 502 → `COURIER_UNAVAILABLE`; 200 create without `consignment_id` → `uncertain`.

**Commit:** `feat(courier): normalise Pathao responses into the shared envelope`

## Task 4: `pathaoMapper.js` (pure)

`validate(input)` → `{ok, fields}`; `toCreateOrderPayload(input)` → `{ok, payload}|{ok:false, fields}`. Rules: Global Constraints + [field-validation](../04-api-guide/business-rules/field-validation.md). Address < 10 chars gets `, <district>` appended when `input.district` is given. Returns `codOverride` when rounding changed the amount.

**Tests:** both edges of every limit; `+8801712345678` → `01712345678`; null/0/undefined city → key absent; `weightKg: 0.3` → 0.5 with note; `weightKg: 10.01` → refused; prepaid → 0; `1249.5` → 1250 with `codOverride`; payload deep-equals `create-order.json` request fixture.

**Commit:** `feat(courier): map bookings to Pathao order payloads, refusing values Pathao would reject`

## Task 5: `pathaoStatus.js` (pure)

`EVENT_TABLE` (24 rows) and `SLUG_TABLE` (`Pending`) exactly as [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md); `mapEvent(event)` → `{status|null, bucket|null, final, rank, flags, returnStage?, recognised}`; `mapStatus(slug)`; `shouldApply(current, incoming)` (rank, then `timestamp`). Require-time check against `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS` (copy `steadfastStatus.js:267-272`).

**Tests:** every event; `order.updated`/`order.paid`/`store.*` → `status:null`; unknown → `recognised:false`, no throw; `shouldApply` for lower rank, equal rank older/newer, return after final.

**Commit:** `feat(courier): map Pathao webhook events and slugs to shipment statuses (PTH-007)`

## Task 6: `pathaoWebhook.js` (pure)

`verify(headers, {secret, previousSecret, previousUntil, now})` → boolean via `secretEquals` (`backend/src/utils/secretCompare.js`), header name case-insensitive; `parse(body)` → parsed shape in [events.md](../04-api-guide/webhooks/events.md#parsed-shape-pathaowebhookparse-output) (never throws); `dedupeKey(body)` → sha256 hex of `event|consignment_id or store_id|timestamp|return_consignment_id`; `responseHeaders({integration, secret})` → header object (integration falls back to secret).

**Tests:** missing / wrong / right / previous-within-48 h / previous-expired; each fixture parses; non-object body → `type:"unrecognised"`; dedupe key equal for re-ordered JSON keys.

**Commit:** `feat(courier): verify and parse Pathao webhooks (PTH-006)`

## Task 7: `pathaoTokenManager.js`

Per [backend-design §3](../05-architecture/backend-design.md#3-token-manager). Injected: `redis`, `issue({grant, ...})` function (the client's raw token call), `now`, `sleep`, `pauseStore`. Exports `credHash(ctx)`, `createTokenManager(deps)` → `{getAccessToken(ctx), invalidate(ctx), forget(tenantId, hash)}`.

**Tests:** cache hit; < 24 h left → refresh; refresh 401 → password grant once; both 401 → `COURIER_AUTH_FAILED` and pause set; 10 concurrent calls → exactly one `issue` call; lock held by another → waits then reads; Redis throws → issues directly, no throw; key contains tenant id and hash; switching `environment` gives a different hash; captured logs have no token.

**Commit:** `feat(courier): Pathao token manager with early refresh and single-flight lock (PTH-003)`

## Task 8: `pathaoClient.js`

Per [backend-design §2](../05-architecture/backend-design.md#2-pathao-client). Base URLs from env with the two S4 defaults; `environment` outside `{sandbox, live}` → `COURIER_NOT_CONFIGURED`. Functions as listed there. Uses `logCall`, `createPauseStore`, `createRateLimiter` (stub), `normalizeResponse`.

**Tests (nock):** bearer header present; issue-token body never logged; 401 → `invalidate` + one repeat; second 401 → `COURIER_AUTH_FAILED`; 429 → pause stored, next call refused before HTTP; create timeout → `{ok:false, uncertain:true}` and **one** request recorded; reads retry 3× on 503; `createOrdersBulk` rejects 0 or 51 items; URL-encodes `consignment_id`.

**Commit:** `feat(courier): add Pathao HTTP client with token handling, timeouts and redaction`

## Task 9: `pathaoLocations.js` and `pathaoProvider.js` + registry

- Locations: cached `cities/zones/areas` (keys in [database-design §4](../05-architecture/database-design.md#4-redis-keys)), `matchCity(name, cities)` with trim + case-fold + alias table.
- Provider: `name "pathao"`, `capabilities()` per [backend-design §1.4](../05-architecture/backend-design.md#14-capabilities); `validate`, `book`, `bookMany` (sequential with concurrency 2, returns map by invoice), `getStatus` (order info), `testConnection`, `listStores`, `lookupLocations`, `quoteCharge`, `verifyWebhook`, `parseWebhook`, `webhookResponseHeaders`, `mapStatus`, `nextPollDelay`. `findByInvoice` stays unsupported.
- `providers/index.js` `BUILT_IN.pathao`.

**Tests:** booked / rejected locally / rejected by Pathao / unknown; `bookMany` mixed; `testConnection` store found/inactive/missing; `matchCity("Chattogram", [{city_name:"Chittagong"}])`; `getProvider("Pathao")` works.

**Commit:** `feat(courier): implement the Pathao provider (booking, status, stores, locations, quote)`

## Task 10: Redaction and dashboard types

- `courierLog.js:4-5`: add the patterns in [security-design §2](../05-architecture/security-design.md#2-controls); tests in `courierLog.test.js`.
- `dashbaord/src/components/courier/types.ts` and `shipmentMeta.ts`: changes in [frontend-design](../05-architecture/frontend-design.md); `npx tsc -b` clean; vitest for labels.

**Commits:** `feat(courier): redact Pathao secrets in courier logs`, `feat(courier): dashboard types for Pathao shipments`

## Task 11: Sprint gate

Run `npx jest tests/unit/pathao* tests/unit/courier* tests/unit/steadfast*` and the full backend suite; coverage gate green; `git grep -n "axios" backend/src/service/couriers/providers/pathao` lists only `pathaoClient.js`; log-scan helper used in every Pathao test file. Report pre-existing failures separately.
