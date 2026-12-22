# Response Shapes

> [API guide](../README.md) · Source: S4.

## Common envelope

```json
{"error": false, "message": "<text>", "data": { } }
```

`data` is `null` for 202 answers and for store create.

| Call | `data` |
|---|---|
| E1 cities | `{cities: [{id, name}]}` |
| E2 zones | `{zones: [{id, name, city_id}]}` |
| E3 areas | `{areas: [{id, name, zone_id}]}` |
| E4 area suggestion | `{items: [{city_id, city_name, zone_id, zone_name, area_id, area_name}]}` |
| E5 address details | `{city_id, zone_id}` |
| E6 store create | `null` (201) |
| E7 stores | `{stores: [{id, name, contact_person_name, contact_person_number, address, city_id, zone_id, area_id, is_active, is_approved, is_default_pickup_store, is_default_return_store, pending_count}]}` |
| E8 create | `{order: {consignment_id, store_id, merchant_order_id, collectable_amount, cod_fee, delivery_fee}}` |
| E9 bulk | `null` (202) |
| E10 details | flat object (see [order-details](../endpoints/order-details.md)) |
| E11 cancel | `null` (202) |
| E12 / E13 reverse pickup | `{consignment_id, store_id, merchant_order_id, delivery_fee}` (flat, **not** under `order`) |
| E14 exchange | `{order: {…same as E8}}` |

## Normalised envelope [APP]

`carrybeeResponse.normalizeResponse(operation, httpStatus, body)` returns the same envelope the Steadfast normaliser returns, so the provider code and tests look alike:

```js
{ ok, httpStatus, data, error: { code, providerCode, message, fields, retryable } | null, uncertain }
```

| Rule | Why |
|---|---|
| `ok` only when the status is 2xx **and** `body.error === false` | A 2xx with `error: true` is treated as a failure |
| Money fields (`collectable_amount`, `collected_amount`, `cod_fee`, `delivery_fee`, `product_value`) are parsed with `Number()`; non-finite → `null` | Mixed string / number types in S4 |
| `attempt` parsed as integer | Example shows `"<number>"` |
| `uncertain: true` for a write that timed out, got a 5xx, a non-JSON body, or a 2xx without the expected ID | The parcel may exist |
| Unknown keys are kept in the raw log only | Tolerant to CarryBee adding fields |
| Searches only CarryBee's own `message` and `causes` when classifying an error, never the echoed recipient data | Same rule as `steadfastResponse.js` |

## Sample fixtures (to create in Sprint 1)

`backend/tests/fixtures/carrybee/`: `cities.json`, `zones.json`, `areas.json`, `area_suggestion.json`, `address_details.json`, `stores.list.json`, `stores.create.201.json`, `create_order.request.json`, `create_order.201.json`, `create_order.422.json`, `bulk.request.json`, `bulk.202.json`, `bulk.422_positions.json`, `details.json`, `cancel.202.json`, `reverse_pickup.201.json`, `exchange.201.json`, and one webhook body per event family. Values come from the S4 examples; names, phones and addresses are fictional. Sandbox captures replace them in Sprint 1, redacted.
