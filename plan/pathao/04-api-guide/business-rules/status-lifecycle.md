# Status Lifecycle (Pathao → Shipment)

> [API guide](../README.md) · Pathao publishes **no status list** (U1). The vocabulary is the 24 webhook events (S4 §2.3) plus `order_status_slug` from order info (only `Pending` documented). Every mapping below is ours **[APP]** and needs the same business sign-off as Steadfast's (Q3). Target set: the existing `SHIPMENT_STATUSES` and `SHIPMENT_BUCKETS` in `backend/src/service/couriers/providers/CourierProvider.js:5-11` — **no new status is added**.

## Event → Shipment status

`rank` prevents regressions when events arrive out of order (see rules below). `awaitsReturn` keeps the shipment active until a return event ends it.

| `event` | Portal name | Shipment `status` | `bucket` | final | rank | Extra fields stored | Note |
|---|---|---|---|---|---|---|---|
| `order.created` | Order Created | `booked` | `booked` | no | 10 | `delivery_fee` → `deliveryCharge` | Also completes bulk matching ([PTH-005](../../11-risk-and-decisions/architecture-decisions.md)) and uncertain bookings ([PTH-004](../../11-risk-and-decisions/architecture-decisions.md)) |
| `order.updated` | Order Updated | *unchanged* | — | — | — | `delivery_fee` | Triggers one order-info read; timeline note |
| `order.pickup-requested` | Pickup Requested | `booked` | `booked` | no | 11 | `delivery_fee` | |
| `order.assigned-for-pickup` | Assigned For Pickup | `booked` | `booked` | no | 12 | | |
| `order.pickup-failed` | Pickup Failed | `exception` | `exception` | no | 13 | `reason` | Needs attention: "Pickup failed" |
| `order.pickup-cancelled` | Pickup Cancelled | `cancelled` | `final` | **yes** | 90 | `reason` | Parcel never left the merchant: no return expected, no stock change |
| `order.picked` | Pickup | `in_transit` | `in_transit` | no | 20 | | |
| `order.at-the-sorting-hub` | At the Sorting Hub | `in_transit` | `in_transit` | no | 21 | `delivery_fee` | |
| `order.in-transit` | In Transit | `in_transit` | `in_transit` | no | 22 | | |
| `order.received-at-last-mile-hub` | Received at Last Mile Hub | `in_transit` | `in_transit` | no | 23 | | |
| `order.assigned-for-delivery` | Assigned for Delivery | `in_transit` | `in_transit` | no | 24 | | |
| `order.on-hold` | On Hold | `on_hold` | `in_transit` | no | 25 | `reason` | |
| `order.delivery-failed` | Delivery Failed | `on_hold` | `in_transit` | no | 25 | `reason` | Flag `deliveryFailed`; Pathao may reattempt or return (time limit unknown, U16) |
| `order.delivered` | Delivered | `delivered` | `final` | **yes** | 50 | `collected_amount` → `codCollected` | |
| `order.partial-delivery` | Partial Delivery | `partially_delivered` | `final` | **yes** | 50 | `collected_amount`, `reason` | `awaitsReturn` (undelivered items come back) |
| `order.exchanged` | Exchange | `delivered` | `final` | **yes** | 50 | `collected_amount`, `reason` | Flag `exchange`; `awaitsReturn` (the exchanged item comes back) — meaning inferred (U19) |
| `order.returned` | Return | `cancelled` | `returning` | **yes** | 60 | `reason` | `awaitsReturn`; return progress stage `processing` |
| `order.paid-return` | Paid Return | `cancelled` | `returning` | **yes** | 60 | `collected_amount`, `reason` | Recipient paid a charge but refused the parcel (inferred, U19); `awaitsReturn` |
| `order.return-id-created` | Return Id Created | *unchanged* | `returning` | yes | 70 | `return_consignment_id`, `collected_amount`, `return_type`, `reason` | **Unticked in the portal today** |
| `order.return-in-transit` | Return In Transit | *unchanged* | `returning` | yes | 71 | same | **Unticked in the portal today** |
| `order.returned-to-merchant` | Returned To Merchant | *unchanged* | `returned` | yes | 80 | same | **Unticked in the portal today**; creates the "Receive returned stock" task |
| `order.paid` | Payment Invoice | *unchanged* | — | — | — | `invoice_id` | Sets `payment{invoiceId, paidAt}`; no status change |
| `store.created`, `store.updated` | Store Created / Updated | — | — | — | — | `store_name`, `store_address`, `is_active` | No shipment; clears the store cache |
| anything else | — | *unchanged* | — | — | — | raw body | Stored as `unrecognised`, alert in logs |

