# Delivery Status (four lookups)

> [API matrix](../api-matrix.md) · Researched 2026-12-22

| Lookup | Method | URL | Verification |
|---|---|---|---|
| By consignment id | GET | `https://portal.packzy.com/api/v1/status_by_cid/{id}` | **VERIFIED** (S1, S2; route answers 401 without keys in S8) |
| By our invoice | GET | `https://portal.packzy.com/api/v1/status_by_invoice/{invoice}` | **VERIFIED** (S1, S4) — returns the **latest** consignment if an invoice was duplicated |
| By tracking code | GET | `https://portal.packzy.com/api/v1/status_by_trackingcode/{trackingCode}` | **VERIFIED** (S1, S4) |
| By consignment id, with return progress | GET | `https://portal.packzy.com/api/v1/status_with_return_status_by_cid/{id}` | **VERIFIED** (S4) — the only place return statuses appear |

Auth: `Api-Key`, `Secret-Key`. No body, no query params. Path params: `id` integer; `invoice` string; `trackingCode` string (URL-encode).

## Response — HTTP 200

```json
{ "status": 200, "delivery_status": "in_review" }
```

Only the status string is returned — no timestamp, no charge, no reason. Use [tracking-history.md](tracking-history.md) for details.

## Status values (S1, S4)

| Value | Meaning (S4) |
|---|---|
| `in_review` | Just created, awaiting approval. Every parcel starts here |
| `pending` | Booked, not yet attempted |
| `hold` | Held, usually an address or payment question |
| `delivered_approval_pending` | Rider says delivered; not confirmed |
| `partial_delivered_approval_pending` | Rider says partly delivered; not confirmed |
| `cancelled_approval_pending` | Rider says cancelled; not confirmed |
| `unknown_approval_pending` | Awaiting confirmation, other outcome |
| `delivered` | Confirmed; COD is owed to the merchant |
| `partial_delivered` | Part delivered, confirmed |
| `cancelled` | Not delivered, confirmed; parcel comes back |
| `exceptional` | Lost, damaged or abnormal |
| `unknown` | Not recognised; ask support |

S4: **do not settle accounts on any `_approval_pending` status** ([ADR-016](../../11-risk-and-decisions/architecture-decisions.md)).

Return statuses, **only** from `status_with_return_status_by_cid` (Steadfast's spelling — keep "proccessing" in our mapping):

`partial_delivered_return_proccessing`, `partial_delivered_return_rider_assigned`, `partial_delivered_return_received`, `cancelled_return_proccessing`, `cancelled_return_rider_assigned`, `cancelled_return_received`.

Our parser must still accept unknown strings without crashing ([status-lifecycle.md](../business-rules/status-lifecycle.md)).

## Errors

| Case | Response |
|---|---|
| No / bad keys, or consignment of another merchant | 401 |
| Unknown id/invoice | Not documented — treat non-200 body `status` as "not found" and log |
| Rate limit | 429 |

## Restrictions

- S4: status answers are **cached by Steadfast for 60 s** — never poll one shipment faster than that.
- Counts toward the 1000/min limit.

## Our use

- Polling job: `status_by_cid` for every active shipment; `status_with_return_status_by_cid` for shipments in `cancelled` / `partial_delivered` until a `*_return_received` value ([polling-alternative.md](../webhooks/polling-alternative.md)).
- Reconciliation after a booking timeout or `THIS_INVOICE_ALREADY_EXISTS`: `status_by_invoice`. Note it returns **only** the status, not the `consignment_id`; the id is then recovered from `trackings_by_invoice` (each event carries `consignment_id`) — see [operational-rules.md](../business-rules/operational-rules.md#idempotency).
