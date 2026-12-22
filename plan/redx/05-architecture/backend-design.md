# Backend Design (RedX delta)

> Phase 3 · Shared design: Steadfast [backend-design](../../steadfast/05-architecture/backend-design.md). Folder layout: [folder-structure-proposal](../07-implementation-plan/folder-structure-proposal.md). Internal API: [internal-api-contracts](../09-dashboard-api-integration/internal-api-contracts.md).

## 1. Interface extensions (RDX-002)

Additive changes to `backend/src/service/couriers/providers/CourierProvider.js`. Every new method defaults to `throw notSupported(this, "<name>")`; Steadfast keeps working with no change.

```js
// New methods (default: ACTION_NOT_SUPPORTED)
async cancel(ctx, ref, reason) {}            // ref {consignmentId} → {accepted: bool, message}
async listAreas(ctx, filter) {}              // filter {postCode}|{district}|{} → [{id, name, postCode, division, zoneId}]
async listPickupStores(ctx) {}               // → [{id, name, address, phone, areaId, areaName, createdAt}]
async getPickupStore(ctx, id) {}             // → store | null
async createPickupStore(ctx, input) {}       // input {name, phone, address, areaId} → store
async quoteCharge(ctx, input) {}             // input {pickupAreaId, deliveryAreaId, codAmount, weightGrams} → {deliveryCharge, codCharge}

// Changed signature (backward compatible)
mapStatus(providerStatus, extra = {}) {}     // RedX passes {deliveryType}; result may carry flagOnly/settlement/attention
```

`DEFAULT_CAPABILITIES` gains `reconcileByInvoice: false`, `areas: "none"`, `pickupStores: "none"`. Steadfast's `capabilities()` adds `reconcileByInvoice: true` (it has `findByInvoice`); nothing else changes for Steadfast.

`BookingInput` (JSDoc) gains optional fields; Steadfast's mapper ignores them:

| Field | Type | RedX use |
|---|---|---|
| `weightGrams` | integer | `parcel_weight` |
| `destination` | `{areaId, areaName}` | `delivery_area_id`, `delivery_area` |
| `pickupStoreId` | string | `pickup_store_id` |
| `declaredValue` | integer | `value` |
| `items` | `[{name, category, value}]` | `parcel_details_json` |
| `closedBox` | boolean | `is_closed_box` |

`CourierContext.credentials` becomes provider-shaped: Steadfast `{apiKey, secretKey}`, RedX `{accessToken}`; plus `environment` (`sandbox`|`live`).

Shared service rules that RedX needs (to be implemented in the shared `ShipmentService`/`ShipmentSyncService` when they are built, Steadfast sprints 2 and 5):

| Rule | Where |
|---|---|
| If `capabilities().reconcileByInvoice === false`, an `unknown` booking result is never retried or reconciled automatically; the shipment waits for staff ([RDX-006](../11-risk-and-decisions/architecture-decisions.md)) | ShipmentService, reconcile job |
| A `flagOnly` mapping updates flags only (`settlement`, `attention`), never `status` | ShipmentSyncService |
| `cancelRequest.providerAccepted` set when `cancel()` returns `accepted: true`; schedule polls at +0, +2, +10, +60 min | ShipmentService.cancel |
| Context built from `shipment.environment` (not the current settings mode) for every call after booking | `getCourierContext(provider, environment)` |
| Bulk for `bulk: "none"` providers enqueues one `book:<shipmentId>` job per order | bulk service |

## 2. RedX provider modules

`backend/src/service/couriers/providers/redx/`

| Module | Pure? | Responsibility |
|---|---|---|
| `redxClient.js` | no (only HTTP module) | `axios.create` per call with header `API-ACCESS-TOKEN: Bearer <token>`; timeouts from `COURIER_HTTP_*`; read retries (3, backoff + jitter, cap 10 s, `Retry-After`); writes never retried; 401 → pause token (`courierPauseStore`, reason `auth`, until settings change) + `COURIER_AUTH_FAILED`; 403 → `COURIER_ACCOUNT_RESTRICTED`; 429 → pause `Retry-After` or 5 min; `logCall({provider: "redx", …})`; never logs bodies or headers |
| `redxResponse.js` | yes | Per-operation success tests and error classification ([errors](../04-api-guide/request-response/errors.md)); `uncertain` for writes |
| `redxMapper.js` | yes | `validate(input)`, `toCreateParcelPayload(input, {weightUnit})`, `toCancelPayload(trackingId, reason)`, `toPickupStorePayload(input)`, `toChargeQuery(input)`; refuses, never truncates ([field-validation](../04-api-guide/business-rules/field-validation.md)) |
| `redxStatus.js` | yes | `REDX_STATUSES`, `REDX_DELIVERY_TYPES`, `mapStatus(status, {deliveryType})` with the require-time guard ([status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md)) |
| `redxWebhook.js` | yes | `parseWebhook(body)` → `{trackingId, status, deliveryType, invoice, messageEn, messageBn, occurredAt}`; `dedupeKey(body)`; `tokenMatches(given, current, previous, previousValidUntil, now)` with `crypto.timingSafeEqual` on equal-length buffers |
| `redxProvider.js` | no Mongo | `class RedxProvider extends CourierProvider`: `book`, `getStatus` (info → `{providerStatus, deliveryType, deliveryCharge, codAmount, areaId, weight, ...mapStatus}`), `getTracking`, `cancel`, `listAreas`, `listPickupStores`, `getPickupStore`, `createPickupStore`, `quoteCharge`, `parseWebhook`, `mapStatus`, `capabilities`. `bookMany` and `findByInvoice` stay not supported |

