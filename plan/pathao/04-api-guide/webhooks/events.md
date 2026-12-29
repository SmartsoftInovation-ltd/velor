# Webhook Events (24)

> [Webhook](README.md) · Source S4 §2.3. "Ticked" = state on 2026-12-22. Status mapping: [status-lifecycle.md](../business-rules/status-lifecycle.md).

| # | Portal name | `event` | Extra fields | Ticked | Worker action |
|---|---|---|---|---|---|
| 1 | Order Created | `order.created` | `delivery_fee` | yes | Status `booked`; finish bulk / uncertain matching; store `deliveryCharge` |
| 2 | Order Updated | `order.updated` | `delivery_fee` | yes | Update `deliveryCharge`; one order-info read; note |
| 3 | Pickup Requested | `order.pickup-requested` | `delivery_fee` | yes | `booked` (rank 11) |
| 4 | Assigned For Pickup | `order.assigned-for-pickup` | — | yes | `booked` (rank 12) |
| 5 | Pickup | `order.picked` | — | yes | `in_transit` |
| 6 | Pickup Failed | `order.pickup-failed` | — | yes | `exception` (Needs attention) |
| 7 | Pickup Cancelled | `order.pickup-cancelled` | — | yes | `cancelled`, final, nothing to return |
| 8 | At the Sorting Hub | `order.at-the-sorting-hub` | `delivery_fee` | yes | `in_transit`; `deliveryCharge` |
| 9 | In Transit | `order.in-transit` | — | yes | `in_transit` |
| 10 | Received at Last Mile Hub | `order.received-at-last-mile-hub` | — | yes | `in_transit` |
| 11 | Assigned for Delivery | `order.assigned-for-delivery` | — | yes | `in_transit` |
| 12 | Delivered | `order.delivered` | `collected_amount` | yes | `delivered`; `codCollected` |
| 13 | Partial Delivery | `order.partial-delivery` | `collected_amount`, `reason` | yes | `partially_delivered`; `awaitsReturn` |
| 14 | Return | `order.returned` | `reason` | yes | `cancelled` + bucket `returning` |
| 15 | Delivery Failed | `order.delivery-failed` | `reason` | yes | `on_hold` + flag `deliveryFailed` |
| 16 | On Hold | `order.on-hold` | `reason` | yes | `on_hold` |
| 17 | Payment Invoice | `order.paid` | `invoice_id` | yes | `payment.invoiceId`, `payment.paidAt` = `timestamp` |
| 18 | Paid Return | `order.paid-return` | `collected_amount`, `reason` | yes | `cancelled` + `returning`; `codCollected` |
| 19 | Exchange | `order.exchanged` | `collected_amount`, `reason` | yes | `delivered` + flag `exchange`; `awaitsReturn` |
| 20 | Store Created | `store.created` | `store_name`, `store_address`, `is_active` (no consignment fields) | yes | Clear stores cache; settings notice "New store <name> (active: yes/no)" |
| 21 | Store Updated | `store.updated` | same | yes | Clear stores cache; if it is the configured store and `is_active` = 0 → banner |
| 22 | Return Id Created | `order.return-id-created` | `return_consignment_id`, `collected_amount`, `return_type`, `reason` | **no** | `returnProgress{stage:"created", returnConsignmentId, returnType}` |
| 23 | Return In Transit | `order.return-in-transit` | same | **no** | `returnProgress.stage = "in_transit"` |
| 24 | Returned To Merchant | `order.returned-to-merchant` | same | **no** | bucket `returned`; "Receive returned stock" task |

`reason` may be missing. `return_type` ∈ `return`, `paid-return`, `exchange`, `partial-delivery`.

Return sample (S4; `return_type` shows the allowed values, not one value):

```json
{"event":"order.returned-to-merchant","consignment_id":"DL121224VS8TTJ","return_consignment_id":"RL121224VS8TTJ","merchant_order_id":"TS-123","store_id":130820,"collected_amount":60,"return_type":"return|paid-return|exchange|partial-delivery","reason":"This field might not be present in some cases.","updated_at":"2024-12-27 23:55:34","timestamp":"2024-12-27T17:55:34+00:00"}
```

## Parsed shape (`pathaoWebhook.parse` output)

```js
{ type: "order" | "store" | "unrecognised", event, consignmentId, merchantOrderId, storeId,
  occurredAt /* from timestamp */, deliveryFee, collectedAmount, reason, invoiceId,
  returnConsignmentId, returnType, store: { name, address, isActive } }
```

Fixtures: one JSON file per event under `backend/tests/fixtures/pathao/webhooks/`, built from the S4 common fields + the extras above ([sprint-01 tasks](../../12-development/sprint-01-tasks.md)).
