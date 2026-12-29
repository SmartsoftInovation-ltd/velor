# CarryBee API Overview

> [API guide](README.md) · API v2.0, 14 endpoints [S4].

## Capabilities

| Area | Endpoints | Notes |
|---|---|---|
| Location lookup | `GET /api/v2/cities`, `GET /api/v2/cities/{city_id}/zones`, `GET /api/v2/cities/{city_id}/zones/{zone_id}/areas`, `GET /api/v2/area-suggestion`, `POST /api/v2/address-details` | Ids are integers. Suggestion needs ≥ 3 chars, address details ≥ 10 chars |
| Stores (pickup points) | `POST /api/v2/stores`, `GET /api/v2/stores` | Create answers 201 with `data: null` (no ID) |
| Order create | `POST /api/v2/orders` | 201 with `consignment_id`, `cod_fee`, `delivery_fee` |
| Bulk create | `POST /api/v2/orders-bulk` | Bare JSON array; 202; results by webhook |
| Order details | `GET /api/v2/orders/{consignment_id}/details` | Accepts consignment ID or merchant tracking ID (≥ 3 chars). Only status read |
| Cancel | `POST /api/v2/orders/{consignment_id}/cancel` | `cancellation_reason` required; 202 |
| Reverse pickup | `POST /api/v2/orders/reverse-pickup` (standalone) and `POST /api/v2/orders/{consignment_id}/reverse-pickup` (from a delivered or partly delivered order) | 201 with a new consignment |
| Exchange | `POST /api/v2/orders/{consignment_id}/exchange` | From a delivered order; new consignment ID starts with `EX` |
| Webhook | inbound, 25 events + setup check | Signature method unknown |

Value codes [S4]: `delivery_type` 1 = normal, 2 = express. `product_type` 1 = parcel, 2 = book, 3 = document.

## What the API does **not** offer (not found in S4)

| Missing | Consequence for us |
|---|---|
| Order edit | A wrong booking is cancelled and rebooked with a new `merchant_order_id` |
| Tracking history / timeline call | Timeline is built from webhook events plus details snapshots |
| Charge / price quote | No fee preview before booking; fees shown after create (`cod_fee`, `delivery_fee`) |
| Balance, payment, payout API | Money screens show per-shipment fees and `order.paid` invoice IDs only; no payout sync |
| List of `transfer_status` / `payment_status` values | Status mapping starts from webhook event names; details values learned in the sandbox |
| Rate limits, lock-out rules, IP allow-list, key expiry | We apply our own conservative client limit and stop on any 401/403 |
| Bulk maximum | We send chunks of 50 until CarryBee confirms a maximum ([CRB-007](../11-risk-and-decisions/architecture-decisions.md)) |
| `merchant_order_id` uniqueness rule | We cannot rely on CarryBee refusing duplicates; we look up before every retry |
| Webhook signature method, retry policy, timeout, source IPs | Webhooks are triggers only until verified ([CRB-008](../11-risk-and-decisions/architecture-decisions.md)) |

## Mental model

```
Seller connects credentials (sandbox first) ──► creates/chooses a pickup store (needs CarryBee approval)
        │
Order ──► resolve city/zone(/area) ids ──► POST /orders (single) ─► consignment_id at once
                                     └──► POST /orders-bulk ─► 202 … webhook order.created / order.create-failed
        │
Parcel moves ──► webhook events (25) ──► we re-read GET /orders/{id}/details ──► Shipment status
        │
Before pickup: POST /cancel     After delivery: POST /{id}/reverse-pickup or /{id}/exchange (new consignments)
        │
order.paid (invoice_id) ──► mark COD settled on the shipment
```