Context resolution: `getCourierContext("redx", environment)` reads the tenant's `redx` settings and returns `{tenantId, environment, baseUrl: environment === "live" ? liveBaseUrl : sandboxBaseUrl, credentials: {accessToken: environment === "live" ? liveToken : sandboxToken}}`; missing token → `COURIER_NOT_CONFIGURED`.

## 3. Settings

New section in `backend/src/settings/definitions.js`:

```js
redx: {
  path: "couriers/redx",
  isActive: (s) => s.enabled,
  fields: {
    enabled:              { type: "boolean", default: false, ownerEditable: true },
    mode:                 { type: "enum", values: ["sandbox", "live"], default: "sandbox", ownerEditable: true },
    sandboxToken:         { type: "secret", ownerEditable: true, requiredWhen: (s) => s.mode === "sandbox" },
    liveToken:            { type: "secret", ownerEditable: true, requiredWhen: (s) => s.mode === "live" },
    defaultPickupStoreId: { type: "string", pattern: /^\d{1,12}$/, default: "", ownerEditable: true },
    defaultWeightGrams:   { type: "integer", default: 500, ownerEditable: true },   // min 1, max 30000
    closedBoxDefault:     { type: "boolean", default: false, ownerEditable: true },
    sandboxBaseUrl:       { type: "uri", default: "https://sandbox.redx.com.bd/v1.0.0-beta", required: true },
    liveBaseUrl:          { type: "uri", default: "https://openapi.redx.com.bd/v1.0.0-beta", required: true },
    webhookToken:         { type: "secret" },
    webhookTokenPrevious: { type: "secret" },
    webhookTokenRotatedAt:{ type: "string", default: "" },   // ISO; grace = 7 days
  },
},
```

`requiredWhen` is a small, generic addition to `missingRequired` (`settings.service.js:113`) and `requiredFor` (`testers.js:88`), falling back to `required`. The section also sets the existing `isConfigured` hook (`settings.service.js:118-122`) to `(s) => Boolean(s.mode === "live" ? s.liveToken : s.sandboxToken)` so `getFeatures().couriers.redx` is true only when the selected mode has a token. Token save strips a leading `Bearer `. Non-secret metadata (`tokenExpiresAt` per mode, default store snapshot) is stored in `CourierIntegrationState` (shared model) or, before it exists, in plain fields `sandboxTokenExpiresAt`/`liveTokenExpiresAt` (string, platform-only).

Other settings changes: `getFeatures().couriers.redx`; `getWebhookUrls().redx` returns the URL **without** the token (the token is shown once, by the generate/rotate endpoint); `TESTERS.redx` calls `GET /pickup/stores` with the selected mode's token and returns `{mode, pickupStores: <count>}`, with 401/403 messages in the style of `STEADFAST_REJECTIONS`.

## 4. Controllers and routes

| Route | Controller | Notes |
|---|---|---|
| `GET|PATCH /courier/settings/redx`, `POST /courier/settings/redx/test` | existing `courierSettings.controller.js` | `COURIERS = ["steadfast", "redx"]` |
| `POST /courier/settings/redx/webhook-token` | new action in the same controller | Generates or rotates; returns the full URL once |
| `GET /courier/redx/areas?postCode=&district=&q=` | new `redxLookup.controller.js` | Cached; `courier-delivery:view` |
| `GET /courier/redx/pickup-stores`, `POST /courier/redx/pickup-stores` | same | `courier-merchant:view` / `edit`; audit on create |
| `GET /courier/redx/charge-quote?…` | same | `courier-delivery:view`; rate-limited 30/min per tenant |
| `POST /hooks/redx/:webhookKey` | new `courierHooks.controller.handleRedxHook` | `resolveWebhookTenant` → token check → store → 200 → enqueue |
| Shared `/shipments/*` (Steadfast H1–H19) | shared | `provider: "redx"` in body; `POST /shipments/:id/cancel-request` (Steadfast H14) calls `provider.cancel()` when `capabilities().cancel` is true, otherwise records instructions as for Steadfast |

## 5. Queue and worker

Shared courier queue and worker (Steadfast sprint 3). RedX job types reuse the shared names: `book:<shipmentId>` (bulk items), `sync:<shipmentId>:<slot>`, `tracking:<shipmentId>`. Per-token limiter key `p:courier:redx:rl:<tokenHash>`. No RedX-only queue.

## 6. Errors

Same codes as Steadfast (`COURIER_NOT_CONFIGURED`, `COURIER_VALIDATION_FAILED`, `COURIER_AUTH_FAILED`, `COURIER_ACCOUNT_RESTRICTED`, `COURIER_RATE_LIMITED`, `COURIER_UNAVAILABLE`, `ACTION_NOT_SUPPORTED`). New: `REDX_AREA_REQUIRED` (422), `REDX_PICKUP_STORE_REQUIRED` (422), `REDX_WEIGHT_UNVERIFIED` (422, live booking before the gate), `CANCEL_NOT_ALLOWED` (422), `WEBHOOK_TOKEN_INVALID` (401, webhook only).
