# Errors

> [API guide](../README.md) · Source: S4 unless tagged.

## Error envelope [S4]

```json
{"error":true,"message":"Validation error","causes":{"field_name":[{"type":"validation_type","attribute":{}}]}}
```

- `causes` is keyed by field. In bulk, keys carry the position: `0.city_id`.
- Each cause has a `type` (a validation rule name) and an `attribute` whose type could not be read in the portal; `{}` is a placeholder (CU14).

## HTTP statuses [S4]

| Status | Meaning |
|---|---|
| 200 | success |
| 201 | created (order, store, reverse pickup, exchange) |
| 202 | queued (bulk, cancel, webhook check answer from us) |
| 404 | not found |
| 422 | validation error |

Not documented: 400, 401, 403, 409, 429, 5xx (CU10). The normaliser handles them anyway.

## Mapping to our error codes [APP]

The codes are the existing Steadfast set from `CourierProvider` / the dashboard's `CourierErrorCode`, plus three CarryBee codes.

| CarryBee answer | Our code | HTTP to dashboard | Retry? | Shipment |
|---|---|---|---|---|
| 422 with `causes` | `COURIER_VALIDATION_FAILED`, `fields` = causes mapped to our field names | 422 | never | `failed` |
| 404 on details / cancel / reverse / exchange | `COURIER_NOT_FOUND` (internal) | 404 / handled | never | unchanged |
| 404 on create | `CARRYBEE_STORE_NOT_FOUND` (assumed cause) | 422 | never | `failed` |
| 401 | `COURIER_AUTH_FAILED` | 502 | never; integration paused | `failed` |
| 403 | `COURIER_ACCOUNT_RESTRICTED` | 502 | never; integration paused | `failed` |
| 429 | `COURIER_RATE_LIMITED`; honour `Retry-After`, else pause the key 10 min | 503 | reads only, after the pause | unchanged / `unknown_booking` on a write |
| 5xx, timeout, network, non-JSON | `COURIER_UNAVAILABLE` | 502 | reads: up to 3 attempts with backoff; writes: never, reconcile instead | `unknown_booking` on a write |
| `error: true` with a 2xx | `COURIER_UNAVAILABLE` + raw `message` kept in the API log | 502 | as 5xx | as 5xx |
| Store not approved (our check) | `CARRYBEE_STORE_NOT_READY` | 422 | never | not created |
| Bulk item with no result by the deadline and not found | `CARRYBEE_BULK_NO_RESULT` | - | staff retry | `failed` |

## Field name mapping for 422 [APP]

| CarryBee field | Our form field |
|---|---|
| `recipient_name` | `recipient.name` |
| `recipient_phone` | `recipient.phone` |
| `recipient_address` | `recipient.address` |
| `city_id`, `zone_id`, `area_id` | `location` |
| `item_weight` | `weightGrams` |
| `item_quantity` | `itemQuantity` |
| `collectable_amount` | `codAmount` |
| `special_instruction` | `note` |
| `product_description` | `itemDescription` |
| `store_id` | `storeId` |
| `merchant_order_id` | `invoice` |
| anything else | `_general` |

Messages shown to sellers come from our own text table, never from the raw CarryBee message (it may echo customer data). The raw answer is kept, redacted, in `CourierApiLog`.
