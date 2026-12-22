# Order Details (E10) — GET /api/v2/orders/{consignment_id}/details

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. This is the **only** read endpoint for an order. There is no tracking-history call.

## Request [S4]

Path parameter: the consignment ID **or** the merchant tracking ID (min 3 chars). We assume "merchant tracking ID" is our `merchant_order_id` [UNVERIFIED, CU13]; Sprint 1 confirms it in the sandbox.

## Response [S4]

```json
{
  "error": false,
  "message": "Order details",
  "data": {
    "transfer_status": "string",
    "store_id": "string",
    "consignment_id": "string",
    "merchant_order_id": "string",
    "recipient_name": "<redacted>",
    "recipient_phone": "<redacted>",
    "recipient_secondary_phone": "<redacted>",
    "recipient_address": "<redacted>",
    "collectable_amount": "string",
    "collected_amount": "string",
    "cod_fee": 15,
    "delivery_fee": "string",
    "attempt": "<number>",
    "reason": "string",
    "invoice_id": "string",
    "payment_status": "string",
    "updated_at": "2025-07-30T10:11:12+00:00"
  }
}
```

The values of `transfer_status` and `payment_status` are **not listed** (CU3, CU4).

## Our use [APP]

| Use | How |
|---|---|
| Status sync | `getStatus(ctx, {consignmentId})` → `mapStatus(transfer_status)` ([status-lifecycle](../business-rules/status-lifecycle.md)). An unknown value maps to `exception` and is logged once per value (`[Courier:carrybee] unknown transfer_status=<value>`), so the table can be completed from real data |
| Webhook re-read | After any webhook for a consignment (debounced 60 s), E10 is the value we store. Until the signature is verified, only E10 can change a status ([CRB-008](../../11-risk-and-decisions/architecture-decisions.md)) |
| Reconcile | `findByInvoice(ctx, invoice)` calls E10 with the `merchant_order_id`. 404 → `{found:false}`; 200 → `{found:true, consignmentId, providerStatus}`; other → `{found:null}` |
| Money | `collected_amount`, `cod_fee`, `delivery_fee`, `invoice_id`, `payment_status` copied to the shipment. Strings parsed with `Number()` |
| Attempts | `attempt` and `reason` shown in the timeline |

Recipient fields are **not** stored from E10 (we already hold what we sent) and are redacted in logs.

The path segment is URL-encoded (`encodeURIComponent`). A `merchant_order_id` shorter than 3 chars cannot be looked up; our invoices are always longer (validator).
