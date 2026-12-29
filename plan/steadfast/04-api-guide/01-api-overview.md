# 01 · API Overview

> Back to [API guide](README.md)

Steadfast Courier Limited exposes a JSON REST API, "V1", hosted at `https://portal.packzy.com/api/v1` (Packzy is Steadfast's platform domain). It is a **merchant API**: one API key pair belongs to one Steadfast merchant account, and every call acts on that account.

## Capabilities

| Area | What you can do | Endpoints |
|---|---|---|
| Booking | Create one consignment, or up to 500 in one call | `POST /create_order`, `POST /create_order/bulk-order/extended` (legacy `/bulk-order` also served) |
| Status | Read current delivery status by consignment id, invoice or tracking code; with return progress | `GET /status_by_cid/{id}`, `/status_by_invoice/{inv}`, `/status_by_trackingcode/{code}`, `/status_with_return_status_by_cid/{id}` |
| Account overview | Counts and COD per dashboard state; hub cancellation requests awaiting the merchant; delivery stats | `GET /parcel_states`, `/parcel_states/{state}`, `/stats?from&to` |
| History | Read the full tracking event trail of a consignment | `GET /trackings_by_invoice/{invoice}` |
| Returns | Ask Steadfast to bring back an **undelivered** parcel (refused once delivered); read return requests | `POST /create_return_request`, `GET /get_return_request/{id}`, `GET /get_return_requests` |
| Money | Merchant balance; payouts and the consignments each payout covers | `GET /get_balance`, `GET /payments`, `GET /payments/{id}` |
| Pickup | Ask Steadfast to collect parcels; list districts/police stations | `POST /create_pickup_request`, `GET /police_stations` |
| Risk | Customer delivery/cancellation ratios by phone | `GET /fraud_check/score/{phone}` (own quota) |
| Health | Reachability check without credentials | `GET /ping` |

## What the API does **not** offer (confirmed absent in the portal guide, S4)

| Missing | Consequence for us |
|---|---|
| Cancel / edit consignment | Cancel in our app = local state + "cancel at Steadfast portal" instruction; edits only in the portal (the `consignment_update` webhook tells us about them) |
| Price quote / delivery-charge calculation | Per-parcel charge arrives only in the `delivery_status` webhook (`delivery_charge`) |
| Sandbox | All automated tests use nock mocks; manual end-to-end needs one real parcel per release, cancelled via the portal. The guide itself warns that its sample calls book real parcels |
| Webhook registration API | One callback URL + optional auth token, set by hand at Tools > Webhook; no event picker |
| Pickup address list | `address_id` for pickup requests comes only from the portal's Pickup Addresses page |
| Area / zone selection for delivery | Steadfast routes by free-text address; no city/zone ids at booking (unlike Pathao) |
| Weight, parcel size | Not accepted by `create_order` |
| Labels / waybill PDF | Not available; we print our own sticker (existing `OrderStickerModal`) with the tracking code |

## Mental model

```mermaid
flowchart LR
  O[Our order] -- invoice = our unique ref --> C[Consignment\nconsignment_id + tracking_code]
  C -- status --> S{delivery_status}
  C -- trackings_by_invoice --> T[Tracking events]
  C -- delivered / cancelled --> P[Payment batch\npayment_id]
  C -- create_return_request (before delivery) --> R[Return request\npending→approved→processing→completed]
  C -. webhook .-> W[delivery_status / tracking_update /\nconsignment_update / cancel_request ...]
```

Identifiers:

| Id | Owner | Type | Example | Use |
|---|---|---|---|---|
| `invoice` | **us** | string ≤100, `[A-Za-z0-9_-]` | `SL-1A2B3C4D` | Idempotency key, status lookup |
| `consignment_id` | Steadfast | integer | `131822154` | Primary key at Steadfast; status, returns |
| `tracking_code` | Steadfast | string | `7DB724A65D4` | Shown to customers; `tracking_link` (e.g. `https://steadfast.com.bd/tl/…`) comes back on create — store it, don't build it |
| `payment_id` | Steadfast | string | `SFC-23618228` | Payout batch |
| return request `id` | Steadfast | integer | `1` | Return lookups |
