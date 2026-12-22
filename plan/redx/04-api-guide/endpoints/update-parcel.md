# PATCH /parcels — Update a parcel (cancel)

> [API matrix](../api-matrix.md) X2 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md), finding row 6.

## Request (S4)

| Field | Type | Required |
|---|---|---|
| `entity_type` | string, value `parcel-tracking-id` | yes |
| `entity_id` | string (tracking id) | yes |
| `update_details.property_name` | string (such as `status`) | yes |
| `update_details.new_value` | string (such as `cancelled`) | yes |
| `update_details.reason` | string | no |

Cancel, the documented example:

```json
{
  "entity_type": "parcel-tracking-id",
  "entity_id": "20A312THJDJ8",
  "update_details": { "property_name": "status", "new_value": "cancelled", "reason": "Customer cancelled the order" }
}
```

## Response (S4)

```json
{"success":true,"message":"Request Accepted"}
```

## What we know and do not know

| Item | Known? |
|---|---|
| Cancel request shape | Yes (S4) |
| Statuses in which cancel works | **No** (RU5) |
| Whether "Request Accepted" means cancelled now or queued for RedX staff | **No** (RU24 → treated as queued) |
| Status value a cancelled parcel shows in `/parcel/info` and the webhook | **No**: `cancelled` is the `new_value` we send, but `cancelled` is **not** in the webhook status list (RU13) |
| `delivery_address` change | Named in S4 as a property, no example; value format unknown (RU6). **Not used in v1** |

## Velor rules ([RDX-008](../../11-risk-and-decisions/architecture-decisions.md))

1. Offered only when the shipment is active and its status is `booked` (RedX `pickup-pending`) by default (RQ7). Other states show "Ask RedX support to cancel" with no API call.
2. `success: true` → record `cancelRequest {at, by, reason, providerAccepted: true, message}` and an event; **do not** change the shipment status. Enqueue an info poll now and again after 2, 10 and 60 minutes.
3. The status becomes `cancelled` only when `GET /parcel/info` shows a cancel status (whatever RedX calls it; first sandbox test records it) or a return status.
4. `success: false` or a 4xx → show RedX's message; nothing recorded except the error event.
5. 5xx / timeout → "We could not confirm the cancel with RedX. Check again in a minute." Safe to retry by hand (cancelling twice is assumed harmless, RA7).
6. `reason` ≤ 250 code points, required in our UI (helps RedX staff), optional at RedX.
