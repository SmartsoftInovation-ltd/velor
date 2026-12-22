# Internal API Contracts (Pathao)

> Phase 4 · Back to [README](../README.md). Shared endpoints H1–H19, F1–F4, socket events and envelope: [../../steadfast/09-dashboard-api-integration/internal-api-contracts.md](../../steadfast/09-dashboard-api-integration/internal-api-contracts.md). Note: the settings routes were **built** as `/courier/settings/:courier` (`backend/src/routes/api/courier.api.js:53-62`), not `/courier-settings/...` as the Steadfast plan first proposed; Pathao follows the built paths.

## 1. Endpoint list (new or changed for Pathao)

| # | Method | Path | Permission | Purpose | Pathao call |
|---|---|---|---|---|---|
| PS1 | GET | `/courier/settings/pathao` | `courier-merchant:view` | Schema, masked values, connected flag, webhook URL, health | — |
| PS2 | PATCH | `/courier/settings/pathao` | `courier-merchant:edit` | Save owner fields | — (drops tokens on credential change) |
| PS3 | POST | `/courier/settings/pathao/test` | `courier-merchant:edit` (+ `courierTestLimiter`) | Token + stores check | issue-token, `GET /stores` |
| PS4 | GET | `/courier/settings/pathao/stores` | `courier-merchant:view` | Store picker | `GET /stores` (cached 10 min) |
| PS5 | POST | `/courier/settings/pathao/stores` | `courier-merchant:edit` | Create a store (v1.1) | `POST /stores` |
| PL1 | GET | `/courier-locations/pathao/cities` | `courier-delivery:view` | City list | city-list (cached 7 d) |
| PL2 | GET | `/courier-locations/pathao/cities/:cityId/zones` | `courier-delivery:view` | Zones | zone-list |
| PL3 | GET | `/courier-locations/pathao/zones/:zoneId/areas` | `courier-delivery:view` | Areas | area-list |
| PH1 | POST | `/shipments/quote` | `courier-delivery:add` | Charge quote | price-plan |
| H3 | POST | `/shipments` | `courier-delivery:add` | Book (body gains Pathao fields) | `POST /orders` |
| H4 | POST | `/shipments/bulk` | `courier-delivery:add` | Bulk (body gains Pathao defaults) | `POST /orders` per item (or `/orders/bulk` in endpoint mode) |
| H12 | POST | `/shipments/:id/refresh` | `courier-delivery:edit` | Pull status | `GET /orders/{cid}/info` |
| PH2 | POST | `/shipments/:id/resolve` | `courier-delivery:add` | Finish `unknown_booking` (PTH-004) | `GET /orders/{cid}/info` when `found:true` |
| W2 | POST | `/hooks/pathao/:webhookKey` | `X-PATHAO-Signature` secret | Inbound events | — |

Not available for Pathao (422 `ACTION_NOT_SUPPORTED`): H15 recall, F1–F3 balance/payouts.

## 2. Contracts

### PS1 · GET /courier/settings/pathao

```json
{"status":"OK","statusCode":200,"message":"Courier settings","data":{
  "schema":{"key":"pathao","fields":[{"name":"enabled","type":"boolean"},{"name":"environment","type":"enum","values":["sandbox","live"]},{"name":"clientId","type":"string"},{"name":"clientSecret","type":"secret"},{"name":"username","type":"email"},{"name":"password","type":"secret"},{"name":"storeId","type":"string"},{"name":"webhookSecret","type":"secret"},{"name":"webhookIntegrationSecret","type":"secret"},{"name":"defaultWeightKg","type":"number"},{"name":"defaultItemType","type":"enum"},{"name":"defaultDeliverySpeed","type":"enum"}]},
  "values":{"enabled":true,"environment":"live","clientId":"12•••••890","clientSecret":{"isSet":true,"last4":"•••9","updatedAt":"2026-12-20T10:00:00Z"},"username":"owner@shop.com","password":{"isSet":true,"updatedAt":"2026-12-20T10:00:00Z"},"storeId":"130820","webhookSecret":{"isSet":true,"last4":"•••a"},"webhookIntegrationSecret":{"isSet":false},"defaultWeightKg":0.5,"defaultItemType":"parcel","defaultDeliverySpeed":"normal"},
  "connected":true,
  "webhookUrl":"https://api.example.com/api/v1/hooks/pathao/<webhookKey>",
  "health":{"authStatus":"ok","tokenExpiresAt":"2026-12-26T10:00:00Z","lastSignedWebhookAt":"2026-12-22T09:58:00Z","pausedUntil":null}
}}
```

(`password` never carries `last4`. Values are examples, not real.)

### PS3 · POST /courier/settings/pathao/test

`200 {"ok":true,"detail":{"tokenIssued":true,"storeFound":true,"storeActive":true,"storeCount":3}}` or `200 {"ok":false,"error":"Pathao refused the login. …"}` (same shape as the built Steadfast test, `courierSettings.controller.js:77-82`).

### PH1 · POST /shipments/quote

Request `{"provider":"pathao","storeId":130820,"itemType":"parcel","deliverySpeed":"normal","weightKg":0.5,"cityId":1,"zoneId":298,"codAmount":1250}` → `200 {"finalPrice":70,"price":70,"discount":0,"promoDiscount":0,"additionalCharge":0,"codPercentage":0.01,"codFeeEstimate":12.5}`. Missing city or zone → 422 `COURIER_VALIDATION_FAILED`.

### H3 · POST /shipments (Pathao body)

```json
{"orderId":"<id>","provider":"pathao","storeId":130820,"weightKg":0.5,"itemType":"parcel","deliverySpeed":"normal","itemQuantity":2,
 "destination":{"cityId":1,"zoneId":298,"areaId":null},"note":"Call before delivery","codAmount":1250}
```

Responses: `201` booked (shipment DTO with `consignmentId`, `deliveryCharge`), `202` `unknown_booking` (`error.code: COURIER_UNAVAILABLE`, message from [errors](../04-api-guide/request-response/errors.md#user-facing-messages)), `409 SHIPMENT_EXISTS`, `422 COURIER_VALIDATION_FAILED` with `fields`.

### PH2 · POST /shipments/:id/resolve

`{"found":true,"consignmentId":"DL121224VS8TTJ"}` → reads order info; `merchant_order_id` must equal `shipment.invoice` → `200` booked; mismatch → `422 RESOLVE_MISMATCH`. `{"found":false}` → `200` shipment back to `booking`, attempt + 1, job queued. Only for `unknown_booking`; else `409`.

### W2 · POST /hooks/pathao/:webhookKey

Success: `200 {"message":"ok"}` + header `X-Pathao-Merchant-Webhook-Integration-Secret`. Failure: `401 {"error":"Invalid signature"}` (no header). Unknown key: `404`.

## 3. Socket events

Shared events only (`courier:shipment:updated`, `courier:batch:progress`, `courier:integration:health`). Pathao adds no event type.
