# GET /parcel/info/{tracking_id} — Parcel details

> [API matrix](../api-matrix.md) X4 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md).

## Response (S4 example; customer values redacted in the source)

```json
{
  "parcel": {
    "tracking_id": "21A427TU4BN3R",
    "customer_address": "<redacted>",
    "delivery_area": "Mirpur DOHS",
    "delivery_area_id": 12,
    "charge": 60,
    "customer_name": "<redacted>",
    "customer_phone": "<redacted>",
    "cash_collection_amount": 13293,
    "parcel_weight": 500,
    "merchant_invoice_id": "ACBD1234TEST",
    "status": "pickup-pending",
    "instruction": "",
    "created_at": "2021-04-27T08:29:14.000Z",
    "delivery_type": "regular",
    "value": "0",
    "pickup_location": {"id":1,"name":"Malibag","address":"Malibagh","area_name":"Malibag","area_id":1}
  }
}
```

## How Velor uses it

| Field | Use |
|---|---|
| `status` | `providerStatus`; mapped by `redxStatus.mapStatus(status, {deliveryType})` ([status-lifecycle](../business-rules/status-lifecycle.md)) |
| `delivery_type` | Distinguishes `partial-delivery` / `partial-return` and exchange legs |
| `charge` | `Shipment.deliveryCharge` (number, BDT). Whether it includes COD charge is unknown (RU16) |
| `parcel_weight` | Sandbox weight-unit check (RU1); later a drift check (RedX may re-weigh) |
| `cash_collection_amount` | Compared with what we sent; a difference raises a "COD changed at RedX" event (no automatic change) |
| `delivery_area_id` | Compared with what we sent; a difference after `agent-area-change` updates `destination` with an event |
| `created_at` | UTC (`Z`) |
| `pickup_location` | Snapshot of the store used |

Polling is the **source of truth** for status (shared ADR-005); a webhook only triggers this call. Polling cadence: [webhooks/polling.md](../webhooks/polling.md). Unknown fields are ignored; a missing `parcel` object is `COURIER_UNAVAILABLE`.

A `404` (or any answer meaning "no such parcel", format unknown) on a shipment we believe exists raises "Needs attention", never deletes anything.
