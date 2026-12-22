# Return Requests

> [API matrix](../api-matrix.md) · Verification: **VERIFIED** (S1, S2, S4) · Researched 2026-12-22, rules corrected from S4

A return request asks Steadfast to **bring back a parcel that has not been delivered** (a merchant-side recall). S4: the request is **refused (422)** if the parcel is already delivered, is already coming back, or has an open request. It is therefore **not** a way to collect an item from a customer after delivery. That is out of the Steadfast API: a new booking (`exchange: true` or a fresh parcel), handled by staff ([ADR-015](../../11-risk-and-decisions/architecture-decisions.md)).

This replaces the earlier reading of S1/S2 (S2's example request was on a `delivered` parcel). S4 is the portal's own guide and wins.

A cancelled or partly delivered parcel coming back is automatic at Steadfast and needs no request; see [status-lifecycle.md](../business-rules/status-lifecycle.md#returns).

Return request statuses (S1, S4): `pending`, `approved`, `processing`, `completed`, `cancelled`. Fee: not published.

## 1. Create — `POST /create_return_request`

URL: `https://portal.packzy.com/api/v1/create_return_request`

| Field | Type | Required | Rule |
|---|---|---|---|
| `consignment_id` (number) **or** `invoice` **or** `tracking_code` (strings) | | **exactly one** | Identifies the consignment |
| `reason` | string | no | ≤ 500 chars |

```json
{ "consignment_id": 1424107, "reason": "Customer changed their mind" }
```

Response — **HTTP 201** (S4):

```json
{
  "id": 1,
  "user_id": 12345,
  "consignment_id": 1424107,
  "reason": "Customer changed their mind",
  "status": "pending",
  "created_at": "2026-09-20T23:11:45.000000Z",
  "updated_at": "2026-09-20T23:11:45.000000Z"
}
```

S2 also showed a nested `consignment` object. Parse both. The created object is **not** wrapped in `data`, while the single-view endpoint wraps it.

| Case | Response |
|---|---|
| Delivered, already returning, or a request already open | **422** |
| Unknown / other merchant's parcel | 401 or 404 |

## 2. Get one — `GET /get_return_request/{id}`

URL: `https://portal.packzy.com/api/v1/get_return_request/{id}` · One request with its parcel. Response 200: `{ "data": { ...same object... } }` (S2; S4 gives no example). Send no body.

## 3. List — `GET /get_return_requests?page=N`

Newest first, **10 per page** (S4). S4 gives no example; S3 shows Laravel-style pagination:

```json
{
  "data": [ { "id": 1, "consignment_id": 1424107, "status": "pending", "reason": "...", "created_at": "...", "updated_at": "..." } ],
  "links": { "first": ".../get_return_requests?page=1", "last": "...", "prev": null, "next": null },
  "meta": { "current_page": 1, "last_page": 1, "per_page": 10, "total": 1 }
}
```

## Related webhooks (S4)

- `return_request`: a return was raised (parcel keys, `return_request_id`, `reason`, `status`). Raised by us **or** in the portal.
- `return_list_accepted`: the merchant confirmed a return list in the portal (`return_list_id`, `status`, `item_count`, the consignments).

## Our use

- "Recall parcel" action, offered only while the shipment is **active and undelivered** (`in_review`, `pending`, `hold`) and has no open request. Store `returnRequestId`, `status`.
- Sync job pages through `get_return_requests` until it reaches items older than the newest open request; the `return_request` webhook triggers an early sync.
- When the parcel is physically back (`completed`, or a `*_return_received` status), raise a "receive returned stock" task. Stock-in is a **business decision**, not automatic ([open-questions.md Q4](../../11-risk-and-decisions/open-questions.md)).
- A customer return after delivery is recorded manually and, if Steadfast must collect it, booked as a new parcel with `exchange: true`.
