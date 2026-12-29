# Operational Rules

> [API guide](../README.md) · Rules we follow because S4 is silent or because the API makes mistakes costly.

## Idempotency

- Pathao has **no idempotency key** and **no lookup by our id** (U2). `merchant_order_id` is sent with every order (= `shipment.invoice`) for humans and for webhook matching, but its uniqueness is unknown (U7).
- Our guard is the database: one active Shipment per order (unique partial index, shared design) plus a per-shipment booking lock.
- A create that ends **uncertain** (timeout, 5xx, reset after the request was written, 200 without `consignment_id`) → `unknown_booking`. **No automatic retry.** Resolution, in order:
  1. `order.created` webhook with the same `merchant_order_id` and `store_id` within 30 min → `booked`.
  2. Staff search the Pathao portal and press **"Found it"** (enter consignment id → we read [order info](../endpoints/order-info.md) to confirm `merchant_order_id` matches) or **"Not in Pathao — book again"** (same invoice, attempt + 1).
- A create that ends **rejected** (4xx) books nothing → `failed`; staff fix and retry with the same invoice.

## Rate limits

Not documented (U5). Defaults (env-tunable): 60 requests/min per credential hash (`PATHAO_RPM_PER_ACCOUNT`), booking worker concurrency 2 per tenant, at most 1 token request per credential hash per 10 s (the single-flight lock). On 429: pause that credential hash for `Retry-After` or 60 s; reads retry after the pause, writes go to `failed` with "retry later".

## Timeouts

Same env vars as Steadfast: read 15 s, write 30 s, bulk 60 s (`COURIER_HTTP_*_TIMEOUT_MS`). Token call uses the read timeout.

## Pickup store

`store_id` must be active. If Pathao rejects it (store deactivated), the provider clears the store cache and the settings card shows "Your pickup store is no longer active in Pathao".

## Password changes

Changing the Pathao portal password breaks the next password grant (S4, inferred). The refresh token keeps working until it expires (U3), so the break may show up days later. Settings card: "If you change your Pathao password, update it here."

## Callback URL

One webhook configuration per Pathao merchant account (one callback URL field seen in S4). With per-tenant accounts, the URL is the tenant's `/api/v1/hooks/pathao/<webhookKey>`. Two tenants sharing one Pathao account is refused at save (same `clientId`+`username` already used by another tenant, checked on the credential hash).

## Times

Use webhook `timestamp` (UTC). `updated_at` and order-info `updated_at` are Asia/Dhaka text (inferred, U17).

## Before go-live (per seller)

1. Tick the three return events in Pathao → Developer's API → Webhook Integration.
2. Set the callback URL to the one shown on the Velor settings card; enter the Secret and integration secret in Velor.
3. Press each event's TEST button; the Velor log must show a signed delivery for each.
4. Add a payout method (the Pathao dashboard asks for one).
