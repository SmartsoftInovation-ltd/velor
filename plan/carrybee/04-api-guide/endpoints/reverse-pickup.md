# Reverse Pickup (E12, E13)

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. Design: [CRB-011](../../11-risk-and-decisions/architecture-decisions.md), [flow F7](../../06-ui-ux/interaction-flows.md#f7-return-pickup-and-exchange).

A reverse pickup is a **new consignment** that collects an item from the customer and brings it to the merchant's store.

## E12 POST /api/v2/orders/reverse-pickup (standalone) [S4]

| Field | Required | Limits |
|---|---|---|
| `store_id` | yes | |
| `product_type` | yes | 1, 2, 3 |
| `customer_phone` | yes | valid phone |
| `customer_name` | yes | 2-99 chars |
| `customer_address` | yes | 10-200 chars |
| `city_id`, `zone_id` | **yes** | integers |
| `item_weight` | yes | grams, 1-25,000 |
| `merchant_order_id` | no | |
| `customer_secondary_phone` | no | |
| `area_id` | no | |
| `item_quantity` | no | 1-200 |
| `product_value` | no | 1-100,000 |
| `product_description`, `special_instruction` | no | < 255 chars |

Answers **201**:

```json
{"error":false,"message":"Reverse pickup created","data":{"consignment_id":"string","store_id":"string","merchant_order_id":"string","delivery_fee":"string"}}
```

Note: `data` holds the fields directly here, not under `data.order` as on create [S4]. The normaliser handles both.

## E13 POST /api/v2/orders/{consignment_id}/reverse-pickup (from an order) [S4]

- The original order **must be delivered or partially delivered**.
- Every body field is optional and falls back to the original order: the E12 fields **except** `product_type`.
- Same response as E12.

## Our handling [APP]

| Rule | Detail |
|---|---|
| Which call | From a shipment in status `delivered` or `partially_delivered` → **E13** (fewer fields, ids reused). A reverse pickup with no CarryBee forward shipment (for example, an order shipped by another courier) → **E12**, which needs resolved `city_id` + `zone_id` |
| New shipment | `kind: "reverse_pickup"`, `parentShipment` = the forward shipment (E13) or `null` (E12), same `order`, its own `invoice` = `<invoiceId>-RP<n>` sent as `merchant_order_id` |
| Not "active" for the order | Reverse shipments are excluded from the one-active-shipment-per-order index ([database-design](../../05-architecture/database-design.md)) |
| Body for E13 | Only what staff changed in the modal: `item_quantity`, `item_weight`, `product_value`, `product_description`, `special_instruction`, `merchant_order_id` (always sent). Everything else falls back to the order |
| No COD | A reverse pickup collects no money. `product_value` (declared value) is the returned items' sale value, rounded to whole taka, 1-100,000; omitted when 0 |
| Permission | `courier-return:add` |
| Status | Driven by webhooks / E10 like any consignment. Which events a reverse consignment emits is [UNVERIFIED] (CU21); `delivered` on a reverse shipment is labelled "Returned to you" in the UI |
| Stock | On final success staff confirm receipt ("Receive returned items"), which writes `CourierReturn` lines. No automatic stock-in |
| Idempotency | Same as booking: unique `(provider, invoice)`; a timeout is reconciled by E10 with the `-RP<n>` id before any retry |
| Refusal | 422 (for example, the order is not delivered) → shown, nothing created |
