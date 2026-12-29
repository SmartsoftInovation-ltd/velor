# POST /aladdin/api/v1/merchant/price-plan

> [API guide](../README.md) · [Matrix](../api-matrix.md) row 11 · Source S4 §2.2 · Charges: [charges.md](../business-rules/charges.md)

## Request (all required)

| Field | Type | Limits |
|---|---|---|
| `store_id` | integer | pickup store |
| `item_type` | integer | 1 document, 2 parcel |
| `delivery_type` | integer | 48 normal, 12 on demand |
| `item_weight` | float | 0.5–10 kg |
| `recipient_city` | integer | from city-list |
| `recipient_zone` | integer | from zone-list |

## Response

```json
{"message":"price","type":"success","code":200,"data":{"price":80,"discount":0,"promo_discount":0,"plan_id":69,"cod_enabled":1,"cod_percentage":0.01,"additional_charge":0,"final_price":80}}
```

| Field | Shown as |
|---|---|
| `final_price` | "Delivery charge" |
| `cod_percentage` × `amount_to_collect` | "COD fee (estimate)" — formula is our inference |
| `discount`, `promo_discount`, `additional_charge` | Shown only when non-zero |

## Our use

- Book modal: quote appears once city and zone are known (auto-matched or picked) and the weight is valid. Debounced 500 ms; cached `t:<tenantId>:courier:pathao:quote:<hash of the 6 inputs>` for 1 hour.
- Never blocks booking; a failed quote shows "Quote unavailable".
- Stored on the shipment as `quote{finalPrice, codPercentage, at}` for comparison with the real `delivery_fee`.
