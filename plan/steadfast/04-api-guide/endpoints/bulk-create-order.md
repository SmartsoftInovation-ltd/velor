# Bulk Create Orders

> [API matrix](../api-matrix.md) · Verification: **VERIFIED** (S4 portal guide; body shape conflict between S1 and S2 resolved) · Researched 2026-12-22

| Item | Value |
|---|---|
| Purpose | Book up to 500 parcels in one call |
| Method | `POST` |
| URL (use) | `https://portal.packzy.com/api/v1/create_order/bulk-order/extended` ([ADR-014](../../11-risk-and-decisions/architecture-decisions.md)) |
| URL (legacy) | `https://portal.packzy.com/api/v1/create_order/bulk-order` |
| Auth / headers | `Api-Key`, `Secret-Key`, `Content-Type: application/json` |
| Limit | **Maximum 500 items** per call (S1, S4) |
| Official source | S4 API guide; S1 "Bulk Order Create"; S2 "Create Bulk Order" |

## Request body (S4)

One field `data`, typed as an **array** (not a JSON-encoded string, not a bare top-level array). Each item takes the fields of [create-order.md](create-order.md).

```json
{
  "data": [
    { "invoice": "SL-0001", "recipient_name": "Rahim Uddin", "recipient_phone": "01712345678", "recipient_address": "Dhanmondi, Dhaka", "cod_amount": 1060 },
    { "invoice": "SL-0002", "recipient_name": "Karim Ali", "recipient_phone": "01812345678", "recipient_address": "Mirpur 10, Dhaka", "cod_amount": 0 }
  ]
}
```

The earlier shapes (S1's `json_encode` string, S2's bare array) are superseded. Contract test the S4 shape on the first real call.

## Two variants

| | `/bulk-order/extended` (use) | `/bulk-order` (legacy) |
|---|---|---|
| Per-order `recipient_email`, `alternative_phone`, `item_description`, `total_lot` | Read **per order** | Read from the **top level of the request only**, ignored per order (a data-loss trap) |
| Failed item | `status: "error"`, `error`: array of sentences | `status: null`, `error`: JSON-encoded **string** of codes |
| Message | `"Processed bulk order entries."` | `"We have a response for you."` |
| Recommended by Steadfast | Yes, for new integrations | — |

## Response — HTTP 200 even with per-item failures

Extended:

```json
{
  "status": 200,
  "message": "Processed bulk order entries.",
  "data": [
    { "invoice": "SL-0001", "status": "success", "consignment_id": 1424107, "tracking_code": "15BAEB8A" },
    { "invoice": "SL-0002", "status": "error", "error": ["The recipient phone format is invalid."], "consignment_id": null, "tracking_code": null }
  ]
}
```

Legacy:

```json
{
  "status": 200,
  "message": "We have a response for you.",
  "data": [
    { "invoice": "SL-0001", "consignment_id": 1424107, "tracking_code": "15BAEB8A", "status": "success", "tracking_link": "https://steadfast.com.bd/tl/a1b2c3d4" },
    { "invoice": "SL-0002", "consignment_id": null, "tracking_code": null, "status": null, "error": "[\"THIS_INVOICE_ALREADY_EXISTS\"]" }
  ]
}
```

**Parser rule:** an item succeeded only when `consignment_id` is non-null **and** `status === "success"`. Order is preserved (S4), but still match by `invoice`. `error` may be an array or a JSON string — normalise to an array. `cod_amount`, if echoed, may be a 2-decimal string.

## Errors

| Case | Response |
|---|---|
| > 500 items | Rejected — never send more than 500 |
| Malformed body | 400 |
| Per-item validation | inside `data[i]`; codes in [errors.md](../request-response/errors.md#known-error-codes) (legacy) or sentences (extended) |
| `SERVICE_TEMPORARILY_SUSPENDED` | Do not retry until lifted; pause the provider |
| `SERVICE_AVAILABILITY_UNAVAILABLE` + `retryable: true` | Resend the same items (same invoices) after a backoff |
| Auth | 401 (whole call) |

## Our use

- UI bulk action sends ≤ 500 order ids; the backend chunks to **100 per call** (keeps one failure small and stays inside timeouts).
- Matching is by `invoice`; array order is a fallback only.
- `THIS_INVOICE_ALREADY_EXISTS` (or an extended sentence mentioning the invoice already existing) on an item we believe unbooked → reconcile with `status_by_invoice` ([operational-rules.md](../business-rules/operational-rules.md#idempotency)).
