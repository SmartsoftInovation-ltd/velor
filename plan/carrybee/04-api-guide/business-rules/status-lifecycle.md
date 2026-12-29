# Status Lifecycle

> [API guide](../README.md) · Event names from S4. CarryBee does not publish a status list or transition order; `transfer_status` values in order details are unknown (CU3). This page maps the **25 webhook event names** to the shared Shipment statuses and buckets defined in `backend/src/service/couriers/providers/CourierProvider.js` (`SHIPMENT_STATUSES`, `SHIPMENT_BUCKETS`). No new status is added ([CRB-009](../../11-risk-and-decisions/architecture-decisions.md)).

Shared statuses: `booking`, `booked`, `unknown_booking`, `failed`, `in_transit`, `on_hold`, `awaiting_approval`, `delivered`, `partially_delivered`, `cancelled`, `exception`.
Shared buckets: `booked`, `in_transit`, `awaiting_approval`, `final`, `returning`, `returned`, `exception`.

## Normalising the key

`carrybeeStatus.normalise(x)`: trim, lowercase, drop a leading `order.`, turn `_` and spaces into `-`. So the event `order.delivery-on-hold` and a `transfer_status` of `delivery_on_hold` or `Delivery On Hold` hit the same row. Whether `transfer_status` uses these names at all is what Sprint 1 checks in the sandbox; rows are added for any new value seen.

## Mapping table [APP]

| CarryBee event (key after normalise) | Status | Bucket | final | confirmed | Extra |
|---|---|---|---|---|---|
| `created` | `booked` | `booked` | no | yes | completes a bulk item |
| `updated` | (no change) | (no change) | - | - | refresh fees from the event / E10 |
| `create-failed` | `failed` | - | - | - | bulk item result only; never applied to a booked shipment |
| `pickup-requested` | `booked` | `booked` | no | yes | |
| `assigned-for-pickup` | `booked` | `booked` | no | yes | |
| `picked` | `in_transit` | `in_transit` | no | yes | cancel button hidden from here |
| `pickup-failed` | `on_hold` | `booked` | no | yes | attention reason `pickup_failed` |
| `pickup-cancelled` | `cancelled` | `final` | yes | yes | parcel never left; nothing comes back; `active: false` |
| `at-the-sorting-hub` | `in_transit` | `in_transit` | no | yes | |
| `on-the-way-to-central-warehouse` | `in_transit` | `in_transit` | no | yes | |
| `at-central-warehouse` | `in_transit` | `in_transit` | no | yes | |
| `in-transit` | `in_transit` | `in_transit` | no | yes | |
| `received-at-last-mile-hub` | `in_transit` | `in_transit` | no | yes | |
| `assigned-for-delivery` | `in_transit` | `in_transit` | no | yes | rider name and phone in the event (phone masked in UI) |
| `delivery-on-hold` | `on_hold` | `in_transit` | no | yes | `attempt`, `reason` |
| `delivery-failed` | `on_hold` | `in_transit` | no | yes | not final: CarryBee may re-attempt or return [UNVERIFIED] |
| `delivered` | `delivered` | `final` | yes | yes | `collected_amount` |
| `partial-delivery` | `partially_delivered` | `final` | yes | yes | `awaitsReturn`; remainder comes back |
| `paid-return` | `cancelled` | `final` | yes | yes | customer paid a charge and refused the item; `awaitsReturn` |
| `exchange` | `delivered` | `final` | yes | yes | flag `exchangeCompleted`; on an `exchange` shipment it is the outcome |
| `returned` | (keep) | `returning` | yes | yes | `returnProgress.stage = "started"` |
| `returned-at-sorting` | (keep) | `returning` | yes | yes | stage `at_sorting` |
| `returned-in-transit` | (keep) | `returning` | yes | yes | stage `in_transit` |
| `returned-to-merchant` | (keep) | `returned` | yes | yes | stage `received_by_merchant`; staff confirm stock-in |
| `paid` | (no change) | (no change) | - | - | money: `invoice_id`, COD settled |
| anything else | `exception` | `exception` | no | no | `recognised: false`; logged once per value |

"(keep)" for return events: the status stays what it was (`cancelled` after `paid-return`, `partially_delivered` after `partial-delivery`). When a return event arrives while the status is not final (for example after `delivery-failed`), the status becomes `cancelled` (the parcel is coming back undelivered). A return is not a regression, the same rule as Steadfast's `*_return_*` rows.

`awaiting_approval` is **not used** for CarryBee: S4 shows no rider-reported, pending-approval step. If the sandbox shows one, a row is added (and ADR-016's "not final" rule applies).

## Inferred flow (not an official rule)

```mermaid
stateDiagram-v2
  [*] --> booked: created
  booked --> booked: pickup-requested / assigned-for-pickup
  booked --> on_hold: pickup-failed
  on_hold --> booked: pickup-requested
  booked --> cancelled: pickup-cancelled / our cancel
  booked --> in_transit: picked
  in_transit --> in_transit: sorting hub, central warehouse, last-mile hub, assigned-for-delivery
  in_transit --> on_hold: delivery-on-hold / delivery-failed
  on_hold --> in_transit: assigned-for-delivery
  in_transit --> delivered
  in_transit --> partially_delivered: partial-delivery
  in_transit --> cancelled: paid-return
  on_hold --> cancelled: returned
  partially_delivered --> returning: returned*
  cancelled --> returning: returned*
  returning --> returned: returned-to-merchant
  delivered --> [*]
  returned --> [*]
```

## Ordering and regressions [APP]

- Events carry `timestamptz`. An event older than the shipment's `sync.providerUpdatedAt` is stored in the timeline but does not change the status.
- A final status never goes back to a non-final one from a webhook. Only E10 may correct it (and then an alert is raised).
- `order.updated` and `order.paid` never change the status.

## Mapping to Order.orderStatus

Same table and rules as Steadfast ([steadfast status-lifecycle](../../../steadfast/04-api-guide/business-rules/status-lifecycle.md#mapping-to-our-orderorderstatus-app--needs-business-sign-off-q3)): automatic order status is **off** by default (Steadfast Q3), orders never move backwards, `cancelled` does not restore stock, stock-in is a manual confirm.

## Reverse pickup and exchange shipments

They use the same table. For `kind: "reverse_pickup"`, `delivered` means "delivered to your store" and the UI says "Returned to you". Which events these consignments emit is [UNVERIFIED] (CU21).

## Polling stop rule

Same as Steadfast: stop when final and 7 days old, or after 45 days in any state (flag `stale`). `cancelled` and `partially_delivered` with `awaitsReturn` keep polling until `returned-to-merchant` or 45 days.
