# Operational Rules

> [API guide](../README.md) · [APP] unless tagged.

## Idempotency

| Layer | Rule |
|---|---|
| Our DB | unique `(tenantId, provider, invoice)` on Shipment; unique active forward shipment per order |
| CarryBee | `merchant_order_id` is always sent (= `invoice`). Whether CarryBee refuses a duplicate is **unknown** (CU7), so it is not our guard |
| Retry | A write is never retried before E10 by `merchant_order_id` says "not found". If E10 cannot look up by `merchant_order_id` (CU13 fails), timed-out writes go to Needs Attention instead of auto-retry |
| Bulk | never re-send a chunk; per-item E8 after lookup ([bulk-create-order](../endpoints/bulk-create-order.md)) |
| Webhook | `CourierWebhookEvent.dedupeKey` = sha256 of `event + (consignment_id or merchant_order_id or position) + timestamptz`; there is no documented idempotency header |

## Rate limiting

No limits are documented (CU9). Client-side: token bucket per credential hash, 120 requests/minute (`COURIER_CARRYBEE_RPM_PER_KEY`), bulk chunks count as one request. A `429` pauses the key for `Retry-After` or 10 minutes.

## Timeouts

Read 15 s, write 30 s, bulk 60 s (shared env vars `COURIER_HTTP_*_TIMEOUT_MS`).

## Retries

Reads: up to 3 attempts on network error, 5xx, non-JSON, with `500 ms × 2^(n-1)` + jitter, capped at 10 s, honouring `Retry-After`. Writes: never.

## Go-live checklist (per tenant)

1. Live credentials saved and "Test" passes (E7 answers).
2. At least one store `is_approved: true` and `is_active: true`, chosen as default.
3. Webhook saved in the CarryBee portal with our URL and the secret we generated; the `webhook.integration` check passed (we answered 202 with the header).
4. One sandbox booking, cancel and webhook round trip done by the seller or us.
5. Environment switched to `live`.

## Money

No payment API [S4]. Per shipment we keep `codFee`, `deliveryCharge`, `collectedAmount` and, from `order.paid`, `payout.invoiceId`. The CarryBee invoice page (Amount to Collect, Collected Amount, Delivery Fee, COD Fee, Total Fee, Receivable) is not reachable by API; a link to the portal is shown instead.

## Data minimisation

Recipient name, phone and address are sent to CarryBee and stored on the Shipment snapshot only. Rider phones from `order.assigned-for-delivery` are stored masked except the last 4 digits until CQ8 decides otherwise.
