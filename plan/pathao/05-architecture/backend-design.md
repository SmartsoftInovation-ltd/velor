# Backend Design (Pathao delta)

> Phase 3 · Back to [README](../README.md). Shared services (ShipmentService, ShipmentSyncService, queue, cron, controllers, Joi, caching): [../../steadfast/05-architecture/backend-design.md](../../steadfast/05-architecture/backend-design.md). This page covers only what Pathao adds.

## 1. Interface extensions

Additive changes to `backend/src/service/couriers/providers/CourierProvider.js` ([PTH-002](../11-risk-and-decisions/architecture-decisions.md)). Steadfast keeps working unchanged.

### 1.1 Context

```js
/** @typedef {Object} CourierContext
 *  @property {string} tenantId
 *  @property {Object} credentials      // provider-shaped:
 *     // steadfast: {apiKey, secretKey}
 *     // pathao:    {clientId, clientSecret, username, password}
 *  @property {string} baseUrl           // pathao: from environment table, never typed by a user
 *  @property {"sandbox"|"live"} [environment]
 *  @property {number} [storeId]         // pathao default pickup store
 *  @property {string} [shipmentId] @property {string} [batchId]
 */
```

### 1.2 BookingInput additions (ignored by Steadfast)

```js
// weightKg: number                      (pathao: 0.5–10)
// itemType: "document"|"parcel"         (pathao 1|2)
// deliverySpeed: "normal"|"on_demand"   (pathao 48|12)
// itemQuantity: number
// destination: {cityId, zoneId, areaId} (any may be null → key omitted)
// storeId: number                       (override of ctx.storeId)
```

### 1.3 New optional methods (default: throw `ACTION_NOT_SUPPORTED`)

| Method | Returns | Pathao call |
|---|---|---|
| `testConnection(ctx)` | `{ok, detail:{tokenIssued, storeFound, storeActive, stores:[…]}}` | issue-token + `GET /stores` |
| `listStores(ctx)` | `[{storeId, name, address, active, cityId, zoneId, isDefault, isDefaultReturn}]` | `GET /stores` (all pages) |
| `createStore(ctx, input)` | `{accepted:true, name}` | `POST /stores` |
| `lookupLocations(ctx, level, parentId)` | `[{id, name, homeDelivery?, pickup?}]` for `level ∈ city\|zone\|area` | city/zone/area lists |
| `quoteCharge(ctx, input)` | `{finalPrice, price, discount, promoDiscount, additionalCharge, codPercentage, codEnabled, planId}` | price-plan |
| `webhookResponseHeaders(secrets)` | `{ "X-Pathao-Merchant-Webhook-Integration-Secret": … }` | — |
| `nextPollDelay(shipment, health)` | ms | — |

Existing methods for Pathao: `validate`, `book`, `bookMany`, `getStatus` (order info by consignment), `verifyWebhook`, `parseWebhook`, `mapStatus`, `capabilities`. **Not supported**: `findByInvoice`, `getTracking`, `getReturnProgress`, `requestReturn`, `listCancelRequests`, `listReturns`, `listPayouts`, `getPayout`, `getBalance`.

### 1.4 Capabilities

```js
// DEFAULT_CAPABILITIES gains: statusSource: "poll", locations: false, stores: false
// bulk gains the value "queued"
pathao.capabilities() = {
  cancel: false, sandbox: true, bulk: "queued", bulkMax: 500 /* our batch cap */,
  returnRequest: "none", chargeQuote: true, balance: false, payouts: false,
  webhookAuth: "sharedSecret", weightUnit: "kg",
  statusSource: "webhook", locations: true, stores: true,
}
```

`steadfastProvider.capabilities()` adds `statusSource: "poll", locations: false, stores: false` (one-line change + test update). Dashboard `CourierCapabilities` in `dashbaord/src/components/courier/types.ts` gains the same fields; `Shipment.provider` becomes `"steadfast" | "pathao"`.

## 2. Pathao client

`providers/pathao/pathaoClient.js` — the only module that talks to Pathao (pattern: `providers/steadfast/steadfastClient.js`).

| Concern | Rule |
|---|---|
| Construction | `createPathaoClient({environment, credentials, tenantId, shipmentId, tokenManager, pauseStore, rateLimiter, timeouts, now, sleep})`; throws `COURIER_NOT_CONFIGURED` when any credential is missing |
| Base URL | `PATHAO_BASE_URLS[environment]` (`live` → `https://api-hermes.pathao.com`, `sandbox` → `https://courier-api-sandbox.pathao.com`), overridable only by platform env vars |
| Headers | `Authorization: Bearer <token from tokenManager>`, `Content-Type: application/json`, `Accept: application/json` |
| `validateStatus: () => true` | Every status goes to `pathaoResponse.normalizeResponse` |
| Reads | `order_info`, `stores`, `city_list`, `zone_list`, `area_list`, `price_plan` (a quote creates nothing, so it is treated as a read) — up to 3 attempts with backoff on retryable errors |
| Writes | `create_order`, `bulk_order`, `create_store` — 1 attempt; a network error or 5xx → `uncertain: true` |
| 401 on any data call | `tokenManager.invalidate()` then one repeat (reads, and writes only per A-P4) |
| 429 | `pauseStore.setKeyPause("pathao", credHash, {reason:"lockout", until})` |
| Pause check | Before every call; paused → `COURIER_RATE_LIMITED` (503) or `COURIER_AUTH_FAILED` (when reason `auth`) |
| Logging | `logCall({provider:"pathao", operation, httpStatus, ms, shipmentId, errorCode, attempt})` only |
| Never | log/return the token, credentials, request bodies or axios `config`/`request`/error objects |

