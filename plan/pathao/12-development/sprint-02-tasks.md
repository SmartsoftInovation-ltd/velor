# Pathao Sprint 02 — Settings, stores, locations (implementation tasks)

> Spec: [../08-sprints/sprint-02.md](../08-sprints/sprint-02.md), [../05-architecture/database-design.md](../05-architecture/database-design.md) §2 §4, [../05-architecture/backend-design.md](../05-architecture/backend-design.md) §1.3 §5 §6, [../05-architecture/security-design.md](../05-architecture/security-design.md), [../05-architecture/frontend-design.md](../05-architecture/frontend-design.md), [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) (PS1–PS4, PL1–PL3), [../09-dashboard-api-integration/configuration-ui.md](../09-dashboard-api-integration/configuration-ui.md), [../09-dashboard-api-integration/frontend-api-mapping.md](../09-dashboard-api-integration/frontend-api-mapping.md), [../06-ui-ux/](../06-ui-ux/wireframes.md) (wireframe §1, component-design, interaction-flows), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (PFR-CM1–CM6), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (PTH-003, PTH-009, PTH-012, PTH-015). Pathao API facts: `courier-api-report.md` §2 (repo root). Carry-forwards: `.superpowers/sdd/sprint-01-tasks-12-development/progress.md` ("Carry to P2" lines). Pattern to copy: the built Steadfast settings (`courierSettings.controller.js`, `SteadfastSettings.tsx`) and Sprint 01 code under `backend/src/service/couriers/providers/pathao/`.

## Global Constraints

