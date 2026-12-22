# Operational Rules

> [API guide](../README.md) · [SF] official · [SF?] secondary (S3) · [APP] ours

## Limits

| Rule | Value | Kind |
|---|---|---|
| Requests per minute per key | 1000 (`x-ratelimit-limit` observed live) | [SF] S4 |
| Booking requests per minute | 6000 | [SF] S4 |
| Bulk batch size | ≤ 500 | [SF] |
| Status cache at Steadfast | 60 s | [SF] S4 |
| Lock-out | 10 failures in 5 min from one address+key → 429 for 60 min, even with correct keys | [SF] S4 |
| Fraud-score quota | ≈ 4 × parcels booked on the busiest day of the last week + 10 | [SF] S4 |
| Webhook delivery | 5 s timeout; retries at +30 s and +2 min on 5xx/unreachable; 4xx not retried | [SF] S4 |
| Our outbound budget | ≤ 300 req/min per tenant, ≤ 800 req/min per API key across all workers (Redis token bucket) | [APP] |
| Our bulk chunk | 100 per call | [APP] |

## Idempotency

[SF] `invoice` must be unique per merchant account; a second `create_order` with the same invoice is refused (`THIS_INVOICE_ALREADY_EXISTS`).
[SF?] The refusal does not return the original consignment.
[SF] S4: on 500, retry with the same invoice — duplicates are refused. `status_by_invoice` returns the latest consignment for an invoice.

[APP] Booking algorithm:

```
1. Lock: create Shipment {orderId, provider:"steadfast", invoice, status:"booking"} 
   — unique partial index on (tenantId, orderId) where status is active → a second click fails fast.
2. Call create_order.
3a. Success → save consignment_id, tracking_code, status → "booked"; update Order (one transaction).
3b. 4xx validation → status "failed", store errors. Lock released.
3c. Timeout / 5xx / non-JSON / "THIS_INVOICE_ALREADY_EXISTS"
    → status "unknown_booking"; enqueue reconcile:
       GET status_by_invoice/{invoice}
         found     → GET trackings_by_invoice/{invoice} → take consignment_id from any event
                     → mark "booked" (tracking_code may be missing → fill on next webhook/poll or leave null)
         not found → safe to retry create_order with the SAME invoice (max 3, backoff)
```

Never generate a new invoice to "get around" a duplicate — that is how double shipments happen.

## Rebooking

[APP] If a parcel was cancelled at Steadfast and the seller wants to ship again, the new shipment uses `invoice = <invoiceId>-R<n>`. The old shipment stays in history.

## Cancellation

[SF] **No cancel or edit endpoint (S4 confirms).** Cancellation at Steadfast works the other way round: the **recipient or hub** raises a cancel request; the portal lists it (tabs Pending, Confirmed, Resend requested, Cancelled, Resent) and the merchant confirms it or asks for another attempt there. The `cancel_request` webhook (`cancel_request_id`, `reason_id`, `note`, `verify_status`) and `GET /parcel_states/return_requests` expose these requests; answering them is portal-only. COD changes requested by staff or a rider also need the merchant's approval in the portal.

[APP] In our app:

- Seller wants to cancel, status `in_review` / `pending` / `hold` → show "Cancel in the Steadfast portal or call 09678045045" and record a `cancel_requested` event; or offer **Recall parcel** (`create_return_request`, undelivered parcels only). The next sync that sees `cancelled` or a return status closes it.
- Hub/recipient cancel request → flag the shipment "Cancel request awaiting you", notify the seller, link to the portal page.
- After delivery → not cancellable; customer returns are handled outside the API ([return-requests.md](../endpoints/return-requests.md)).

## Pickup

[SF] Booking does not create a pickup. Only one pickup request may be pending (`409 PICKUP_REQUEST_EXISTS`). [APP] assume a standing pickup arrangement; optional pickup request later ([police-stations-and-pickup.md](../endpoints/police-stations-and-pickup.md)).

## Money

[SF] `cod_amount` includes all charges; Steadfast deducts its charges from payouts (`charges` in payments). Balance = delivered COD − delivery charges − 1% COD collection charge (S4). Do not settle on any `_approval_pending` status (S4). [APP] COD rules in [field-validation.md](field-validation.md#parcel-and-money). The per-parcel fee is known only from the `delivery_status` webhook's `delivery_charge`; store it on the shipment when it arrives.

## Data handling

[SF] Characters `{ } ; < > $` are replaced with spaces; long values are silently truncated (S4). [APP] pre-clean, and refuse (address) or pre-truncate (note, item description) so our stored copy matches theirs.

## Multi-tenant

[SF] One callback URL per Steadfast account, no event picker (S4). [APP] One Steadfast account per tenant — this is also what lets each tenant's webhook go to its own `/hooks/steadfast/<webhookKey>` URL; a shared account could only be routed by consignment lookup ([open-questions.md Q2](../../11-risk-and-decisions/open-questions.md)). Two tenants must never share a key pair (invoice uniqueness is per Steadfast account, and our invoice prefix is per tenant, so sharing could collide). Enforced by a uniqueness check on `last4 + hash(apiKey)` across tenants at save time (proposal).
