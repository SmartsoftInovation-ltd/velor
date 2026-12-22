# Create Order (single consignment)

> [API matrix](../api-matrix.md) · Verification: **VERIFIED** (S4 portal field table, S1, S2 example, S7 used in production code) · Researched 2026-12-22

| Item | Value |
|---|---|
| Purpose | Book one parcel with Steadfast |
| Method | `POST` |
| URL | `https://portal.packzy.com/api/v1/create_order` |
| Auth | `Api-Key`, `Secret-Key` headers |
| Headers | `Content-Type: application/json` |
| Path / query params | none |
| Official source | S4 API guide; S1 "Placing an order"; S2 "Create Order" |

## Request body

| Field | Type | Required | Rule (official, S4) | Example |
|---|---|---|---|---|
| `invoice` | string | **yes** | **Unique** per account; letters, digits, `-`, `_`; ≤ 100 | `SL-1A2B3C4D` |
| `recipient_name` | string | **yes** | ≤ 100 chars | `Rahim Uddin` |
| `recipient_phone` | string | **yes** | 11 digits starting `01` | `01712345678` |
| `alternative_phone` | string | no | 11 digits starting `01` | `01812345678` |
| `recipient_email` | string | no | Domain is checked | `rahim@example.com` |
| `recipient_address` | string | **yes** | ≤ 490 chars | `House 12, Road 5, Dhanmondi, Dhaka-1209` |
| `cod_amount` | number | **yes** | BDT, 0 – 1,000,000, incl. all charges | `1060` |
| `note` | string | no | ≤ 480 chars | `Call before delivery` |
| `item_description` | string | no | ≤ 255 chars | `2× T-Shirt (L)` |
| `total_lot` | number | no | Default 1 | `2` |
| `delivery_type` | number | no | `0` home (default), `1` point delivery | `0` |
| `exchange` | boolean | no | Default `false` | `false` |

**Truncation, not refusal (S4):** over-long invoice, name, phone (kept to 40), address and note values are cut silently, and `{ } ; < > $` become spaces in address, name and note. Our mapper therefore enforces every limit itself and refuses rather than letting Steadfast cut an address in half ([field-validation.md](../business-rules/field-validation.md)). Unknown keys are ignored.

### Example request (fictional data)

```http
POST /api/v1/create_order HTTP/1.1
Host: portal.packzy.com
Api-Key: <STEADFAST_API_KEY>
Secret-Key: <STEADFAST_SECRET_KEY>
Content-Type: application/json

{
  "invoice": "SL-1A2B3C4D",
  "recipient_name": "Rahim Uddin",
  "recipient_phone": "01712345678",
  "recipient_address": "House 12, Road 5, Dhanmondi, Dhaka-1209",
  "cod_amount": 1060,
  "note": "Call before delivery",
  "item_description": "2x T-Shirt (L)",
  "total_lot": 2,
  "delivery_type": 0
}
```

## Success response — HTTP 200

```json
{
  "status": 200,
  "message": "Consignment has been created successfully.",
  "consignment": {
    "consignment_id": 1424107,
    "invoice": "SL-1A2B3C4D",
    "tracking_code": "15BAEB8A",
    "tracking_link": "https://steadfast.com.bd/tl/a1b2c3d4",
    "recipient_name": "Rahim Uddin",
    "recipient_phone": "01712345678",
    "recipient_address": "House 12, Road 5, Dhanmondi, Dhaka-1209",
    "cod_amount": 1060,
    "status": "in_review",
    "note": "Call before delivery",
    "created_at": "2026-12-22T07:05:31.000000Z",
    "updated_at": "2026-12-22T07:05:31.000000Z"
  }
}
```

**Success condition:** body `status === 200` **and** `consignment.consignment_id` present. The HTTP status alone is not enough (S1 shows a body-level `status`).

Store: `consignment_id`, `tracking_code`, `tracking_link`, `status`, `created_at`, and the echoed `cod_amount`. If the body carries a `service_alert` object, the parcel **is** booked; store the alert and show it as a banner.

## Errors

| Case | Expected response | Source |
|---|---|---|
| Missing/invalid keys | 401 `{"status":401,"message":"Unauthorized Access (missing API credentials)"}` | S8 |
| Field rejected | `{"status":400,"errors":{...}}` — **nothing booked** | S4 |
| Duplicate invoice | Rejected; `THIS_INVOICE_ALREADY_EXISTS` in bulk. Single-call shape not shown (expect the 400 `errors` form) → reconcile with `status_by_invoice` | S4, S2 |
| Account inactive / KYC needs resubmitting | 403 | S4 |
| `SERVICE_TEMPORARILY_SUSPENDED` | Do not retry until Steadfast lifts the alert | S4 |
| `SERVICE_AVAILABILITY_UNAVAILABLE`, `retryable: true` | Send the same order again shortly | S4 |
| Server error | 500 — retry with the same invoice; duplicates are refused | S4 |

Full list: [errors.md](../request-response/errors.md).

## Restrictions and dependencies

- Rate limits (S4): 1,000 req/min; 6,000/min for booking.
- No weight, size, city or zone fields — Steadfast routes by address text.
- Booking does **not** schedule a pickup by itself (pickup is a separate request or a standing arrangement with Steadfast — [open-questions.md Q5](../../11-risk-and-decisions/open-questions.md)).
- Once booked, a consignment cannot be edited or cancelled through the API ([unverified-information.md](../unverified-information.md#cancellation)).
- Every parcel starts in `in_review`.
- An account whose KYC is not approved cannot book ("Parcel booking is on hold"; 403).

## How we will use it

Mapping from our `Order` is in [field-validation.md](../business-rules/field-validation.md#mapping-from-our-order). Booking runs in a worker with the reconciliation rule from [operational-rules.md](../business-rules/operational-rules.md#idempotency).