Functions: `issueToken`, `refreshToken` (used only by the token manager), `createOrder(payload)`, `createOrdersBulk(items)` (1–50), `orderInfo(cid)`, `listStores({page})`, `createStore(payload)`, `cities()`, `zones(cityId)`, `areas(zoneId)`, `pricePlan(payload)`.

## 3. Token manager

`providers/pathao/pathaoTokenManager.js` ([PTH-003](../11-risk-and-decisions/architecture-decisions.md), [02-authentication](../04-api-guide/02-authentication.md#our-token-rules-design-pth-003)).

```
getAccessToken(ctx):
  hash = credHash(ctx)                      // sha256(env|clientId|username).slice(0,16)
  t = redis.get(tokenKey(tenantId, hash))
  if t and t.expiresAt - now > REFRESH_BEFORE: return t.accessToken
  lock = SET lockKey NX PX 10000
  if !lock: wait up to 5 s polling the cache; return the new token or throw COURIER_UNAVAILABLE
  try:
    if t?.refreshToken: r = refresh(t.refreshToken)
       on 400/401: r = passwordGrant()       // once
    else: r = passwordGrant()
    on 400/401 from passwordGrant: pause(hash, "auth"); emit auth_failed; throw COURIER_AUTH_FAILED
    save {accessToken, refreshToken, expiresAt: now + expires_in*1000, issuedAt}
  finally: DEL lockKey (only if we own it)
invalidate(ctx): delete accessToken (keep refreshToken)
forget(tenantId, hash): delete token + pause keys   // called by settings save
```

No Mongo; Redis via an injected client (tests use an in-memory fake). Fails closed: if Redis is down, issue a token per call (logged once as `[Courier:pathao] token-cache unavailable`) — acceptable at low volume; never blocks booking.

## 4. Mapper, status, webhook, response (pure)

| File | Role | Tests |
|---|---|---|
| `pathaoMapper.js` | `validate(input)` and `toCreateOrderPayload(input)` with the [field rules](../04-api-guide/business-rules/field-validation.md); omits null city/zone/area keys; integer COD | Every limit edge; payload equals fixture |
| `pathaoStatus.js` | `EVENT_TABLE` and `SLUG_TABLE` from [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md); `mapEvent(event)`, `mapStatus(slug)`; require-time check against `SHIPMENT_STATUSES`/`SHIPMENT_BUCKETS` | All 24 events; unknown → unchanged |
| `pathaoWebhook.js` | `verify(headers, secrets)` with `secretEquals`; `parse(body)`; `dedupeKey(body)` | Wrong/missing secret; each event fixture |
| `pathaoResponse.js` | `normalizeResponse({operation, httpStatus, body})`, `networkFailure(code)`, `stripTags` | Every row of [errors.md](../04-api-guide/request-response/errors.md) |
| `pathaoLocations.js` | Cached lookups + `matchCity(name, cities)` with the alias table | Alias and trim cases (`" Bonolota"`) |
| `pathaoProvider.js` | Glue implementing the contract | Booked / rejected / unknown / 401-refresh / 429 |

## 5. Services (shared, Pathao-specific branches are capability-driven)

| Shared service | Pathao effect (no `if (provider === "pathao")`) |
|---|---|
| `shipment.service.book` | Builds `BookingInput` incl. `weightKg`, `destination`, `storeId` when `capabilities().locations`/`stores`; on `outcome:"unknown"` sets `unknown_booking` and, when `findByInvoice` is unsupported, schedules `awaitWebhook:<shipmentId>` (30 min) instead of `reconcile` |
| `bulk` job | `bulk:"queued"` + `bulkMode:"single"` → iterate `book` per item with concurrency 2 |
| `shipmentSync.service` | `statusSource:"webhook"` → poll only stale shipments using `nextPollDelay` |
| Webhook controller | Calls `provider.verifyWebhook`, then `provider.webhookResponseHeaders` on success |
| Settings | `testConnection` when present, else the legacy tester |

## 6. Controllers and routes (new or changed)

| Route | Change |
|---|---|
| `GET/PATCH /courier/settings/pathao`, `POST /courier/settings/pathao/test` | Add `"pathao"` to `COURIERS` (`courierSettings.controller.js:16`); owner fields per [database-design §2](database-design.md#2-tenantsettings-pathao-section); test → `testConnection` |
| `GET /courier/settings/pathao/stores` | New; `courier-merchant:view`; store picker |
| `POST /courier/settings/pathao/stores` | New (v1.1, PQ8); `courier-merchant:edit` |
| `GET /courier-locations/pathao/cities`, `/cities/:cityId/zones`, `/zones/:zoneId/areas` | New, `courier-delivery:view`; replaces `/courier/cities`, `/zone/:cityId`, `/areas/:zoneId` |
| `POST /shipments/quote` | New, `courier-delivery:add`; providers with `chargeQuote` only |
| `POST /shipments/:id/resolve` | New, `courier-delivery:add`; body `{found:true, consignmentId}` or `{found:false}` for `unknown_booking` (PTH-004) |
| `POST /hooks/pathao/:webhookKey` | Same path, new handler ([webhooks](../04-api-guide/webhooks/README.md)) |
| Legacy `/courier/pathao-*`, `/courier/order-shortinfo/:id`, `/courier/cities|zone|areas` | Proxy, `Deprecation: true`, removed in Pathao Sprint 5 |

Full contracts: [internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md).
