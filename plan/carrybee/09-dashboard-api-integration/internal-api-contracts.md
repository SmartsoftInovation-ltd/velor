# Internal API Contracts (CarryBee)

> Phase 4 · Our own REST endpoints. Base `/api/v1`; staff auth + `x-tenant`; envelope `{status, statusCode, message, data}`. Shared shipment endpoints (H1-H19): [Steadfast internal-api-contracts](../../steadfast/09-dashboard-api-integration/internal-api-contracts.md). Note: the courier settings routes as built are `/courier/settings/:courier` (`backend/src/routes/api/courier.api.js:54-61`), not the `/courier-settings` mount the Steadfast plan proposed; CarryBee follows the built routes.

## 1. Endpoint list

### Settings (existing generic routes + one new)

| # | Method | Path | Permission | CarryBee call |
|---|---|---|---|---|
| CS1 | GET | `/courier/settings/carrybee` | `courier-merchant:view` | - |
| CS2 | PATCH | `/courier/settings/carrybee` | `courier-merchant:edit` | - |
| CS3 | POST | `/courier/settings/carrybee/test` | `courier-merchant:edit` (5/10 min) | E7 |
| CS4 | POST | `/courier/settings/carrybee/webhook-secret` | `courier-merchant:edit` | - |

### Stores and locations — mount `/courier/carrybee`

| # | Method | Path | Permission | CarryBee call |
|---|---|---|---|---|
| CB1 | GET | `/courier/carrybee/stores` | `courier-merchant:view` | E7 (cached 5 min; `?refresh=1` bypasses) |
| CB2 | POST | `/courier/carrybee/stores` | `courier-merchant:edit` | E7, E6, E7 |
| CB3 | PATCH | `/courier/carrybee/stores/default` | `courier-merchant:edit` | E7 (re-check approval) |
| CB4 | GET | `/courier/carrybee/locations/cities` | `courier-delivery:view` | E1 (cached) |
| CB5 | GET | `/courier/carrybee/locations/cities/:cityId/zones` | `courier-delivery:view` | E2 (cached) |
| CB6 | GET | `/courier/carrybee/locations/cities/:cityId/zones/:zoneId/areas` | `courier-delivery:view` | E3 (cached) |
| CB7 | GET | `/courier/carrybee/locations/suggest?q=` | `courier-delivery:view` | E4 |
| CB8 | POST | `/courier/carrybee/locations/resolve` | `courier-delivery:view` | E5 (cached per address) |

### Shipments (shared routes, CarryBee behaviour)

| # | Method | Path | Permission | CarryBee call |
|---|---|---|---|---|
| H2 | POST | `/shipments/preview` | `courier-delivery:add` | E5 / E4 if not cached |
| H3 | POST | `/shipments` | `courier-delivery:add` | E8 |
| H4 | POST | `/shipments/bulk` | `courier-delivery:add` | E9 (worker) or E8 per item |
| H12 | POST | `/shipments/:id/refresh` | `courier-delivery:edit` | E10 |
| H14 | POST | `/shipments/:id/cancel` (new for API-cancel providers; H14 `cancel-request` stays for Steadfast) | `courier-delivery:edit` | E11 |
| H20 | POST | `/shipments/:id/reverse-pickup` | `courier-return:add` | E13 |
| H21 | POST | `/shipments/reverse-pickup` | `courier-return:add` | E12 |
| H22 | POST | `/shipments/:id/exchange` | `courier-delivery:add` | E14 |

### Webhook

| # | Method | Path | Auth | Notes |
|---|---|---|---|---|
| W2 | POST | `/hooks/carrybee/:webhookKey` | key + signature mode | raw body; 202 + header on `webhook.integration`; 200 on accepted; 401 on failed signature; 404 on unknown key / disabled |

### Platform console

| # | Method | Path | Role |
|---|---|---|---|
| P3 | GET | `/platform/tenants/:id/courier/carrybee/health` | operator |
| P4 | POST | `/platform/couriers/carrybee/signature-mode` `{mode, tenantId?}` | superadmin |

## 2. Contracts (representative)

### CS1 · GET /courier/settings/carrybee

