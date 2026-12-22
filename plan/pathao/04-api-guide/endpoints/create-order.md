# POST /aladdin/api/v1/orders

> [API guide](../README.md) · [Matrix](../api-matrix.md) row 5 · Source S4 §2.2 · Field rules: [field-validation.md](../business-rules/field-validation.md)

Headers: `Authorization: Bearer <access_token>`, `Content-Type: application/json`.

## Request

| Field | Type | Required | Limits (S4) | Our source |
|---|---|---|---|---|
| `store_id` | integer | yes | pickup location | `settings.pathao.storeId` (override per booking allowed) |
| `merchant_order_id` | string | no | "Your order ID" | `shipment.invoice` (= `order.invoiceId`, `-R<n>` on rebook) |
| `recipient_name` | string | yes | 3–100 chars | `shippingInfo.fullName` |
| `recipient_phone` | string | yes | 11 chars | `shippingInfo.phone`, normalised to `01XXXXXXXXX` |
| `recipient_secondary_phone` | string | no | 11 chars | staff input |
| `recipient_address` | string | yes | 10–220 chars | `shippingInfo.address` (+ district if short) |
| `recipient_city` | integer | no | filled from the address if left out; **do not send null** | `destination.cityId` if known, else **omit the key** |
| `recipient_zone` | integer | no | same; **do not send null** | `destination.zoneId` if known, else omit |
| `recipient_area` | integer | no | filled from the address if left out | `destination.areaId` if known, else omit |
| `delivery_type` | integer | yes | `48` normal, `12` on demand | settings default `48` |
| `item_type` | integer | yes | `1` document, `2` parcel | settings default `2` |
| `special_instruction` | string | no | — | `shippingInfo.note` / staff note |
| `item_quantity` | integer | yes | — | `order.totalQuantity` (min 1) |
| `item_weight` | float | yes | **0.5–10 kg** | staff input, default `settings.pathao.defaultWeightKg` (0.5) |
| `item_description` | string | no | — | product names, truncated by us to 255 (assumption) |
| `amount_to_collect` | integer | yes | COD; `0` if not COD | `finalAmount` rounded to integer (PQ3), `0` when prepaid |

```json
{"store_id":12345,"merchant_order_id":"INV-1001","recipient_name":"<name>","recipient_phone":"01XXXXXXXXX","recipient_address":"<house, road, area>","delivery_type":48,"item_type":2,"item_quantity":1,"item_weight":0.5,"amount_to_collect":1250}
```

(`recipient_city/zone/area` absent here because staff did not choose them.)

## Response (200)

```json
{"message":"Order Created Successfully","type":"success","code":200,"data":{"consignment_id":"<consignment_id>","merchant_order_id":"<merchant_order_id>","order_status":"Pending","delivery_fee":80}}
```

| Field | Stored as |
|---|---|
| `consignment_id` | `shipment.consignmentId` (string) and `Order.courier.trackingId` |
| `order_status` | `shipment.providerStatus` (`Pending` → `booked`) |
| `delivery_fee` | `shipment.deliveryCharge` |

No tracking URL is returned; we do not build one (unverified format).

## Outcomes (client normaliser)

| Pathao answer | Outcome | Shipment status |
|---|---|---|
| 200 with `data.consignment_id` | `booked` | `booked` |
| 400 / 422 (validation, any body) | `rejected`, fields mapped if the body has them | `failed` (staff fix and retry) |
| 401 | refresh token once and repeat **only if no request body reached Pathao** (401 means it was refused before processing — assumption A-P4); second 401 → `COURIER_AUTH_FAILED` | `failed` |
| 429 | `rejected` retryable later, pause credentials for `Retry-After` or 60 s | `failed` (retry offered) |
| 5xx, timeout, network error after sending | **`unknown`** — the parcel may exist | `unknown_booking`, **no automatic retry** ([PTH-004](../../11-risk-and-decisions/architecture-decisions.md)) |
| 200 without `consignment_id` | `unknown` | `unknown_booking` |
