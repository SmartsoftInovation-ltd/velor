# Pathao API Matrix

> Phase 2 · Source S4 ([copy](sources/courier-api-report-2026-12-22-pathao.md)). Base URL live `https://api-hermes.pathao.com`, sandbox `https://courier-api-sandbox.pathao.com`; every path below starts with `/aladdin/api/v1`.
> Status key: **VERIFIED** = in S4 with fields and an example · **PARTIALLY VERIFIED** = in S4 but limits or results missing · **NOT AVAILABLE** = S4 shows no such call · **UNVERIFIED** = our inference.

| # | Operation | Method | Path | Status | Used in v1? | Detail |
|---|---|---|---|---|---|---|
| 1 | Issue token (password grant) | POST | `/issue-token` | **VERIFIED** | Yes (token manager, connection test) | [issue-token.md](endpoints/issue-token.md) |
| 2 | Refresh token | POST | `/issue-token` (`grant_type: refresh_token`) | **VERIFIED** (refresh-token lifetime unknown, U3) | Yes | [issue-token.md](endpoints/issue-token.md) |
| 3 | Create store | POST | `/stores` | **VERIFIED** (approval "about an hour") | v1.1 (behind PQ8) | [stores.md](endpoints/stores.md) |
| 4 | List stores | GET | `/stores` | **VERIFIED** | Yes (store picker, connection test) | [stores.md](endpoints/stores.md) |
| 5 | Create order | POST | `/orders` | **VERIFIED** (error format unknown, U6) | Yes | [create-order.md](endpoints/create-order.md) |
| 6 | Bulk create orders | POST | `/orders/bulk` | **PARTIALLY VERIFIED** (no max, no per-item result) | Behind flag `bulkMode=endpoint` ([PTH-005](../11-risk-and-decisions/architecture-decisions.md)) | [bulk-create-order.md](endpoints/bulk-create-order.md) |
| 7 | Order info | GET | `/orders/{consignment_id}/info` | **PARTIALLY VERIFIED** (only `Pending` seen; no status list) | Yes (refresh button, safety-net polling) | [order-info.md](endpoints/order-info.md) |
| 8 | City list | GET | `/city-list` | **VERIFIED** | Yes (cached 7 d) | [locations.md](endpoints/locations.md) |
| 9 | Zone list | GET | `/cities/{city_id}/zone-list` | **VERIFIED** | Yes (cached 7 d) | [locations.md](endpoints/locations.md) |
| 10 | Area list | GET | `/zones/{zone_id}/area-list` | **VERIFIED** | Yes (cached 7 d) | [locations.md](endpoints/locations.md) |
| 11 | Price plan | POST | `/merchant/price-plan` | **VERIFIED** | Yes (quote in Book modal) | [price-plan.md](endpoints/price-plan.md) |
| — | Webhook (Pathao → us) | POST | our URL | **VERIFIED** (24 events; retry policy and IPs unknown) | **Yes — main status source** | [webhooks/README.md](webhooks/README.md) |
| — | Cancel / edit order | — | — | **NOT AVAILABLE** | — | [unverified-information.md](unverified-information.md) |
| — | Find order by `merchant_order_id` | — | — | **NOT AVAILABLE** | — | [PTH-004](../11-risk-and-decisions/architecture-decisions.md) |
| — | Return / reattempt request | — | — | **NOT AVAILABLE** (portal only) | — | [status-lifecycle.md](business-rules/status-lifecycle.md#returns) |
| — | Tracking history | — | — | **NOT AVAILABLE** (timeline is built from webhooks) | — | [webhooks/events.md](webhooks/events.md) |
| — | Payments / invoices / balance | — | — | **NOT AVAILABLE** (`order.paid` webhook only) | — | [charges.md](business-rules/charges.md) |

## Common to every call except issue-token

- Headers: `Authorization: Bearer <access_token>`, `Content-Type: application/json` ([02-authentication.md](02-authentication.md)).
- Envelope: `{"message", "type", "code", "data"}` ([response-shapes.md](request-response/response-shapes.md)).
- Rate limits, lock-out and error codes: **not documented** (U5, U6). We start at 60 requests/min per credential set ([operational-rules](business-rules/operational-rules.md#rate-limits)).
