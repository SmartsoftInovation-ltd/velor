# Steadfast API Matrix

> Phase 2, updated 2026-12-22 with the merchant portal's API guide (S4). Base URL `https://portal.packzy.com/api/v1`. Sources in [official-documentation-sources.md](official-documentation-sources.md).
> Status key: **VERIFIED** = confirmed by an official source (S1/S2/S4) or live probe (S8) · **PARTIALLY VERIFIED** = official but details missing or conflicting · **UNVERIFIED** = only secondary sources · **NOT AVAILABLE** = S4 confirms there is no such endpoint.

S4 lists 21 endpoints. All of them are now official; none of the endpoints below depends on S3 alone.

| # | Operation | Method | Path | Sources | Status | Used in v1? | Detail |
|---|---|---|---|---|---|---|---|
| 1 | Create order | POST | `/create_order` | S1, S2, S4, S7 | **VERIFIED** | Yes | [endpoints/create-order.md](endpoints/create-order.md) |
| 2 | Bulk create, extended (recommended) | POST | `/create_order/bulk-order/extended` | S4, S3 | **VERIFIED** | **Yes** ([ADR-014](../11-risk-and-decisions/architecture-decisions.md)) | [endpoints/bulk-create-order.md](endpoints/bulk-create-order.md) |
| 3 | Bulk create, legacy | POST | `/create_order/bulk-order` | S1, S2, S4 | **VERIFIED** (body `{"data":[...]}`) | No (fallback only) | [endpoints/bulk-create-order.md](endpoints/bulk-create-order.md) |
| 4 | Status by consignment id | GET | `/status_by_cid/{id}` | S1, S2, S4, S8 | **VERIFIED** | Yes (polling) | [endpoints/delivery-status.md](endpoints/delivery-status.md) |
| 5 | Status by invoice | GET | `/status_by_invoice/{invoice}` | S1, S4 | **VERIFIED** (latest consignment if duplicated) | Yes (reconcile) | [endpoints/delivery-status.md](endpoints/delivery-status.md) |
| 6 | Status by tracking code | GET | `/status_by_trackingcode/{code}` | S1, S4 | **VERIFIED** | No | [endpoints/delivery-status.md](endpoints/delivery-status.md) |
| 7 | Status with return progress | GET | `/status_with_return_status_by_cid/{id}` | S4, S3 | **VERIFIED** | **Yes** (cancelled / partial shipments until `*_return_received`) | [endpoints/delivery-status.md](endpoints/delivery-status.md) |
| 8 | Tracking history by invoice | GET | `/trackings_by_invoice/{invoice}` | S2, S4 | **VERIFIED** — only `tracking_type` 1 and 2 documented | Yes (timeline) | [endpoints/tracking-history.md](endpoints/tracking-history.md) |
| 9 | Parcel states summary | GET | `/parcel_states` | S4 | **VERIFIED** | Yes (overview widget) | [endpoints/secondary-endpoints.md](endpoints/secondary-endpoints.md) |
| 10 | Parcels in one state | GET | `/parcel_states/{state}` | S4 | **VERIFIED** | Yes (`return_requests` = hub cancel requests awaiting the merchant) | [endpoints/secondary-endpoints.md](endpoints/secondary-endpoints.md) |
| 11 | Stats | GET | `/stats?from&to` | S4 | **VERIFIED** | No (analytics uses our data) | [endpoints/secondary-endpoints.md](endpoints/secondary-endpoints.md) |
| 12 | Current balance | GET | `/get_balance` | S1, S2, S4, S7, S8 | **VERIFIED** | Yes (connection test, dashboard) | [endpoints/balance.md](endpoints/balance.md) |
| 13 | Payments list | GET | `/payments?sort&page` | S1, S2, S4 | **VERIFIED** (field meanings partly unexplained) | Yes (COD reconciliation) | [endpoints/payments.md](endpoints/payments.md) |
| 14 | One payment + parcels | GET | `/payments/{payment_id}` | S1, S2, S4 | **VERIFIED** | Yes | [endpoints/payments.md](endpoints/payments.md) |
| 15 | Create return request | POST | `/create_return_request` | S1, S2, S4 | **VERIFIED** — undelivered parcels only | Yes | [endpoints/return-requests.md](endpoints/return-requests.md) |
| 16 | List return requests | GET | `/get_return_requests?page=N` | S1, S2, S4 | **VERIFIED** (10 per page) | Yes (sync job) | [endpoints/return-requests.md](endpoints/return-requests.md) |
| 17 | Get one return request | GET | `/get_return_request/{id}` | S1, S2, S4 | **VERIFIED** | Yes | [endpoints/return-requests.md](endpoints/return-requests.md) |
| 18 | Police stations | GET | `/police_stations` | S1, S2, S4 | **VERIFIED** | Later (pickup) | [endpoints/police-stations-and-pickup.md](endpoints/police-stations-and-pickup.md) |
| 19 | Create pickup request | POST | `/create_pickup_request` | S2, S4 | **VERIFIED** — `address_id` only from the portal | Later | [endpoints/police-stations-and-pickup.md](endpoints/police-stations-and-pickup.md) |
| 20 | Fraud score | GET | `/fraud_check/score/{phone}` | S4, S3 | **VERIFIED** (own quota) | No | [endpoints/secondary-endpoints.md](endpoints/secondary-endpoints.md) |
| 21 | Ping | GET | `/ping` | S4, S8 | **VERIFIED** (live) | Yes (health) | [endpoints/secondary-endpoints.md](endpoints/secondary-endpoints.md) |
| — | Fraud check (legacy) | GET | `/fraud_check/{phone}` | S2, S4 | Retired 2026-09-27 | No | [endpoints/secondary-endpoints.md](endpoints/secondary-endpoints.md) |
| — | Webhook (Steadfast → us) | POST | our URL | **S4** | **VERIFIED** (9 events; source IPs unknown) | Yes, polling stays the truth | [webhooks/README.md](webhooks/README.md) |
| — | **Cancel a consignment** | — | — | S4 | **NOT AVAILABLE** (portal only) | — | [unverified-information.md](unverified-information.md#cancellation) |
| — | **Edit a consignment** | — | — | S4 | **NOT AVAILABLE** (portal only; COD changes need merchant approval) | — | [unverified-information.md](unverified-information.md) |
| — | **Delivery charge quote** | — | — | S4 | **NOT AVAILABLE** (charge only in webhook) | — | [unverified-information.md](unverified-information.md#charges) |
| — | **List pickup addresses** | — | — | S4 | **NOT AVAILABLE** | — | [endpoints/police-stations-and-pickup.md](endpoints/police-stations-and-pickup.md) |
| — | **Sandbox / test environment** | — | — | S4 | **NOT AVAILABLE** | — | [03-base-urls-and-environments.md](03-base-urls-and-environments.md) |

## Common to every authenticated endpoint

- Headers: `Api-Key`, `Secret-Key`, `Content-Type: application/json` — [02-authentication.md](02-authentication.md).
- Rate limits (S4): 1,000 requests/min; 6,000/min for booking; status answers cached 60 s.
- Lock-out (S4): 10 failures in 5 min from one address+key → 429 for 60 min.
- Errors — [request-response/errors.md](request-response/errors.md).
