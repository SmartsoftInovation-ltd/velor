# Status Lifecycle

> [API guide](../README.md) · Official statuses from S1 and S4. Transition order is **not documented** by Steadfast; the diagram is inferred from the status meanings and marked as such (S4 itself calls its order "likely").

## Steadfast delivery statuses (official list, S4)

`in_review`, `pending`, `hold`, `delivered_approval_pending`, `partial_delivered_approval_pending`, `cancelled_approval_pending`, `unknown_approval_pending`, `delivered`, `partial_delivered`, `cancelled`, `exceptional`, `unknown`. Meanings: [delivery-status.md](../endpoints/delivery-status.md#status-values-s1-s4).

Return statuses (only from `status_with_return_status_by_cid`): `partial_delivered_return_proccessing` → `_rider_assigned` → `_received`, and `cancelled_return_proccessing` → `_rider_assigned` → `_received`.

Webhook `delivery_status` uses a **coarser** set: `pending`, `delivered`, `partial_delivered`, `cancelled`, `unknown`. A webhook status is a trigger to poll, not the exact status (an `_approval_pending` step may hide behind it).

## Inferred flow (not an official rule)

```mermaid
stateDiagram-v2
  [*] --> in_review: create_order
  in_review --> pending: accepted / picked up
  pending --> hold
  hold --> pending
  pending --> delivered_approval_pending
  pending --> partial_delivered_approval_pending
  pending --> cancelled_approval_pending
  pending --> unknown_approval_pending
  delivered_approval_pending --> delivered
  partial_delivered_approval_pending --> partial_delivered
  cancelled_approval_pending --> cancelled
  unknown_approval_pending --> unknown
  in_review --> cancelled: cancelled before pickup (portal/support)
  pending --> exceptional
  delivered --> [*]
  partial_delivered --> pd_return: remainder comes back
  cancelled --> c_return: parcel comes back
  pd_return --> [*]: partial_delivered_return_received
  c_return --> [*]: cancelled_return_received
```

## Buckets [APP]

| Bucket | Statuses | Meaning for us |
|---|---|---|
| `booked` | `in_review` | At Steadfast, not yet moving |
| `in_transit` | `pending`, `hold` | With Steadfast |
| `awaiting_approval` | `*_approval_pending` | Rider reported an outcome; **not final, do not settle money or stock, do not change the order** ([ADR-016](../../11-risk-and-decisions/architecture-decisions.md)) |
| `final` | `delivered`, `partial_delivered`, `cancelled` | Confirmed. For `partial_delivered` / `cancelled`, keep polling the return-status endpoint until `*_return_received` |
| `returning` | `*_return_proccessing`, `*_return_rider_assigned` | Coming back to the merchant |
| `returned` | `*_return_received` | Physically back at the merchant; staff confirm stock-in |
| `needs_attention` | `unknown`, `unknown_approval_pending`, `exceptional`, any unrecognised string | Show to staff; keep polling at low frequency |

## Mapping to our Order.orderStatus [APP — needs business sign-off, Q3]

| Steadfast | Shipment status (ours) | Order.orderStatus (proposed) |
|---|---|---|
| booking succeeded (`in_review`) | `booked` | `Courier` ("With Courier") |
| `pending`, `hold` | `in_transit` / `on_hold` | `Shipped` |
| `*_approval_pending` | `awaiting_approval` | unchanged |
| `delivered` | `delivered` | `Delivered` |
| `partial_delivered` | `partially_delivered` | `Delivered` + flag `partialDelivery` (no stock auto-change) |
| `cancelled` | `cancelled` | **unchanged** + "Returned by courier" alert. Moving to `Cancelled` restores stock, which must only happen when the parcel is physically back |
| `unknown*`, `exceptional` | `exception` | unchanged + alert |
| `*_return_proccessing`, `*_return_rider_assigned` | `returning` | unchanged |
| `*_return_received` | `returned` | unchanged + "Receive returned stock" task; staff decide stock-in and any order change (Q4) |

Rules: never move an order **backwards** automatically; never touch an order whose status a human changed after the shipment's last sync (`order.updatedAt > shipment.lastSyncedAt` by a manual edit) — raise a conflict instead.

## Returns

Two different things:

1. **Cancelled / partially delivered parcel coming back** — automatic at Steadfast. Progress values (`cancelled_return_proccessing` … `_received`) come from `status_with_return_status_by_cid` (official, S4). On `*_return_received`, staff confirm receipt ("Mark returned parcel received" → stock-in).
2. **Return request (recall) before delivery** — explicit API call, refused once delivered (S4); statuses `pending → approved → processing → completed | cancelled`. On `completed`, staff confirm receipt → stock-in.
3. **Customer return after delivery** — not in the Steadfast API. Recorded by staff; a collection parcel can be booked with `exchange: true` ([ADR-015](../../11-risk-and-decisions/architecture-decisions.md)).

## Polling stop rule [APP]

Stop polling when the status is `delivered` (or `returned`) **and** 7 days have passed (catches late corrections), or after 45 days in any state (then flag `stale`). `cancelled` and `partial_delivered` are not done until their return is received.
