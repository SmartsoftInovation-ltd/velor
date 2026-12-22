# Cancel Order (E11) — POST /api/v2/orders/{consignment_id}/cancel

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. Design: [CRB-010](../../11-risk-and-decisions/architecture-decisions.md), [flow F6](../../06-ui-ux/interaction-flows.md#f6-cancel-a-shipment).

## Contract [S4]

| Field | Type | Required | Limits |
|---|---|---|---|
| `cancellation_reason` | string | yes | < 200 chars |

Answers **202**:

```json
{"error":false,"message":"Cancellation confirmed","data":null}
```

Not documented: the statuses in which cancel is allowed, the error returned when it is too late, and which webhook event follows a cancel (CU5). `order.pickup-cancelled` is the closest event name.

## Our handling [APP]

| Step | Rule |
|---|---|
| Offer the button | Only for `forward` or `exchange` shipments in status `booked` (CarryBee `order.created`, `order.pickup-requested`, `order.assigned-for-pickup`, `order.pickup-failed`). Hidden from `in_transit` on, until the sandbox shows what CarryBee allows. Capability `cancel: true` |
| Reason | Required in the modal, 3-199 code points, stored on the shipment and sent as `cancellation_reason` |
| Call | Synchronous; write call, **never auto-retried** |
| 202 | Set flag `cancelRequest = {at, by, reason, state: "accepted"}`; status **unchanged** until E10 or a webhook shows a cancelled state; enqueue an E10 re-read in 60 s |
| Confirmed | E10 `transfer_status` mapped to `cancelled`, or event `order.pickup-cancelled` re-read by E10 → status `cancelled`, bucket `final`, `active: false` (the order can be booked again with a new invoice `-R<n>`) |
| 422 / 4xx | `cancelRequest.state = "refused"`, message shown ("CarryBee could not cancel this parcel: <message>"); status unchanged |
| Timeout / 5xx | `cancelRequest.state = "unknown"`; E10 re-read in 60 s decides |
| Never | We never mark a shipment `cancelled` from the 202 alone, and never restore stock from a cancel (stock-in stays a manual confirm, Steadfast Q4) |

If the parcel was already picked up, a successful cancel probably sends it back (`order.returned…` events) [UNVERIFIED]; the return events then drive the `returning` bucket like any return.
