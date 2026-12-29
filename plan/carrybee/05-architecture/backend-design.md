# Backend Design (CarryBee delta)

> Phase 3 · Shared services, routes, queue, cron, error and logging design: [Steadfast backend-design](../../steadfast/05-architecture/backend-design.md). Below: the interface extension, the CarryBee provider files, and the changes to shared services.

## 1. Provider interface extension

Additive changes to `backend/src/service/couriers/providers/CourierProvider.js` ([CRB-002](../11-risk-and-decisions/architecture-decisions.md)):

```js
// CourierContext (typedef)
// { tenantId, environment: "live"|"sandbox"|null, credentials: object /* opaque, per provider */,
//   baseUrl, shipmentId?, batchId?, webhookHealthy?: boolean, signatureMode?: string }

// BookingInput gains optional fields (Steadfast ignores them):
// weightGrams, itemQuantity, location: {cityId, zoneId, areaId, source}, storeId,
// options: { deliverySpeed: "normal"|"express", productType: "parcel"|"book"|"document", closedBox: boolean }

const DEFAULT_CAPABILITIES = Object.freeze({
  /* existing */ cancel: false, sandbox: false, bulk: "none", bulkMax: 0, returnRequest: "none",
  chargeQuote: false, balance: false, payouts: false, webhookAuth: "none", weightUnit: null,
  /* new */ reversePickup: "none", exchange: false, stores: false, locations: "none", webhookHandshake: false,
});

// New default-unsupported methods
async cancel(ctx, ref, reason)                       // -> { outcome: "accepted"|"refused"|"unknown", error? }
async createReversePickup(ctx, { parentRef, input }) // -> BookingResult (parentRef null = standalone)
async createExchange(ctx, parentRef, input)          // -> BookingResult
async listStores(ctx)                                // -> [{ id, name, address, cityId, zoneId, areaId, approved, active, defaultPickup, defaultReturn, pendingCount }]
async createStore(ctx, input)                        // -> { created: true } (no id; caller lists and matches)
async listCities(ctx) / listZones(ctx, cityId) / listAreas(ctx, cityId, zoneId)
async suggestAreas(ctx, search) / resolveAddress(ctx, text) // -> { cityId, zoneId, areaId? } | null
webhookHandshake(headers, body, secrets)             // -> null | { status, headers } (answer before normal processing)
verifyWebhook(headers, rawBody, secrets, mode)       // -> "verified"|"unverified"|"failed"
parseWebhook(headers, body)                          // -> [{ kind: "status"|"booking_result"|"money"|"fees"|"unknown",
                                                     //      consignmentId, invoice, position, providerStatus, occurredAt, data }]
```

The existing `bookMany` keeps its signature; its result map may now contain `{outcome: "submitted"}` items for async providers (the caller leaves those shipments in `booking` and stores `position`).

## 2. CarryBee provider files

`backend/src/service/couriers/providers/carrybee/` (no Mongo, no models):

| File | Responsibility | Pure? |
|---|---|---|
| `carrybeeClient.js` | The only axios use. Headers `Client-ID`, `Client-Secret`, `Client-Context`, `Accept`, `Content-Type`. Base URL from `ctx.environment` + platform setting; **refuses** a base URL that does not match the environment's allowed host. Timeouts, read retries, pause check (`courierPauseStore`, provider `carrybee`), rate limiter, one-line `logCall`. Never retries writes | no |
| `carrybeeResponse.js` | `normalizeResponse(operation, httpStatus, body)` → shared envelope; money parsing; `causes` → fields; `uncertain` for writes | yes |
| `carrybeeMapper.js` | `validate(input)`, `toOrderPayload(input)`, `toBulkPayload(inputs)` (returns `{payload, positions}`), `toStorePayload`, `toReversePickupPayload`, `toExchangePayload`, `toCancelPayload`. Limits from [field-validation](../04-api-guide/business-rules/field-validation.md); refuses, never truncates (except generated description) | yes |
| `carrybeeStatus.js` | `normalise`, `mapStatus` table, require-time drift check against `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS`; never throws | yes |
| `carrybeeLocation.js` | `resolve(ctx, address, {cache})` resolution order; cache via an injected store (tenant `cache.util` and platform `p:` keys are passed in by the service, so the provider folder stays free of tenant data access) | no (I/O via injected client and cache) |
| `carrybeeWebhook.js` | `handshake`, `verify` (modes + sandbox probe), `parse`, `dedupeKey` | yes |
| `carrybeeProvider.js` | Implements the contract with the files above; `capabilities(ctx)` | no |

