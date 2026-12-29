# Sprint CB-1 — CarryBee provider foundation: pure modules, client, contract tests (implementation tasks)

> Spec: [../08-sprints/sprint-01.md](../08-sprints/sprint-01.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) (§1 interface, §2 files, §11 logging), [../04-api-guide/business-rules/field-validation.md](../04-api-guide/business-rules/field-validation.md), [../04-api-guide/business-rules/status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md), [../04-api-guide/request-response/errors.md](../04-api-guide/request-response/errors.md), [../04-api-guide/request-response/response-shapes.md](../04-api-guide/request-response/response-shapes.md), [../04-api-guide/webhooks/signature-verification.md](../04-api-guide/webhooks/signature-verification.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (CRB-001..009, 012, 015).

## Global Constraints

- **Branch `developement`.** Never push or touch `main`. Commit only your task's files. Never commit `plan/` or `courier-api-report.md`.
- **Precondition.** Sprint 00 Tasks 1-2 committed. If `courierLog.js` does not redact `Client-Secret`, stop.
- **Nothing user-visible.** No routes, models, migrations, jobs, workers, settings sections or React changes. Do not touch `index.js`, `routes/`, `settings/`, `controller/`.
- **Provider folder is pure of tenant data.** No Mongo, no models, no `cache.util` under `src/service/couriers/providers/**`. Caches are injected.
- **Secrets.** The three CarryBee headers are set only in `carrybeeClient.js`. Never log an axios `response`, `config`, `request` or error object; only `logCall` lines.
- **Steadfast unchanged.** All existing `steadfast*.test.js` and `courierProviderRegistry.test.js` pass without edits, except where a test asserts the exact `DEFAULT_CAPABILITIES` keys (update that assertion only).
- **CarryBee limits, exact (S4).** Weight integer grams 1-25,000; quantity 1-200; COD integer 0-100,000; name 2-99; address 10-200; note and description < 255; `merchant_order_id` < 50 (we use `^[A-Za-z0-9_-]{3,49}$`); store name and contact 3-30, store address 3-100; cancel reason < 200; `product_value` 1-100,000. Code points, refuse never cut (except the generated description). `delivery_type` 1/2, `product_type` 1/2/3.
- **HTTP rules.** 401/403 never retried; 429 pauses the key (`Retry-After` or `COURIER_CARRYBEE_429_PAUSE_MIN`); reads retried up to 3 times on network/5xx/non-JSON with backoff capped at 10 s; writes never retried, `uncertain: true` on timeout/5xx/non-JSON/2xx without ID; a 2xx with `error: true` is a failure.
- **Environment guard.** `environment` `live` → host `developers.carrybee.com`; `sandbox` → `sandbox.carrybee.com`. Any other host or a mismatch throws `COURIER_NOT_CONFIGURED`.

## Task 1: Extend the provider contract (CRB-002)

Files: `backend/src/service/couriers/providers/CourierProvider.js`, `backend/tests/unit/courierProviderContract.test.js` (new).

Steps:
1. Add to `DEFAULT_CAPABILITIES`: `reversePickup: "none"`, `exchange: false`, `stores: false`, `locations: "none"`, `webhookHandshake: false`.
2. Add default-unsupported async methods: `cancel`, `createReversePickup`, `createExchange`, `listStores`, `createStore`, `listCities`, `listZones`, `listAreas`, `suggestAreas`, `resolveAddress`; sync `webhookHandshake` returning `null` by default.
3. Change the `verifyWebhook` JSDoc to the three-way result; keep the default throwing `ACTION_NOT_SUPPORTED`.
4. Update typedefs: `CourierContext.credentials` opaque object, `environment`; `BookingInput` optional `weightGrams`, `itemQuantity`, `location`, `storeId`, `options`; `BookingResult.outcome` may be `"submitted"`.
5. `capabilities(ctx)` accepts an optional argument (ignored by the base and by Steadfast).
6. Tests: every new method rejects with 422 `ACTION_NOT_SUPPORTED`; defaults frozen; Steadfast provider capabilities still have every default key.

Commit: `feat(courier): extend the provider contract for cancel, reverse pickup, exchange, stores, locations and async bulk`.

## Task 2: Status table (CRB-009)

Files: `providers/carrybee/carrybeeStatus.js`, `tests/unit/carrybeeStatus.test.js`.

- Export `CARRYBEE_EVENTS` (the 25 names), `normalise`, `mapStatus`, `isReturnEvent`.
- Rows exactly as [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md#mapping-table-app); "(keep)" rows return `{keepStatus: true, bucket, returnProgress}`; `updated`/`paid` return `{noStatusChange: true}`; `create-failed` returns `{bookingResult: "failed"}`.
- Require-time drift check against `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS` (as `steadfastStatus.js:46-51`).
- Never throws: `null`, numbers, `""`, `"order."` → `exception`, `recognised: false`.
- Tests: all 25 with and without the `order.` prefix, underscores, mixed case; unknown values.

## Task 3: Mapper

Files: `providers/carrybee/carrybeeMapper.js`, `tests/unit/carrybeeMapper.test.js`.

- `validate(input)`, `toOrderPayload(input)`, `toBulkPayload(inputs)` → `{payload: [...], positions: [{position, invoice}], rejected: {<invoice>: fields}}` (rejected items are not in the array, so positions are contiguous from 0), `toStorePayload`, `toCancelPayload`, `toReversePickupPayload({fromOrder: boolean, …})`, `toExchangePayload`.
- Phone normalisation as Steadfast (`+880`/`880` → `0`, strip separators, `^01[3-9]\d{8}$`).
- Weight: `Math.ceil`, integer, 1-25,000, refuse above; COD: `Math.round` (CQ3), 0-100,000, record `codRounded: {from, to}` in the result.
- Never send `recipient_secendary_phone` / `recipient_secondary_phone` (CRB-015).
- Omit `city_id`/`zone_id`/`area_id` when not positive integers; standalone reverse pickup refuses without city and zone (`CARRYBEE_LOCATION_REQUIRED`).
- Tests: each limit at, below and above its bound; Bangla text counted in code points; bulk positions after a rejected item.

## Task 4: Response normaliser

Files: `providers/carrybee/carrybeeResponse.js`, `tests/unit/carrybeeResponse.test.js`.

- `normalizeResponse(operation, httpStatus, body)` and `networkFailure(operation, err)` → the shared envelope ([response-shapes](../04-api-guide/request-response/response-shapes.md#normalised-envelope-app)).
- `causesToFields(causes)` → `{<ourField>: [types]}` with the field mapping in [errors](../04-api-guide/request-response/errors.md#field-name-mapping-for-422-app); bulk keys `N.field` → `{N: {field: …}}`.
- Money parsing for string and number; `data.order` vs flat `data` for reverse pickup.
- Tests from the fixtures; a 2xx with `error: true`; HTML 502; empty body 201 on create (uncertain).

## Task 5: Webhook helpers (CRB-008)

Files: `providers/carrybee/carrybeeWebhook.js`, `tests/unit/carrybeeWebhook.test.js`.

- `handshake(body, integrationHeader)` → `{status: 202, headers: {"X-CB-Webhook-Integration-Header": value}}` or `null`.
- `verify(headers, rawBody, {secret, previous}, mode)` → `verified | unverified | failed`; `timingSafeEqual` on equal-length buffers only; header name case-insensitive.
- `probe(headers, rawBody, secret)` → `{equalsSecret, hmacHex, hmacB64}` booleans.
- `parse(body)` → items per [backend-design §1](../05-architecture/backend-design.md#1-provider-interface-extension); `dedupeKey(body)` sha256.
- Tests: each mode right/wrong; missing header; previous secret accepted; probe never returns the secret.

## Task 6: Client

Files: `providers/carrybee/carrybeeClient.js`, `tests/unit/carrybeeClient.test.js` (nock).

- Pattern of `steadfastClient.js` (axios instance, `validateStatus: () => true`, pause store, rate limiter, `logCall`), operations listed in [backend-design §11](../05-architecture/backend-design.md#11-logging).
- Credential hash `keyFingerprint(clientId + ":" + environment)`.
- Tests: headers sent; environment host guard; 401 no retry; 429 pause; read retry and backoff; write no retry → `uncertain`; log lines contain no credential (assert on captured console output).

## Task 7: Provider and registry (CRB-001)

Files: `providers/carrybee/carrybeeProvider.js`, `providers/carrybee/carrybeeLocation.js`, `providers/index.js`, `tests/unit/carrybeeProvider.test.js`, `tests/unit/courierProviderRegistry.test.js`.

- Implements `validate`, `book`, `bookMany` (async: returns `submitted` per sent invoice + `positions`), `getStatus`, `findByInvoice`, `cancel`, `createReversePickup`, `createExchange`, `listStores`, `createStore`, location methods, `webhookHandshake`, `verifyWebhook`, `parseWebhook`, `mapStatus`, `capabilities(ctx)` ([proposed-architecture §6](../05-architecture/proposed-architecture.md#6-provider-capabilities-carrybee)).
- `carrybeeLocation.resolve` with injected `{cache}`; order manual → cache → E5 → E4 single exact match → none.
- Registry: `BUILT_IN.carrybee`; `listProviders()` returns `["carrybee", "steadfast"]`.

## Task 8: Sandbox contract tests

Files: `backend/tests/contract/carrybee.sandbox.test.js` (skipped unless all `CARRYBEE_SANDBOX_*` are set), plan update by the lead.

1. E1-E5 reads; E7.
2. E8 create with a fictional recipient; E10 by consignment ID and by `merchant_order_id` (CU13); create again with the same `merchant_order_id` (CU7).
3. E8 with each secondary-phone spelling, read back (CU8); with COD 100.5 (CU19); invalid phone (CU11, CU14).
4. E11 cancel the created orders.
5. Record every answer (redacted) for the lead to copy into [unverified-information](../04-api-guide/unverified-information.md).

## Acceptance (sprint)

- Unit suites green; coverage ≥ 95 % lines / 90 % branches on `carrybeeMapper`, `carrybeeStatus`, `carrybeeResponse`, `carrybeeWebhook`.
- Existing backend suite green; `git status` shows no route, model, settings or dashboard change.
- Contract run report attached to the sprint review, with CU7, CU8, CU10, CU11, CU13, CU19, CU20, CU22 answered or explained.
