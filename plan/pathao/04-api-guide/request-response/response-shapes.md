# Response Shapes

> [API guide](../README.md) · Source S4 §2.2. Sample values are Pathao's own documentation examples; secrets and ids are placeholders.

## Envelope (all calls except issue-token)

```json
{"message":"<text>","type":"success","code":200,"data":{ }}
```

| Field | Meaning |
|---|---|
| `message` | Human text. May contain HTML (`<br>` in the bulk answer) → strip tags before showing |
| `type` | `"success"` in every example; the failure value is not documented (U6) |
| `code` | Mirrors the HTTP status in every example (200, 202) |
| `data` | Object, list wrapper `{"data":[…], …pagination}`, or `true` (bulk) |

## Shapes per call

| Call | `data` |
|---|---|
| issue-token | *no envelope*: `{token_type, expires_in, access_token, refresh_token}` |
| POST stores | `{store_name}` |
| GET stores | `{data:[{store_id, store_name, store_address, is_active, city_id, zone_id, hub_id, is_default_store, is_default_return_store}], total, current_page, per_page, total_in_page, last_page}` |
| POST orders | `{consignment_id, merchant_order_id, order_status, delivery_fee}` |
| POST orders/bulk | `true` (HTTP 202, `code` 202) |
| GET order info | `{consignment_id, merchant_order_id, order_status, order_status_slug, updated_at, invoice_id}` |
| city-list | `{data:[{city_id, city_name}]}` |
| zone-list | `{data:[{zone_id, zone_name}]}` |
| area-list | `{data:[{area_id, area_name, home_delivery_available, pickup_available}]}` |
| price-plan | `{price, discount, promo_discount, plan_id, cod_enabled, cod_percentage, additional_charge, final_price}` |

## Types we normalise

| Pathao | Ours |
|---|---|
| `store_id`, `city_id`, `zone_id`, `hub_id` arrive as strings in the store list example but integers elsewhere | Parse to integer for requests; store as string for display ids |
| `consignment_id` (string like `DL121224VS8TTJ`) | String |
| `is_active` `1`/`0`, `cod_enabled` `1`/`0` | Boolean |
| `updated_at` `"YYYY-MM-DD HH:mm:ss"` (no zone) | Date, Asia/Dhaka (U17) |
| webhook `timestamp` ISO with `+00:00` | Date, UTC |

Our normalised envelope is the same as Steadfast's (`{ok, httpStatus, data, error{code,message,fields,retryable}, uncertain}`), produced by `pathaoResponse.normalizeResponse` ([backend-design §2](../../05-architecture/backend-design.md#2-pathao-client)).