```json
{
  "schema": {"key": "carrybee", "fields": [ "...ownerEditable fields only..." ]},
  "values": {
    "enabled": true, "environment": "sandbox",
    "clientId": {"isSet": true, "last4": "ab12"}, "clientSecret": {"isSet": true, "last4": "9f3c"},
    "clientContext": {"isSet": true, "last4": "7d1e"},
    "defaultStoreId": "st_demo01", "defaultDeliveryType": "normal", "defaultProductType": "parcel",
    "defaultWeightGrams": 500, "defaultClosedBox": false, "defaultNote": "",
    "webhookIntegrationHeader": {"isSet": true, "last4": "c0de"}
  },
  "connected": true,
  "carrybee": {
    "webhookUrl": "https://api.example.com/api/v1/hooks/carrybee/k_example",
    "webhookSecretSetAt": "2026-12-22T04:40:00Z",
    "health": {"authStatus": "ok", "store": {"approved": true, "active": true},
               "webhook": {"handshakeAt": "2026-12-22T04:42:00Z", "lastEventAt": null, "signatureMode": "unknown"}},
    "checklist": {"credentials": true, "store": true, "webhook": true, "testBooking": false},
    "capabilities": {"cancel": true, "sandbox": true, "bulk": "none", "bulkMax": 50, "reversePickup": "after_delivery",
                     "exchange": true, "stores": true, "locations": "ids", "weightUnit": "g", "webhookAuth": "signatureUnknown"}
  }
}
```

PATCH with `environment` changed: response includes `"cleared": ["clientId", "clientSecret", "clientContext", "defaultStoreId", "webhookIntegrationHeader"]`.

### CS4 · POST /courier/settings/carrybee/webhook-secret

`201 {"secret": "<shown once>", "rotatedAt": "…", "previousValidUntil": "…"}`. Audited by field name only. Never returned again.

### CB2 · POST /courier/carrybee/stores

Request `{name, contactPersonName, contactPersonNumber, contactPersonSecondaryNumber?, address, cityId, zoneId, areaId, lat?, lng?}`.
Responses: `201 {store: {...}, matched: true}`; `201 {matched: false, candidates: [...]}` (seller picks); `409 CARRYBEE_STORE_EXISTS`; `422` field errors.

### CB8 · POST /courier/carrybee/locations/resolve

Request `{text}` (≥ 10 chars). Response `{cityId, zoneId, areaId: null, source: "address_details" | "cache"}` or `{match: null, candidates: [...]}`.

### H3 · POST /shipments (CarryBee)

```json
{
  "orderId": "665f…", "provider": "carrybee",
  "overrides": {
    "storeId": "st_demo01", "location": {"cityId": 1, "zoneId": 12, "areaId": 340},
    "weightGrams": 750, "itemQuantity": 2, "deliverySpeed": "normal", "productType": "parcel",
    "closedBox": false, "note": "Call before delivery"
  }
}
```

`201` shipment DTO (shared shape) with `provider: "carrybee"`, `environment`, `kind`, `location`, `weightGrams`, `codFee`, `deliveryCharge`, `capabilities`, `actions: {canCancel, canReversePickup, canExchange, …}`. Errors: `422 COURIER_VALIDATION_FAILED` (fields), `422 CARRYBEE_STORE_NOT_READY`, `409 SHIPMENT_EXISTS`, `502 COURIER_AUTH_FAILED`, `202` with status `unknown_booking`.

### H14 · POST /shipments/:id/cancel

`{reason}` → `202 {shipment, cancelRequest: {state: "accepted"}}` | `422 ACTION_NOT_SUPPORTED` (status past pickup or provider without cancel) | `200 {cancelRequest: {state: "refused", message}}`.

### H20 · POST /shipments/:id/reverse-pickup

`{items: [{orderItemId, quantity}], weightGrams?, productValue?, note?}` → `201 {shipment: <new reverse shipment>}`.

### H22 · POST /shipments/:id/exchange

`{items: [...replacement...], weightGrams, collectableAmount, note?}` → `201 {shipment: <new exchange shipment>}`.

## 3. Socket events

Shared `shipment:updated` and `batch:progress` (room `tenant:<id>`). New `courier:health` when CarryBee auth, store or webhook health changes.
