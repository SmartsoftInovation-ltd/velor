# Webhook Events

> [Webhooks](README.md) · 25 events + the setup check, from S4. Mapping to our statuses: [status-lifecycle](../business-rules/status-lifecycle.md).

Common fields on every event [S4]: `event`, `store_id`, `consignment_id`, `merchant_order_id`, `timestamptz`.

| # | Event | Extra fields [S4] | What we do [APP] |
|---|---|---|---|
| 1 | `order.created` | `collectable_amount`, `cod_fee`, `delivery_fee` | complete a bulk item, or confirm a single booking; store fees |
| 2 | `order.updated` | `collectable_amount`, `cod_fee`, `delivery_fee` | refresh fees; timeline "Updated by CarryBee" (a COD change is highlighted) |
| 3 | `order.create-failed` | `position`, `reason`, `causes` (no `consignment_id`) | fail a bulk item ([bulk-create-order](../endpoints/bulk-create-order.md)) |
| 4 | `order.pickup-requested` | - | status / timeline |
| 5 | `order.assigned-for-pickup` | - | status / timeline |
| 6 | `order.picked` | - | status / timeline |
| 7 | `order.pickup-failed` | - | status + Needs Attention |
| 8 | `order.pickup-cancelled` | - | status `cancelled`; closes our cancel request |
| 9 | `order.at-the-sorting-hub` | - | status / timeline |
| 10 | `order.on-the-way-to-central-warehouse` | - | status / timeline |
| 11 | `order.at-central-warehouse` | - | status / timeline |
| 12 | `order.in-transit` | - | status / timeline |
| 13 | `order.received-at-last-mile-hub` | - | status / timeline |
| 14 | `order.assigned-for-delivery` | `attempt`, `agent_name`, `agent_phone` | status; rider shown on the timeline |
| 15 | `order.delivery-on-hold` | `attempt`, `reason`, `remarks` | status + reason |
| 16 | `order.delivery-failed` | `attempt`, `reason`, `remarks` | status + reason + Needs Attention after attempt ≥ 2 |
| 17 | `order.delivered` | `collected_amount`, `attempt`, `remarks` | status `delivered`; `collectedAmount` |
| 18 | `order.partial-delivery` | `collected_amount`, `attempt`, `reason`, `remarks` | status `partially_delivered`; `collectedAmount` |
| 19 | `order.paid-return` | `collected_amount`, `attempt`, `reason`, `remarks` | status `cancelled`, awaits return; `collectedAmount` |
| 20 | `order.returned` | `reason`, `remarks` | bucket `returning` |
| 21 | `order.exchange` | `collected_amount`, `reason`, `remarks` | exchange outcome |
| 22 | `order.paid` | `invoice_id` | money: `payout.invoiceId`, `codSettledAt` |
| 23 | `order.returned-at-sorting` | - | return progress |
| 24 | `order.returned-in-transit` | - | return progress |
| 25 | `order.returned-to-merchant` | - | bucket `returned`; "Receive returned items" task |
| - | `webhook.integration` | - | handshake: 202 + `X-CB-Webhook-Integration-Header` |

## Example [S4]

```json
{"event":"order.delivered","store_id":"a1b2c3d4","consignment_id":"FX1212124433","merchant_order_id":"order-1234","timestamptz":"2025-07-30T10:11:12+00:00","collected_amount":60,"attempt":1,"remarks":"This field may or may not contain data"}
```

Note `collected_amount` is a number here but a string in order details; the parser accepts both.

## Unknown events

An `event` not in this list is stored, logged once (`[Courier:carrybee] unknown event=<name>`), triggers an E10 re-read when it names a consignment, and is otherwise ignored.
