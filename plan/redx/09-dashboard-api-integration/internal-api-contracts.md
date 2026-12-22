# Internal API Contracts (RedX)

> Phase 4 · Shared contracts (Shipment DTO, `/shipments/*` H1–H19, socket events): Steadfast [internal-api-contracts](../../steadfast/09-dashboard-api-integration/internal-api-contracts.md). Mount points below follow the **code as built** (`/courier/settings/:courier`, `routes/api/courier.api.js`), which differs from the Steadfast plan's `/courier-settings/*` naming.

## 1. Endpoint list

### Settings (existing controller, `redx` added)

| # | Method | Path | Permission | Purpose | RedX call |
|---|---|---|---|---|---|
| RS1 | GET | `/courier/settings/redx` | `courier-merchant:view` | Schema (owner fields), masked values, `connected`, token expiry, webhook status | — |
| RS2 | PATCH | `/courier/settings/redx` | `courier-merchant:edit` | Save owner fields; strips `Bearer ` | — |
| RS3 | POST | `/courier/settings/redx/test` | `courier-merchant:edit` (+ `courierTestLimiter`) | Test selected mode's token | `GET /pickup/stores` |
| RS4 | POST | `/courier/settings/redx/webhook-token` | `courier-merchant:edit` | Generate/rotate; returns the full URL **once** | — |

### RedX lookups (new `redxLookup.controller.js`)

| # | Method | Path | Permission | Purpose | RedX call |
|---|---|---|---|---|---|
| RL1 | GET | `/courier/redx/areas?env=&postCode=&district=&q=` | `courier-delivery:view` | Areas (cached 24 h, platform) | `GET /areas` |
| RL2 | GET | `/courier/redx/pickup-stores?env=` | `courier-merchant:view` or `courier-delivery:view` | Stores (cached 10 min, tenant) | `GET /pickup/stores` |
| RL3 | POST | `/courier/redx/pickup-stores` | `courier-merchant:edit` | Create store; audit | `POST /pickup/store` |
| RL4 | GET | `/courier/redx/charge-quote?env=&pickupAreaId=&deliveryAreaId=&weightGrams=&codAmount=` | `courier-delivery:view` (30/min per tenant) | Estimate (cached 1 h, tenant) | `GET /charge/charge_calculator` |
| RL5 | GET | `/courier/redx/area-suggestion?orderId=` | `courier-delivery:view` | History + post-code suggestion for one order | `GET /areas?post_code=` (cached) |

### Shared shipments (RedX behaviour)

| # | Path | RedX behaviour |
|---|---|---|
| H3 | `POST /shipments` | Body adds `provider: "redx"`, `redx: {areaId, areaName, pickupStoreId, weightGrams, declaredValue, closedBox}`; responses as Steadfast plus 422 `REDX_AREA_REQUIRED`, `REDX_PICKUP_STORE_REQUIRED`, `REDX_WEIGHT_UNVERIFIED` |
| H4 | `POST /shipments/bulk` | `provider: "redx"` → queued singles; response adds `needsArea: [orderId]` |
| H12 | `POST /shipments/:id/refresh` | `GET /parcel/info` + `GET /parcel/track` |
| H13 | `POST /shipments/:id/retry` | Refused for `unknown_booking` on RedX (use H20) |
| H14 | `POST /shipments/:id/cancel-request` | Calls `PATCH /parcels` when status `booked`; 422 `CANCEL_NOT_ALLOWED` otherwise |
| H20 (new, shared) | `POST /shipments/:id/resolve` `{action: "attach", trackingId}` or `{action: "not_booked", note}` | `courier-delivery:edit`; attach validates with `GET /parcel/info` |

### Webhook

| # | Method | Path | Auth |
|---|---|---|---|
| RW1 | POST | `/hooks/redx/:webhookKey?token=<token>` | Tenant from key; token constant-time vs current/previous; 401 on failure; 200 `{"status":"ok"}` |

## 2. Representative contracts

### RS1 response `data`

```json
{
  "schema": { "key": "redx", "fields": [ { "name": "enabled", "type": "boolean" }, { "name": "mode", "type": "enum", "values": ["sandbox", "live"] }, { "name": "sandboxToken", "type": "secret" }, { "name": "liveToken", "type": "secret" }, { "name": "defaultPickupStoreId", "type": "string" }, { "name": "defaultWeightGrams", "type": "integer" }, { "name": "closedBoxDefault", "type": "boolean" } ] },
  "values": { "enabled": true, "mode": "sandbox", "sandboxToken": { "isSet": true }, "liveToken": { "isSet": false }, "defaultPickupStoreId": "1", "defaultWeightGrams": 500, "closedBoxDefault": false },
  "connected": true,
  "tokenExpiresAt": { "sandbox": null, "live": null },
  "webhook": { "generated": false, "urlMasked": null, "lastReceivedAt": null, "rejected24h": 0 },
  "liveBookingAllowed": false
}
```

### RS4 response `data` (only time the token is visible)

```json
{ "url": "https://api.example.com/api/v1/hooks/redx/<webhookKey>?token=<new token>", "previousValidUntil": "2026-12-29T07:05:31Z" }
```

### RL1 response `data`

```json
{ "environment": "sandbox", "areas": [ { "id": "1", "name": "Mohammadpur(Dhaka)", "postCode": "1207", "division": "Dhaka", "zoneId": "1" } ], "cachedAt": "2026-12-22T07:00:00Z", "stale": false }
```

### H3 request (RedX)

```json
{ "orderId": "6790a0ffe4b0f1a2b3c4d001", "provider": "redx",
  "redx": { "areaId": "1", "areaName": "Mohammadpur(Dhaka)", "pickupStoreId": "1", "weightGrams": 500, "declaredValue": 1200, "closedBox": false },
  "overrides": { "codAmount": 1250, "note": "Call before delivery" } }
```

Shipment DTO additions: `environment`, `destination`, `pickupStore`, `weightGrams`, `chargeQuote`, `settlement`, `attention[]`, `cancelRequest.providerAccepted`, `manualResolution`; `actions.canCancel` (provider cancel allowed now), `actions.canResolve`.

## 3. OpenAPI

Add RS1–RS4, RL1–RL5, H20 and RW1 to the backend OpenAPI document using the curated-detail mechanism from `06de3c4` (regeneration keeps hand-written detail).