Registry: `providers/index.js` `BUILT_IN.carrybee`.

## 3. Services (shared files, CarryBee-aware through capabilities)

### ShipmentService (`service/couriers/shipment.service.js`, Steadfast Sprint 2)

| Change | Detail |
|---|---|
| `prepare` step | Before `book`, when `capabilities.locations === "ids"`: resolve location; when `weightUnit === "g"`: compute `weightGrams`; when `stores`: check the default store is approved (from `CourierIntegrationState`) |
| Provider choice | `POST /shipments` takes `provider` (default: the tenant's only enabled courier; required when two are enabled) |
| Kinds | `book` creates `kind: "forward"`; new `createReversePickup` and `createExchange` create linked shipments |
| Cancel | `cancel(shipmentId, reason, actor)` when `capabilities.cancel`; otherwise keeps Steadfast's "record + portal instructions" path |
| Environment | `ctx.environment` from settings; stored on the shipment |

### ShipmentSyncService

Accepts `parseWebhook` items; `unverified` → enqueue `carrybee:reread` (debounced); `verified` → apply then reread. Applies E10 results through `mapStatus`. Ordering rule by `occurredAt`.

### CourierBatchService

Async mode: chunk → store positions → acquire `p:courier:carrybee:bulk:<credHash>` lock → `bookMany` → items `submitted` → schedule `carrybee:bulk-deadline`. `completeItem(batchId|invoice|position, result)` called by the sync service. Fallback mode (webhook unhealthy): one `book` per item.

### CarryBeeStoreService (`service/couriers/carrybeeStore.service.js`, new, tenant-scoped)

`list()`, `create(outletId, locationIds, overrides)` (duplicate-name guard, create → list → match), `setDefault(storeId)`, `refresh()` (nightly) → `CourierIntegrationState.carrybee.store`.

## 4. Controllers and routes

| Route | Controller | Permission |
|---|---|---|
| `GET/PATCH /courier/settings/carrybee`, `POST /courier/settings/carrybee/test` | existing `courierSettings.controller` (add `"carrybee"` to `COURIERS`) | `courier-merchant` |
| `POST /courier/settings/carrybee/webhook-secret` | new action in `courierSettings.controller` | `courier-merchant:edit` |
| `GET /courier/carrybee/stores`, `POST /courier/carrybee/stores`, `PATCH /courier/carrybee/stores/default` | new `carrybee.controller.js` | `courier-merchant:view` / `:edit` |
| `GET /courier/carrybee/locations/cities`, `…/cities/:cityId/zones`, `…/cities/:cityId/zones/:zoneId/areas`, `GET …/locations/suggest?q=`, `POST …/locations/resolve` | `carrybee.controller.js` | `courier-delivery:view` |
| `POST /shipments/:id/cancel` | shipment controller (shared) | `courier-delivery:edit` |
| `POST /shipments/:id/reverse-pickup`, `POST /shipments/reverse-pickup` | shipment controller | `courier-return:add` |
| `POST /shipments/:id/exchange` | shipment controller | `courier-delivery:add` |
| `POST /hooks/carrybee/:webhookKey` | `courierHook.controller.handleCarrybee` | none (key + signature) |

Full contracts: [internal-api-contracts](../09-dashboard-api-integration/internal-api-contracts.md).

## 5. Validation (Joi)

`validation/carrybee.validation.js`: store create (lengths, integer ids), location query (`q` ≥ 3), resolve (`text` ≥ 10), cancel (`reason` 3-199), reverse pickup / exchange bodies (limits from field-validation). The mapper re-checks; Joi gives the dashboard early field errors.

## 6. Queue and worker

Shared `courier` queue (Steadfast Sprint 3). Job names and ids:

| Job | jobId | Attempts | Purpose |
|---|---|---|---|
| `carrybee:bulk-chunk` | `cb:chunk:<batchId>:<n>` | 1 (never re-send a chunk) | send one E9 chunk under the account lock |
| `carrybee:bulk-deadline` | `cb:deadline:<batchId>:<n>` | 3 | reconcile unresolved items by E10 |
| `carrybee:book-one` | `cb:book:<shipmentId>` | 1 | fallback per-item booking |
| `carrybee:reread` | `cb:reread:<shipmentId>:<floor(now/60s)>` | 3 (backoff) | E10 after a webhook |
| `carrybee:stores-refresh` | `cb:stores:<tenantId>:<date>` | 3 | nightly store state |

All through `tenantJob`.

## 7. Cron

Shared poll cron picks due CarryBee shipments (`sync.nextPollAt`). Nightly `carrybee:stores-refresh` per tenant with CarryBee enabled. Both under the Redis lock (Steadfast ADR-013).

## 8. Webhook handler

```
POST /api/v1/hooks/carrybee/:webhookKey
  express.raw({ type: "*/*", limit: COURIER_CARRYBEE_WEBHOOK_MAX_BODY_KB })   // route-level; must run before the global express.json() consumes the stream
  webhookRateLimiter (per key)
  resolveWebhookTenant                                                          // existing, 404 on unknown key
  handleCarrybee:
    settings = getSettings(tenant).carrybee; if !enabled → 404
    body = JSON.parse(raw)  (bad JSON → 400, stored as rejected)
    if provider.webhookHandshake(...) → 202 + X-CB-Webhook-Integration-Header; state.handshakeAt = now; return
    result = provider.verifyWebhook(headers, raw, {secret, previous}, mode)
    if result === "failed" → store rejected, 401
    store CourierWebhookEvent {dedupeKey, verification: result, signatureProbe?}; duplicate → 200
    enqueue carrybee:webhook-process {eventId}; 200 {"ok":true}
```

Mounting note: `app.js:85` registers `express.json()` for every route. The hooks router (or just this route) must be registered **before** it, or `express.json` must skip `/api/v1/hooks/carrybee`. The same change serves Steadfast ADR-017.

## 9. Error handling

Shared codes plus `CARRYBEE_STORE_NOT_READY` (422), `CARRYBEE_STORE_NOT_FOUND` (422), `CARRYBEE_STORE_EXISTS` (409), `CARRYBEE_LOCATION_REQUIRED` (422, standalone reverse pickup), `CARRYBEE_BULK_NO_RESULT` (item only). Mapping table: [errors](../04-api-guide/request-response/errors.md).

## 10. Caching

| Key | Scope | TTL |
|---|---|---|
| `p:courier:carrybee:<env>:loc:*` | platform | 24 h |
| `t:<tenantId>:carrybee:addr:<hash>` | tenant | 30 d |
| `t:<tenantId>:carrybee:stores` | tenant | 5 min |
| `p:courier:carrybee:bulk:<credHash>` | lock | deadline + 5 min |
| `p:courier:carrybee:pause:<credHash>` | pause | per pause |

## 11. Logging

`[Courier:carrybee] <operation> <status|ERR> <ms>ms shipment=<id|->`. Operations: `cities`, `zones`, `areas`, `area_suggestion`, `address_details`, `store_create`, `stores`, `create_order`, `orders_bulk`, `details`, `cancel`, `reverse_pickup`, `reverse_pickup_from`, `exchange`. Redaction keys extended first (gap G1/G2).
