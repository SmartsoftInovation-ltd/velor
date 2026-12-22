# Pathao API Overview

> [API guide](README.md) · Source S4 ([copy](sources/courier-api-report-2026-12-22-pathao.md)).

## Can do (documented)

| Capability | Call | Page |
|---|---|---|
| Get / refresh an access token | `POST /aladdin/api/v1/issue-token` | [issue-token.md](endpoints/issue-token.md) |
| Create a pickup store, list stores | `POST` / `GET /aladdin/api/v1/stores` | [stores.md](endpoints/stores.md) |
| Book one parcel (returns `consignment_id`, `delivery_fee`) | `POST /aladdin/api/v1/orders` | [create-order.md](endpoints/create-order.md) |
| Book many parcels (queued, 202) | `POST /aladdin/api/v1/orders/bulk` | [bulk-create-order.md](endpoints/bulk-create-order.md) |
| Read one parcel's status | `GET /aladdin/api/v1/orders/{consignment_id}/info` | [order-info.md](endpoints/order-info.md) |
| City / zone / area lists | `GET /city-list`, `/cities/{id}/zone-list`, `/zones/{id}/area-list` | [locations.md](endpoints/locations.md) |
| Price quote before booking | `POST /aladdin/api/v1/merchant/price-plan` | [price-plan.md](endpoints/price-plan.md) |
| Push status, returns, payments, store changes | Webhook, 24 events | [webhooks/README.md](webhooks/README.md) |

S4 says "11 documented calls". Section 2.2 of the report shows 10 distinct method + path pairs; the token endpoint serves two grants (`password`, `refresh_token`), which is the likely 11th. The count does not change the design.

## Cannot do (not found in S4)

Cancel or edit an order · request a return or reattempt · look up by `merchant_order_id` · tracking history · payments, invoices, balance, payout schedule · rate limits, IP allow-list · error format and codes · bulk maximum and per-item results · `merchant_order_id` uniqueness rule · COD minimum / maximum · webhook retry policy and source IPs · full `order_status` list. Each is tracked in [unverified-information.md](unverified-information.md).

## What this means for us

| Gap | Our answer |
|---|---|
| No cancel | `capabilities().cancel = false`; portal instructions, like Steadfast (ADR-004) |
| No lookup by our id | Booking is never auto-retried after an uncertain outcome; resolved by `order.created` webhook or staff ([PTH-004](../11-risk-and-decisions/architecture-decisions.md)) |
| No status list | Webhook event names are the status vocabulary; unknown `order_status_slug` from polling never changes status ([status-lifecycle](business-rules/status-lifecycle.md)) |
| No payments API | `order.paid` webhook (`invoice_id`) marks shipments as paid; no payout screen for Pathao in v1 |
| No return API | Returns are followed through the return webhooks only |