- **Branch `developement`.** Never push or touch `main`. Commit only your task's files; never `plan/` or `courier-api-report.md`.
- **Precondition:** Pathao Sprint 01 committed (`039f9ec..03de0b9`).
- **Never call a real Pathao host.** Every test file that can reach HTTP calls `nock.disableNetConnect()` (integration files also `nock.enableNetConnect(/127\.0\.0\.1|localhost/)`). Hosts to mock: `PATHAO_BASE_URLS` from `pathaoClient.js` (`https://api-hermes.pathao.com`, `https://courier-api-sandbox.pathao.com`) or the `PATHAO_LIVE_BASE_URL` / `PATHAO_SANDBOX_BASE_URL` overrides.
- **No new npm dependencies.** No Mongo or models under `providers/**`.
- **Secrets.** `clientSecret`, `password`, tokens, `webhookSecret`, `webhookIntegrationSecret` never appear in logs, responses, thrown messages, `error.data`, audit rows or fixtures with real values. Every console argument is a string. Use `TEST_CREDS` / `TEST_WEBHOOK` from `backend/tests/fixtures/pathao` and `useLogScan()` from `backend/tests/helpers/pathaoLogScan.js` in every new Pathao test file.
- **Legacy stays untouched until Sprint 5:** `PathaoCourier.js`, `PathaoAuth.js`, `pathaoTokenStore.js`, `courierCityZone.js`, legacy `/courier/cities|zone|areas|pathao-*` routes. Their settings reader (`getCourierConfig("pathao")`) must keep working, so every settings change is backward compatible and the migration never deletes stored values.
- **No free-form Pathao URL (PTH-012, audit D10).** `environment ∈ {sandbox, live}`; the URL comes from `PATHAO_BASE_URLS` (+ platform env override) only.
- **No `if (provider === "pathao")` in shared code.** Branch on `capabilities()`, on optional provider methods, or on field flags in `definitions.js`.
- **Route bookkeeping** (not counted in a task's file budget): every new route adds its line to `routeSpecs` in `backend/tests/security/canaries.js` and to `EXPECTED` in `backend/tests/security/courierRbacMatrix.test.js`, and regenerates `backend/docs/openapi.yaml` + `backend/tests/TEST_INVENTORY.md` with `npm run test:inventory` (never hand-edited).
- **Node:** run with `PATH=/snap/node/current/bin:$PATH` (the snap shim prints nothing when piped). Backend tests: `cd backend && PATH=/snap/node/current/bin:$PATH npx jest <files> --forceExit`. Dashboard: `cd dashbaord && npx vitest run <files>` and `npx tsc -b`.
- **UI tasks:** use the unslop skill, keep it accessible (labels bound to inputs, keyboard reachable, visible focus ring, `aria-live` for async results, no colour-only state). Reuse the existing courier patterns (`SteadfastSettings.tsx`, `IntegrationForm`, `ReturnsModal`, `useCopyCode`, `DateTimeStamp`, `PILL`/`TONE_CLASSES`).
- **Known pre-existing full-suite failures:** the 14 suites in `.superpowers/sdd/sprint-01-tasks-12-development/task-11-report.md` §5. The gate compares against them.

---

## Task 1: Pathao rate limiter

**Files:** `backend/src/service/couriers/courierRateLimiter.js`, `backend/src/service/couriers/providers/pathao/pathaoProvider.js`, `backend/tests/unit/courierRateLimiter.test.js`, `backend/tests/unit/pathaoProvider.test.js`.

- `createRateLimiter({provider = "steadfast", rpm, redis, now, sleep})`. Default rpm: steadfast `COURIER_STEADFAST_RPM_PER_KEY || 800` (unchanged); pathao `COURIER_PATHAO_RPM_PER_KEY || 60` (Pathao publishes no limit; 60/min matches PTH-005's "≈ 1 min per 60 parcels").
- `rateLimitKey(keyHash, provider = "steadfast")` → `p:courier:<provider>:rl:<keyHash>`. Steadfast callers unchanged.
- Provider: constructor option `rateLimiter = null`; `shared("rateLimiter")` → `createRateLimiter({provider:"pathao", redis: this.redisClient || undefined, now: this.now})`; `client(ctx)` passes `rateLimiter`. The client already acquires once per call (not per attempt) — keep that.

**Tests:** steadfast key still `p:courier:steadfast:rl:abc`; pathao key `p:courier:pathao:rl:abc`; pathao default capacity 1 (60 rpm), `COURIER_PATHAO_RPM_PER_KEY=120` → capacity 2; steadfast default capacity unchanged (14); `clientFactory` spy receives `opts.rateLimiter` with an `acquire` function; an injected limiter is used as given.

**Commit:** `feat(courier): per-provider rate limiter keys and a Pathao limiter wired into the provider`

## Task 2: Token lock release, wait checks, peek

**Files:** `providers/pathao/pathaoTokenManager.js`, `providers/pathao/pathaoProvider.js` (`lazyRedis` gains `eval`), `backend/tests/unit/pathaoTokenManager.test.js`, `backend/tests/integration/pathaoTokenLock.test.js` (new).

- `releaseLock`: when `typeof redis.eval === "function"` run `RELEASE_LOCK = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end"` with `eval(RELEASE_LOCK, 1, key, owner)`; otherwise keep the get-then-del fallback (unit fakes). Errors → `warnCache()`, never throw.
- `waitForOther`: on every poll step read the pause for `scope`: `auth` → `authFailed()`, `lockout` → `rateLimited(until)`, `restricted` → `accountRestricted()` (fixes the 5 s stall when another process hit 429).
- New `peek(ctx)` → `{expiresAt: number} | null` from the cached entry; never returns a token; `null` on incomplete credentials, a miss or a Redis error. Returned from `createTokenManager`.

**Tests (unit):** another process's `lockout` pause during the wait → `COURIER_RATE_LIMITED` before 5 s (fake `sleep` counts < 50 steps); `restricted` → `COURIER_ACCOUNT_RESTRICTED`; `peek` hit/miss/Redis-throws; `peek` result has no `accessToken`/`refreshToken` keys. **Tests (integration, real ioredis via `testRedis()` from `tests/helpers/redis.js`):** after a successful issue the lock key is gone; if the lock value is overwritten with `"other"` during `issue`, release leaves `"other"` in place; two manager instances × 5 concurrent `getAccessToken` → `issue` called once.

**Commit:** `fix(courier): release the Pathao token lock atomically and stop waiting on a paused credential`

## Task 3: Auth-failure events and repeated 401 pause

**Files:** `providers/pathao/pathaoProvider.js`, `providers/pathao/pathaoClient.js`, `backend/tests/unit/pathaoProvider.test.js`, `backend/tests/unit/pathaoClient.test.js`.

- Provider constructor option `onAuthFailed`; default calls `courierEvents.publish(String(tenantId), courierEvents.EVENTS.INTEGRATION_STATUS, courierEvents.integrationStatusPayload("pathao", {authStatus:"failed", pauseReason:"auth", pausedUntil:null, providerSuspended:null, alerts:[]}))` (call through the module object so tests can spy). Passed to `createTokenManager` in `shared("tokenManager")`. `courierEvents` has no Mongo, so the providers rule holds. The hash is never in the payload.
- Client: a second 401 on a data call stores `setKeyPause("pathao", scope, {reason:"auth", until: now() + REPEATED_401_PAUSE_MS})`, `REPEATED_401_PAUSE_MS = 10 * 60 * 1000`, then throws `COURIER_AUTH_FAILED`. (10 min, not the 30-day token pause: the login worked, the data call did not.)

**Tests:** token refusal on both grants → `publish` called once with `{provider:"pathao", authStatus:"failed", pauseReason:"auth"}` and the tenant id as a string; publish throwing still yields `COURIER_AUTH_FAILED`; double 401 → next call refused before HTTP (nock records no request) with `COURIER_AUTH_FAILED`; `forget(tenantId, hash, ctx)` clears it; a read retried 3× on 503 calls `rateLimiter.acquire` once.

**Commit:** `feat(courier): publish Pathao auth failures to the dashboards and pause after a repeated 401`

## Task 4: Provider hooks used by settings

**Files:** `providers/CourierProvider.js`, `providers/pathao/pathaoProvider.js`, `backend/tests/unit/courierProviderRegistry.test.js`, `backend/tests/unit/pathaoProvider.test.js`.

New optional methods with non-throwing defaults (settings code calls them for every courier):

| Method | Default | Pathao |
|---|---|---|
| `accountKey(ctx)` → `string\|null` | `null` | `credHash(ctx)`; `null` when clientId/username missing |
| `forgetCredentials(ctx)` → `Promise<void>` | no-op | `tokenManager.forget(ctx.tenantId, credHash(ctx), ctx)`; no-op when incomplete |
| `tokenExpiresAt(ctx)` → `Promise<string\|null>` | `null` | ISO of `tokenManager.peek(ctx).expiresAt`, else `null` |

**Tests:** Steadfast inherits the three defaults; Pathao `accountKey` equals `credHash` and differs between sandbox and live; `forgetCredentials` deletes `t:<tenant>:courier:pathao:token:<hash>` and the scoped pause (in-memory fake + pause store); `tokenExpiresAt` null on miss, ISO on hit.

**Commit:** `feat(courier): provider hooks for account key, credential reset and token expiry`

## Task 5: Pathao settings section v2 (additive)

**Files:** `backend/src/settings/definitions.js`, `backend/src/settings/settings.service.js`, `backend/tests/integration/settingsService.test.js`.

Pathao section fields (exact; `✓` = `ownerEditable: true`):

| Field | Definition |
|---|---|
| `enabled` | boolean, default false, ✓ |
| `environment` | enum `["sandbox","live"]`, default `"live"`, required, ✓, `credential: true` |
| `baseUrl` | **kept for now**: uri, default "", no longer required, not owner-editable (removed in Task 12) |
| `clientId` | string, default "", required, ✓, `credential: true` |
| `clientSecret` | secret, required, ✓, `credential: true` |
| `username` | email, default "", required, ✓, `credential: true` |
| `password` | secret, required, ✓, `credential: true`, `hideLast4: true` |
| `storeId` | string, pattern `/^\d{1,12}$/`, default "", required, ✓ |
| `webhookSecret` | secret, ✓ |
| `webhookIntegrationSecret` | secret, pattern `/^\S{36}$/`, ✓ |
| `defaultWeightKg` | number, min 0.5, max 10, default 0.5, ✓ |
| `defaultItemType` | enum `["parcel","document"]`, default `"parcel"`, ✓ |
| `defaultDeliverySpeed` | enum `["normal","on_demand"]`, default `"normal"`, ✓ |
| `goLiveReturnEvents` | boolean, default false, ✓ (self-declared checklist tick) |
| `goLiveTestPressed` | boolean, default false, ✓ (self-declared checklist tick) |
| `bulkMode` | enum `["single","endpoint"]`, default `"single"` (platform only) |

Steadfast `apiKey`, `secretKey` gain `credential: true` (no behaviour change yet). `maskSection`: a secret with `hideLast4` masks to `{isSet, updatedAt}` (no `last4` key), in owner and platform views alike.

**Tests:** defaults resolve as above; password mask has no `last4` while clientSecret's has one; `webhookIntegrationSecret` of 35 chars → 400, 36 → saved; `defaultWeightKg` 0.4 and 10.5 → 400; `environment:"staging"` → 400; `storeId:"12a"` → 400; enabling with every required field but no `baseUrl` succeeds; the existing pathao and steadfast cases still pass.

**Commit:** `feat(settings): Pathao section v2 fields (environment, integration secret, defaults, checklist ticks)`

## Task 6: One Pathao account per store

**Files:** `backend/src/settings/definitions.js`, `backend/src/settings/settings.service.js`, `backend/tests/integration/pathaoAccountUnique.test.js` (new).

- Generalise R7. A section may declare `unique: {field, from, fingerprint(effective) → string|null, code, message}`. Steadfast: `{field:"keyHash", from:["apiKey"], fingerprint: keyFingerprint(apiKey), code:"COURIER_KEY_IN_USE", message:"These Steadfast keys are already connected to another store."}` (same behaviour as today). Pathao: new internal field `accountHash: {type:"string", internal:true}`; `{field:"accountHash", from:["environment","clientId","username"], fingerprint: live only → credHash({environment, credentials:{clientId, username}}), sandbox → null, code:"COURIER_ACCOUNT_IN_USE", message:"This Pathao account is already connected to another store."}`. Lazy-require `keyFingerprint` / `credHash` inside the functions.
- `keyHashFor` → computes when any `from` field is in the patch, from the effective values (stored + patch); `null` clears. 409 only with `uniqueKey: true`. The post-write re-check and restore use `data.<section>.<unique.field>`.

**Tests:** A saves live creds → B same clientId+username live → 409 `COURIER_ACCOUNT_IN_USE`, B's settings unchanged; B with the same creds on sandbox → saved (shared public sandbox account); A and B both sandbox → both saved; A changes only `clientSecret` → `accountHash` unchanged; A changes `username` → new hash; platform write (`uniqueKey:false`) stores the hash and never refuses; `accountHash` absent from `getSettings`, `getMaskedSettings` and `describeSections(["pathao"])`; the race re-check restores B's previous values; `tests/integration/courierSettings.test.js` R7 cases still pass.

**Commit:** `feat(settings): refuse a Pathao live account already connected to another store (409)`

## Task 7: Legacy readers derive the Pathao URL from `environment`

**Files:** `backend/src/integrations/config.js`, `providers/pathao/pathaoClient.js` (export `pathaoBaseUrl = baseUrlFor`), `backend/tests/integration/integrationConfig.test.js`, `backend/tests/integration/courier.test.js`, `backend/tests/integration/pathaoBooking.test.js`.

- `getCourierConfig("pathao").baseURL = pathaoBaseUrl(s.environment)`; every other key unchanged, so `PathaoCourier`/`courierCityZone` keep working untouched.
- Test files stop writing a free-form `baseUrl`: they write `environment: "live"` and keep their nock host by setting `process.env.PATHAO_LIVE_BASE_URL = <old host>` in `beforeAll` (deleted in `afterAll`).

**Tests:** `getCourierConfig("pathao")` → sandbox URL for `environment:"sandbox"`, live URL for `"live"`, the override when `PATHAO_SANDBOX_BASE_URL` is set; courier.test.js BUG-004 cases now assert the call goes to the store's environment host with `client_id: "client-1"` in the issue-token body; pathaoBooking suite green.

**Commit:** `refactor(courier): legacy Pathao readers take the base URL from the environment setting`

## Task 8: `getCourierContext` builds the Pathao ctx

**Files:** `backend/src/integrations/config.js`, `backend/src/service/couriers/shipment.service.js`, `backend/tests/integration/integrationConfig.test.js`.

- Export pure `courierContextFrom(provider, tenantId, values)`. Pathao → `{tenantId, provider:"pathao", environment, baseUrl: pathaoBaseUrl(environment), credentials:{clientId, clientSecret, username, password}, storeId: values.storeId || null, options:{defaultWeightKg, defaultItemType, defaultDeliverySpeed, bulkMode}}`. Steadfast → today's shape, byte-identical. Unknown → 422 `COURIER_UNKNOWN_PROVIDER`.
- `getCourierContext(provider)` = `requireConfigured` + `courierContextFrom`.
- `providerCtx` in shipment.service passes `environment` and `storeId` through (Steadfast ignores them). `prepaid` and the Pathao booking path stay for Sprint 3 (carry below).

**Tests:** pathao ctx shape for a sandbox store; unconfigured → 422 `COURIER_NOT_CONFIGURED`; steadfast ctx deep-equals the previous shape; `providerCtx({...ctx, environment:"live", storeId:"130820"})` carries both; unknown provider 422.

**Commit:** `feat(courier): build the Pathao courier context (credentials, environment, store, tenant)`

## Task 9: Settings tester uses the Pathao provider

**Files:** `backend/src/settings/testers.js`, `backend/src/controller/platform/tenantSettings.controller.js`, `backend/tests/integration/settingsTesters.test.js`.

- `TESTERS.pathao(s, {tenantId, onAccountEvent})`: `ctx = courierContextFrom("pathao", tenantId, s)` (lazy require); `r = await pathaoProvider.testConnection(ctx)`. ok → detail `{tokenIssued:true, storeFound:true, storeActive:true, storeCount: r.detail.stores.length}` (PS3; never the store list or a token). Not ok → throw `reject(r.message, reason)` with reason: `auth_failed` → `AUTH_FAILED` (+ `onAccountEvent?.({type:"auth_failed"})`); error code `COURIER_ACCOUNT_RESTRICTED` → `RESTRICTED` (+ `{type:"restricted"}`); `COURIER_RATE_LIMITED` → `RATE_LIMITED`; `store_missing` with no storeId → `NO_STORE`; `store_missing` → `STORE_MISSING`; `store_inactive` → `STORE_INACTIVE`; else `UNREACHABLE`. Messages pass through `scrub()`.
- `requiredFor("pathao")` skips `storeId`, so a seller can test before picking a store. Legacy `PathaoAuth` is no longer imported here.
- Platform `testSection` passes `{tenantId: tenant._id}`.

**Tests (nock sandbox host, `token.json` + `stores.json` fixtures):** ok → `{ok:true, detail:{tokenIssued:true, storeFound:true, storeActive:true, storeCount:1}}`; both grants 401 → `reason:"AUTH_FAILED"`, body has no `TEST_CREDS.password`/`clientSecret`; storeId `"999"` → `STORE_MISSING`; no storeId → `NO_STORE` (not "Missing storeId"); missing password → `"Missing password"` and no HTTP; `PathaoAuth.prototype.issueToken` never called; the platform test route works.

**Commit:** `feat(settings): Pathao connection test through the provider (token + stores)`

## Task 10: Remaining test fixtures write `environment`

**Files:** `backend/tests/integration/webhookHooks.test.js`, `backend/tests/integration/platformSettingsApi.test.js`.

Replace `baseUrl: "https://api-hermes.pathao.com"` with `environment: "live"` in every pathao settings write. After this, `git grep -n "baseUrl" backend/tests | grep -i pathao` lists only Merchant documents and raw inserts (no settings patch).

**Tests:** both files green, unchanged assertions.

**Commit:** `test(settings): Pathao settings fixtures use the environment field`

## Task 11: Migration `026-pathao-settings-v2`

**Files:** `backend/src/migrations/026-pathao-settings-v2.js` (new), `backend/src/migrations/runner.js` (append after 025), `backend/tests/integration/migration026.test.js` (new).

- `up({tenant})` runs in `runForTenant`. Exports `environmentFor(baseUrl)` → `{environment, unknown}`: trim, lowercase, compare the URL **origin**: `https://api-hermes.pathao.com` → live; `https://courier-api-sandbox.pathao.com` → sandbox; empty/absent → live; anything else (incl. `http://` or unparseable) → live + `unknown:true`.
- Writes raw: `TenantSettings.updateOne({tenantId, "data.pathao": {$exists:true}, "data.pathao.environment": {$exists:false}}, {$set: {"data.pathao.environment": env, ...(unknown ? {"data.pathao.enabled": false} : {})}, $inc:{version:1}})`, then `settings.invalidateSettingsCache(tenantId)`. Never deletes `baseUrl` (rollback keeps reading it). `webhookIntegrationSecret` left unset.
- Deletes Redis `t:<tenantId>:courier:pathao:token` (legacy key only) via `require("../config/redis.config").cache`; a Redis error → `tokenKeyDeleted:false`, no throw.
- Result: `{environment, disabled, note, tokenKeyDeleted}` or `{skipped: "no pathao section" | "already migrated"}`. `note` = `Unknown Pathao URL <host>; check and re-enable` (host only, or `(unparseable)`). Logs nothing.

**Tests (one per case):** exact live; live with trailing `/`; live origin + `/aladdin/api/v1`; exact sandbox; `""`; field absent; `http://api-hermes.pathao.com` → unknown; `https://evil.example/p?x=pw` → unknown, note contains `evil.example` and neither `/p` nor `pw`; `not a url` → `(unparseable)`; environment already set → untouched, version unchanged; no section → skipped; second run no-op; legacy Redis key deleted while `…:token:<hash>` and another tenant's legacy key survive; secrets and `baseUrl` byte-identical; after the run `getCourierConfig("pathao").baseURL` is the sandbox URL for a sandbox store.

**Commit:** `feat(migration): 026 maps Pathao baseUrl to environment and drops the old token key`

## Task 12: Remove `baseUrl` from the Pathao section

**Files:** `backend/src/settings/definitions.js`, `backend/src/migrations/001-import-env-settings.js`, `backend/tests/integration/migrations.test.js`, `backend/tests/integration/settingsService.test.js`.

- Drop `baseUrl` from `SECTIONS.pathao.fields`. Stored values stay in documents (read-only fallback for one release; nothing reads them).
- 001 imports `environment: environmentFor(pathao.baseURL).environment` instead of `baseUrl`.

**Tests:** PATCH pathao `{baseUrl:"https://x.example"}` → 400; `describeSections(["pathao"])` has no `baseUrl`; a raw stored `baseUrl` survives an unrelated PATCH; migrations.test.js 001 expectation includes `environment:"live"`.

**Commit:** `feat(settings): Pathao base URL is no longer a setting (environment only, PTH-012)`

## Task 13: Courier settings controller serves Pathao (PS1–PS3)

**Files:** `backend/src/controller/courierSettings.controller.js`, `backend/src/service/couriers/courierLogs.service.js`, `backend/tests/integration/pathaoSettings.test.js` (new).

- `COURIERS = ["steadfast", "pathao"]`.
- Save: read `before` (`invalidateSettingsCache` then `getSettings`) ahead of `updateSection`. When `result.changes` names a field with `credential: true` → `integrationState.resetForNewKeys(courier)` and `getProvider(courier).forgetCredentials(courierContextFrom(courier, tenantId, before))`. Replaces the hard-coded `["apiKey","secretKey"]`.
- View: `health.tokenExpiresAt = await provider.tokenExpiresAt(ctxFromCurrentValues)` (null when credentials incomplete). `clientId` is returned in full (not a secret).
- `rotateWebhookToken`: section without a `webhookToken` field → 422 `ACTION_NOT_SUPPORTED`.
- `listLogs` passes `{provider: courier}`; `readLogs` adds `{provider}` to its clauses.

**Tests (`useLogScan`):** GET schema field names exactly `enabled, environment, clientId, clientSecret, username, password, storeId, webhookSecret, webhookIntegrationSecret, defaultWeightKg, defaultItemType, defaultDeliverySpeed, goLiveReturnEvents, goLiveTestPressed`; `values.password` = `{isSet:false, updatedAt:null}`; `webhookUrl` ends `/hooks/pathao/<webhookKey>`; PATCH saves and no response body contains any `TEST_CREDS`/`TEST_WEBHOOK` secret; PATCH `bulkMode` → 403; changing `clientSecret` deletes the old token key and scoped pause (seeded); changing `defaultWeightKg` keeps them; changing `environment` deletes the old-environment token key; second store, same live account → 409 `COURIER_ACCOUNT_IN_USE`; test ok → `health.authStatus:"ok"` and `tokenExpiresAt` set; test 401 → `"failed"`; webhook-token for pathao (courierV2 on) → 422; logs return only pathao rows; audit `after.changed` holds field names only; `courierSettings.test.js` still green.

**Commit:** `feat(courier): sellers connect Pathao from Courier Settings (save, test, token reset)`

## Task 14: Store picker route (PS4)

**Files:** `backend/src/service/couriers/courierStores.service.js` (new), `backend/src/controller/courierSettings.controller.js`, `backend/src/routes/api/courier.api.js`, `backend/tests/integration/pathaoStores.test.js` (new). Plus route bookkeeping.

- `GET /courier/settings/:courier/stores` — `authGuard`, `authorize("courier-merchant","view")`.
- Controller: `sectionOr404`; `capabilities().stores` false → 422 `ACTION_NOT_SUPPORTED`; ctx from the saved values (works while `enabled:false`, so a store can be picked before enabling); incomplete credentials → 422 `COURIER_NOT_CONFIGURED` "Save the Pathao client ID, client secret, login email and password first."
- `listStores(provider, ctx)` → `{stores, cachedAt}`; cache via `cache.util` `getCache/setCache` key `courier:<provider.name>:stores:<provider.accountKey(ctx)>` (→ `t:<tenantId>:…`), TTL 600 s; no accountKey → no cache; a cache error falls back to a direct fetch with one fixed warning `[Courier:stores] cache unavailable`. Store shape as `listStores` in pathaoProvider (`storeId, name, address, active, cityId, zoneId, isDefault, isDefaultReturn`).
- `POST …/stores` (PS5) is v1.1 — not built.

**Tests:** two GETs → one stores call upstream; Redis key `t:<tenantId>:courier:pathao:stores:<hash>` TTL ≤ 600; inactive store returned with `active:false`; steadfast → 422; no creds → 422; user with only `courier-merchant:view` → 200, none → 403; tenants A and B with the same sandbox creds → two upstream calls with different nock replies, each sees its own; body has no token or secret.

**Commit:** `feat(courier): Pathao store list for the store picker, cached per store for 10 minutes`

## Task 15: Location routes (PL1–PL3)

**Files:** `backend/src/routes/api/courierLocations.api.js` (new), `backend/src/controller/courierLocations.controller.js` (new), `backend/src/validation/courierLocations.validation.js` (new), `backend/tests/integration/pathaoLocationRoutes.test.js` (new). Plus one mount line in `backend/src/routes/index.js` (`_.use("/courier-locations", require("./api/courierLocations.api"))`) and route bookkeeping.

- Routes, each `authGuard`, `authorize("courier-delivery","view")`, `validate(schema, "params")`: `GET /:provider/cities`, `GET /:provider/cities/:cityId/zones`, `GET /:provider/zones/:zoneId/areas`.
- Joi: `provider: joi.string().pattern(/^[a-z]{2,20}$/).required()`; `cityId`/`zoneId: joi.string().pattern(/^[1-9]\d{0,9}$/).required()` with message "Invalid id".
- Controller: `getProvider(provider)` (unknown → its 422 `COURIER_UNKNOWN_PROVIDER`); `capabilities().locations` false → 422 `ACTION_NOT_SUPPORTED`; `ctx = await getCourierContext(provider)`; `provider.lookupLocations(ctx, "city"|"zone"|"area", Number(id))` → `200 {items:[{id, name, homeDelivery?, pickup?}]}`. Caching is the existing platform cache in `pathaoLocations.js` (7 d, no tenant data).
- Route matrix: unconfigured tenants get 422 before any upstream call, so `UPSTREAM_LOOKUPS` in `routeMatrix.test.js` needs no change.

**Tests:** cities 200; second call served from cache (city-list nock `.once()`, no second interceptor, still 200); zones for city 1; areas keep `homeDelivery`/`pickup`; ids `abc`, `0`, `-1`, `1.5`, `01`, `12345678901` → 400 with no upstream request; steadfast → 422 `ACTION_NOT_SUPPORTED`; `dhl` → 422 `COURIER_UNKNOWN_PROVIDER`; unconfigured → 422 `COURIER_NOT_CONFIGURED`; `courier-delivery:view` only → 200, none → 403; cache key is `p:courier:pathao:loc:sandbox:cities` (no tenant id).

**Commit:** `feat(courier): /courier-locations/:provider city, zone and area lookups served from cache`

## Task 16: Shipment schema for Pathao (schema only)

**Files:** `backend/src/models/shipment.model.js`, `backend/src/migrations/027-pathao-shipment-indexes.js` (new), `backend/src/migrations/runner.js`, `backend/tests/integration/pathaoShipmentSchema.test.js` (new).

- `provider` enum `["steadfast","pathao"]`. New optional fields per [database-design §3](../05-architecture/database-design.md#3-shipment-fields-used-by-pathao): `storeId` String; `destination {cityId, zoneId, areaId: Number|null, cityName, zoneName, areaName: String|null, source: enum staff|history|auto|pathao}`; `weightKg` Number; `itemType` enum parcel|document; `deliverySpeed` enum normal|on_demand; `itemQuantity` Number min 1; `quote {finalPrice, codPercentage, planId, at}`; `payment {invoiceId, paidAt}`; `flags {deliveryFailed, exchange, awaitsReturn}` Booleans; `awaitingWebhookUntil` Date; `statusRank` Number. `returnProgress` gains optional `stage` (created|in_transit|received|processing), `returnConsignmentId`, `returnType`, `reason` (keeps `providerStatus`, `at`). All default `null`/absent; Steadfast documents unchanged.
- Indexes (before the plugin, partial, never sparse): `{provider:1, storeId:1, invoice:1, status:1}` partial `{status:{$in:["booking","unknown_booking"]}}`; `{awaitingWebhookUntil:1}` partial `{awaitingWebhookUntil:{$type:"date"}}`.
- 027 = `createTenantIndexes()` like 021, returns the shipments indexes it created.

**Tests:** a pathao shipment saves with every new field; a steadfast shipment saved without them has none set; bad enum values rejected; both indexes exist after 027 with `tenantId` prefix and the exact partial filters; 027 re-run is a no-op.

**Commit:** `feat(courier): Shipment accepts Pathao shipments and their fields, with the two Pathao indexes`

## Task 17: Shipments use their own provider

**Files:** `backend/src/controller/shipment.controller.js`, `backend/src/service/couriers/shipment.service.js`, `backend/tests/integration/shipmentProviderResolution.test.js` (new).

- `shipment.controller.js:24` and `:153`: `toShipmentDto(shipment, {can, …})` without the `provider` override (the DTO default `getProvider(shipment.provider)` applies).
- `finalizeBooked`: `getProvider(shipment.provider)` instead of `getProvider(PROVIDER)`.

**Tests:** a pathao shipment (inserted directly, courierV2 on) → `GET /shipments/:id` bucket comes from `pathaoStatus.mapStatus`, and `capabilities` actions match Pathao (`canRecall` false); a steadfast shipment unchanged; `finalizeBooked` on a pathao shipment maps with the Pathao provider (spy).

**Commit:** `fix(courier): shipment DTOs and booking finalisation use the shipment's own provider`

## Task 18: Pathao secrets and tenancy

**Files:** `backend/tests/security/pathaoSecurity.test.js` (new).

**Tests (`useLogScan`, nock):** for GET/PATCH/POST test `/courier/settings/pathao`, GET `/courier/settings/pathao/stores`, the three location routes and the platform `GET /platform/tenants/:id/settings` + pathao test: no response body or header contains any `TEST_CREDS` secret/password, `TEST_WEBHOOK` value or token fixture value; tenant A's token with tenant B's `x-tenant` header → refused like the other courier routes; B never reads A's settings, store cache (`t:<A>:…` keys) or token keys; A's credential reset never deletes B's keys; audit rows hold field names only.

**Commit:** `test(courier): Pathao settings, stores and locations leak no secret and stay inside their store`

## Task 19: Dashboard Pathao API, keys and types

**Files:** `dashbaord/src/components/courier/pathaoApi.ts` (new), `dashbaord/src/components/courier/queryKeys.ts`, `dashbaord/src/components/courier/types.ts`, `dashbaord/src/components/courier/pathaoApi.test.ts` (new).

- `pathaoApi = { settings(), saveSettings(patch), test(), stores() }` on `/courier/settings/pathao`, `…/test`, `…/stores`, unwrapping like `courierApi`.
- `ck.pathaoSettings()` → `["courier","pathao","settings"]`; `ck.pathaoStores()` → `["courier","pathao","stores"]`.
- Types: `PathaoStore = {storeId:number; name:string|null; address:string|null; active:boolean; cityId:number|null; zoneId:number|null; isDefault:boolean; isDefaultReturn:boolean}` (aligned with the provider); `PathaoTestResult = {ok:true; detail:{tokenIssued:boolean; storeFound:boolean; storeActive:boolean; storeCount:number}} | {ok:false; error:string; reason?: "AUTH_FAILED"|"RESTRICTED"|"RATE_LIMITED"|"NO_STORE"|"STORE_MISSING"|"STORE_INACTIVE"|"UNREACHABLE"|"NOT_CONFIGURED"; retryAt?:string}`; `PathaoSettingsView = CourierSettingsView & {health: CourierHealth & {tokenExpiresAt: string|null}}`; `IntegrationStatusEvent.provider: "steadfast" | "pathao"`.

**Tests:** each call hits the right URL/verb and unwraps `data`; keys stay under `["courier"]`; `npx tsc -b` clean.

**Commit:** `feat(dashboard): Pathao settings API client, query keys and types`

## Task 20: Socket health events go to the right courier

**Files:** `dashbaord/src/components/courier/hooks/useCourierSocket.tsx`, `dashbaord/src/components/courier/courierClient.test.tsx`.

`courier:integration-status` with `provider:"pathao"` patches `ck.pathaoSettings()` health only; `"steadfast"` (or missing provider, old servers) patches `ck.settings()` and `ck.health()` as today.

**Tests:** a pathao event leaves the Steadfast caches untouched and patches the Pathao view; a steadfast event unchanged.

**Commit:** `fix(dashboard): route courier health events by provider`

## Task 21: Platform Console Pathao form (PFR-CM6)

**Files:** `dashbaord/src/pages/Settings/StoreSettings/integrationMeta.tsx`, `dashbaord/src/pages/Settings/StoreSettings/integrationMeta.test.tsx` (new).

`INTEGRATIONS.pathao.fields`: remove `baseUrl`; add `environment {label:"Environment", options:{live:"Live", sandbox:"Sandbox"}, help:"Use Sandbox to try without real parcels."}`; `clientId {label:"Client ID", help:"Pathao → Developer's API"}`; `clientSecret {label:"Client secret"}`; `username {label:"Login email", help:"The email you use to log in to Pathao."}`; `password {label:"Password", help:"If you change your Pathao password, update it here."}`; `storeId {label:"Pickup store ID", help:"New stores need about an hour of Pathao approval."}`; `webhookSecret {label:"Webhook secret", help:"Pathao → Webhook Integration → Secret"}`; `webhookIntegrationSecret {label:"Integration secret", help:"The value Pathao asks you to send back (36 characters)."}`; `defaultWeightKg {label:"Default weight (kg)", help:"0.5 to 10 kg"}`; `defaultItemType {label:"Default item type", options:{parcel:"Parcel", document:"Document"}}`; `defaultDeliverySpeed {label:"Default delivery speed", options:{normal:"Normal (48 h)", on_demand:"On demand (12 h)"}}`; `goLiveReturnEvents {label:"Return events ticked in Pathao"}`; `goLiveTestPressed {label:"Pathao TEST pressed for every event"}`; `bulkMode {label:"Bulk booking", options:{single:"One by one (default)", endpoint:"Pathao bulk endpoint (after sandbox proof)"}}`. Use the unslop skill, keep it accessible.

**Tests:** no `baseUrl` key; every field in the backend pathao schema has a label; `IntegrationForm` renders the environment as a select with Live/Sandbox and the password as a secret input.

**Commit:** `feat(dashboard): Platform Console edits the Pathao v2 fields`

## Task 22: `StorePicker`

**Files:** `dashbaord/src/components/courier/pathao/StorePicker.tsx` (new), `dashbaord/src/components/courier/pathao/StorePicker.test.tsx` (new).

Props `{value: string; onChange(storeId: string): void; disabled?: boolean}`. Loads `pathaoApi.stores()` with `ck.pathaoStores()`. Native `<select>` with a visible label "Pickup store"; option text `<name> — <address>`; inactive stores `disabled` with " (awaiting approval)"; help "New stores need about an hour of Pathao approval."; loading state `aria-busy`; 422 `COURIER_NOT_CONFIGURED` → "Save your Pathao login first, then pick a store."; other errors → "Could not load your Pathao stores." + Try again; zero stores → "No stores on this Pathao account yet." Use the unslop skill, keep it accessible.

**Tests:** lists active and disabled stores; selecting calls `onChange("130820")`; each error/empty state text; `disabled` prop disables the select.

**Commit:** `feat(dashboard): Pathao pickup store picker`

## Task 23: `WebhookPanel` and `GoLiveChecklist`

**Files:** `dashbaord/src/components/courier/pathao/WebhookPanel.tsx` (new), `dashbaord/src/components/courier/pathao/GoLiveChecklist.tsx` (new), `dashbaord/src/components/courier/pathao/WebhookPanel.test.tsx` (new), `dashbaord/src/components/courier/pathao/GoLiveChecklist.test.tsx` (new).

- `WebhookPanel {url: string|null; lastWebhookAt: string|null; secretsSet: {secret:boolean; integration:boolean}}`: callback URL in a read-only field + Copy (`useCopyCode`, announced); "Secret set / not set", "Integration secret set / not set" as text, not colour only; "Last webhook" via `DateTimeStamp`, else "None yet".
- `GoLiveChecklist {state: {callbackSeen; secretSaved; returnEventsTicked; testPressed}: boolean; canEdit: boolean; onToggle(field: "goLiveReturnEvents"|"goLiveTestPressed", value: boolean): Promise<void>}`. Items: "Callback URL set" (from `health.lastSignedWebhookAt`), "Secret saved" (`webhookSecret.isSet`), "3 return events ticked in Pathao", "TEST pressed for every event" — the last two are checkboxes saved through `onToggle`; the first two are read-only. Below `sm`, a `<details>` summary "N of 4 done". Use the unslop skill, keep it accessible.

**Tests:** copy button copies the URL; "None yet" without a webhook; ticking item 3 calls `onToggle("goLiveReturnEvents", true)`; `canEdit:false` disables the ticks; summary reads "2 of 4 done" for two true items.

**Commit:** `feat(dashboard): Pathao webhook panel and go-live checklist`

## Task 24: `PathaoSettings` card on Courier Settings (PFR-CM1–CM5)

**Files:** `dashbaord/src/components/courier/pathao/PathaoSettings.tsx` (new), `dashbaord/src/components/courier/pathao/PathaoSettings.test.tsx` (new), `dashbaord/src/pages/Courier/CourierSettingsPage.tsx`.

- Reads `pathaoApi.settings()` (`ck.pathaoSettings()`); loading/error states like `SteadfastSettings`. Header shows the health pill (Connected / Auth failed / Paused / Not tested yet) and, when `tokenExpiresAt`, "token valid for N days".
- Connection `IntegrationForm` with `enabled, environment, clientId, clientSecret, username, password`; `StorePicker` saving `{storeId}`; booking-defaults `IntegrationForm` with `defaultWeightKg, defaultItemType, defaultDeliverySpeed`; webhook `IntegrationForm` with `webhookSecret, webhookIntegrationSecret`; then `WebhookPanel` and `GoLiveChecklist`.
- Saving a new `environment` opens a `ReturnsModal` confirm: "Switching to Live drops the sandbox token and the store choice. Pick a store again, then turn Pathao back on." (Sandbox wording mirrored); confirm sends the patch plus `storeId: null, enabled: false`.
- Test copy per `reason`: `AUTH_FAILED` "Pathao refused the login. Check the client ID, secret, login email and password."; `RESTRICTED` "Pathao has restricted this account."; `RATE_LIMITED` "Pathao is limiting requests. Try again later."; `NO_STORE` "Connected. Choose a pickup store."; `STORE_MISSING` "That store is not on this Pathao account."; `STORE_INACTIVE` "That store is awaiting Pathao approval."; ok → "Connected — store active · N stores". HTTP 429 from our limiter → "Too many tests. Try again in a few minutes." After a test, invalidate `ck.pathaoSettings()` and `ck.pathaoStores()`.
- `CourierSettingsPage` renders `<PathaoSettings />` below `SteadfastSettings` under an `h2` "Pathao". Use the unslop skill, keep it accessible.

**Tests:** renders all sections; save sends only changed fields; environment change shows the dialog and the confirmed patch carries `storeId:null, enabled:false`; cancel sends nothing; each test reason shows its copy; no secret value ever rendered (masked values only); read-only user sees no Save.

**Commit:** `feat(dashboard): sellers connect Pathao from Courier Settings`

## Task 25: Global network guard for tests

**Files:** `backend/jest.config.js`, `backend/tests/setup/netGuard.js` (new), `backend/tests/unit/netGuard.test.js` (new).

- `setupFilesAfterEnv` gains `<rootDir>/tests/setup/netGuard.js`: `const nock = require("nock")` (the mapped wrapper, which restores itself per file); `beforeAll(() => { nock.disableNetConnect(); nock.enableNetConnect(/127\.0\.0\.1|localhost|\[::1\]/); })`. Files that call `enableNetConnect()` themselves keep working.
- Run the **full** suite (`npx jest --coverage --forceExit`). Accept only if the failing suites are a subset of the 14 known ones.
- **Fallback** (any new failure): revert `jest.config.js` and `netGuard.js`, and instead add `backend/tests/unit/netGuard.test.js` as a static check: every `tests/**/*.test.js` that mentions `pathao` and requires `nock` calls `nock.disableNetConnect()`. Report which suites broke.

**Tests:** without any per-file nock call, `axios.get("https://api-hermes.pathao.com/x")` rejects with code `ENETUNREACH`; an `http` server on `127.0.0.1` in the test is reachable.

**Commit:** `test: block real network calls in every test file` (or, fallback: `test: check that every Pathao test file blocks the network`)

## Task 26: Sprint gate

- `npx jest tests/unit/pathao* tests/unit/courier* tests/unit/steadfast* --forceExit` green 3 runs in a row.
- `npx jest tests/integration/pathao* tests/integration/migration026.test.js tests/integration/courierSettings.test.js tests/integration/settingsService.test.js tests/integration/settingsTesters.test.js tests/integration/integrationConfig.test.js tests/integration/shipmentProviderResolution.test.js tests/security tests/contract --forceExit` green.
- Full backend suite `npx jest --coverage --forceExit`: failing suites ⊆ the 14 known; coverage thresholds unchanged.
- `git grep -n "axios" backend/src/service/couriers/providers/pathao` → only `pathaoClient.js`.
- `git grep -n "baseUrl" backend/src/settings/definitions.js` → no line in the pathao section.
- `useLogScan` in every new Pathao test file; `docs/openapi.yaml` test green.
- Dashboard: `npx tsc -b` clean; `npx vitest run src/components/courier src/pages/Settings src/pages/Courier` green.
- Acceptance check: PFR-CM1–CM6 each traced to a task; no secret in responses (Task 18); location calls served from cache on the second call (Task 15). Report pre-existing failures separately.

---

## Owner / manual (not tasks)

- **Sandbox connection test by hand** with Pathao's shared sandbox credentials (CI env vars, never in git): save → Test → pick store → Test shows "Connected — store active".
- **Deploy:** run `npm run migrate` (026, 027); read 026's result for "Unknown Pathao URL …" notes and re-enable those stores after checking.
- **Pathao portal (owner actions PO1/PO2):** callback URL set to Velor's own webhook URL; the 3 return events ticked; TEST pressed per event — then tick the two self-declared checklist items.

## Carry to later sprints

- **P3:** `buildBookingInput` sets `input.prepaid`; shipment.service still pins `PROVIDER = "steadfast"` for booking, `assertCanCall` and `recordAccountEvent` texts are Steadfast-worded; the booking path must record Pathao auth failures in `CourierIntegrationState`; `POST /shipments/quote` with a tenant quote cache (`t:<tenant>:courier:pathao:quote:<inputHash>`, 1 h); `LocationPicker`, `ChargeQuote`; legacy `/courier/cities|zone|areas` proxy with `Deprecation: true`.
- **P4:** "Callback URL set" ticks only once the new webhook handler records signed Pathao webhooks; `CourierWebhookEvent.provider` enum and `ShipmentEvent.type` additions; returnProgress / ShipmentFlags provider-neutral types on the dashboard.
- **v1.1:** `POST /courier/settings/pathao/stores` (PS5, PQ8).