`awaiting_approval` is **not used** by Pathao (no approval step is documented). For the three return events, `return_type` (`return`, `paid-return`, `exchange`, `partial-delivery`) is stored on `returnProgress.returnType`.

## Order-info slug → status (polling safety net)

| `order_status_slug` | Mapping |
|---|---|
| `Pending` | `booked` (rank 10) |
| any other value | **no status change**; stored as `providerStatus` text, event `unrecognised`, counter for the support question U1. Once Pathao publishes the list, extend `pathaoStatus.SLUG_TABLE` |

## Rules [APP]

1. **Never regress.** Apply an event only if its rank ≥ the shipment's current rank, or (same rank) its `timestamp` is newer. Lower-rank events still go to the timeline.
2. **Order by `timestamp`** (UTC ISO). `updated_at` is Dhaka local text (U17) and is only a fallback.
3. **Returns keep the final status** and move only the bucket, exactly like Steadfast's `*_return_*` rows (`steadfastStatus.js:258-264`).
4. **Exception exits:** `exception` (pickup failed) may move to any higher rank.
5. `pickup-cancelled` is final with nothing to return; `returned` / `paid-return` / `partial-delivery` / `exchanged` stay active (`awaitsReturn`) until `order.returned-to-merchant` or the 45-day stale rule.

## Mapping to `Order.orderStatus` [APP, Q3 — off by default]

| Shipment | `Order.orderStatus` (when auto status is on) |
|---|---|
| `booked` | `Courier` |
| `in_transit`, `on_hold` | `Shipped` |
| `delivered` | `Delivered` |
| `partially_delivered` | `Delivered` + flag `partialDelivery` |
| `cancelled` (any) | unchanged + "Returned by courier" alert |
| `exception` | unchanged + alert |
| return bucket `returned` | unchanged + "Receive returned stock" task (stock-in needs staff confirm, Q4) |

Same rules as Steadfast: never move an order backwards; never override a manual change newer than the shipment's last sync ([../../../steadfast/04-api-guide/business-rules/status-lifecycle.md](../../../steadfast/04-api-guide/business-rules/status-lifecycle.md)).

## Returns

There is **no return API** (S4 §2.5). The portal's Return page (`/courier/requests/return`) lists Returned parcels; the merchant can request a **reattempt** there within a time limit (not stated), otherwise they come back. Return fee: **50% of the delivery fee may apply** (`/courier/plan`). We follow returns only through the webhook rows above, so the three unticked return events must be ticked before go-live ([owner actions](../../08-sprints/sprint-01.md#owner-actions-before-pathao-sprint-1)).

## Inferred flow (not an official rule)

```mermaid
stateDiagram-v2
  [*] --> booked: order.created
  booked --> booked: pickup-requested / assigned-for-pickup
  booked --> exception: pickup-failed
  exception --> in_transit: picked
  booked --> cancelled_np: pickup-cancelled
  booked --> in_transit: picked
  in_transit --> in_transit: sorting hub / in transit / last mile / assigned for delivery
  in_transit --> on_hold: on-hold / delivery-failed
  on_hold --> in_transit: assigned-for-delivery
  in_transit --> delivered: delivered / exchanged
  in_transit --> partially_delivered: partial-delivery
  on_hold --> returning: returned / paid-return
  in_transit --> returning: returned / paid-return
  partially_delivered --> returning: return-id-created
  delivered --> returning: return-id-created (exchange)
  returning --> returned: returned-to-merchant
  cancelled_np --> [*]
  delivered --> [*]
  returned --> [*]
```

(`cancelled_np` = `cancelled` with nothing to return; `returning` / `returned` are buckets on top of the final status.)
