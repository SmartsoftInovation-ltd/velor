# Errors

> [API guide](../README.md) · Researched 2026-12-22; HTTP meanings and the code list are official since the portal guide (S4)

## HTTP status codes

| Code | Meaning | Source | Retry? | Our handling |
|---|---|---|---|---|
| 200 | Done. **Bulk reports per-item failures inside a 200** | S1, S2 | — | Check body `status` and per-item fields |
| 201 | Created (return request, pickup) | S2 | — | Success |
| 400 | Request not understood, **or** a field rejected on `create_order` (`{"status":400,"errors":{...}}`, nothing booked) | S4 | No | Field errors → `failed_validation` with the fields; otherwise bug → alert developers |
| 401 | Missing/wrong/revoked keys, or the consignment belongs to another merchant | S4, **S8 live** | **Never** | Set integration `authStatus=failed`, pause the tenant's courier queue, notify seller |
| 403 | Inactive account, or KYC needs resubmitting | S4 | No | Same as 401 but message "Steadfast account restricted — complete KYC in the Steadfast portal" |
| 404 | Unknown route / record (e.g. bad `parcel_states/{state}`) | S4 | No | Not-found handling |
| 422 | Field rejected (e.g. return request on a delivered parcel, bad `sort`) | S4 | No | Show the message; never retry |
| 429 | Too many requests, **or** lock-out after 10 failures in 5 min (lasts 60 min, even with correct keys) | S4; header `x-ratelimit-*` (S8) | Yes, after delay | If our own rate explains it: backoff. Otherwise lock-out: pause the tenant 60 min (Redis) and alert. Fraud-score 429 is a separate quota |
| 500 | Steadfast fault. Retry writes with the **same invoice**; duplicates are refused | S4 | Reads: yes. Writes: **reconcile first** | See [operational-rules.md](../business-rules/operational-rules.md#idempotency) |
| non-JSON (HTML gateway page, empty body) | Upstream outage | S3 | Yes | Treat as 5xx; never parse as success |
| Timeout / ECONNRESET | Network | — | Reads yes; writes reconcile | Same as 500 |

## Body shapes seen

```json
{"status":401,"message":"Unauthorized Access (missing API credentials)"}
```

Field rejection on `create_order` (S4): `{"status":400,"errors":{"<field>":["..."]}}` — nothing is booked.

Per-item bulk error, legacy `/bulk-order` (S2, S4):

```json
{"invoice":"SL-0002","consignment_id":null,"tracking_code":null,"status":null,"error":"[\"THIS_INVOICE_ALREADY_EXISTS\"]"}
```

`error` is a **JSON-encoded string** — parse with `JSON.parse`, fall back to the raw string.

Per-item bulk error, `/bulk-order/extended` (S4): `{"invoice":"SL-0002","status":"error","error":["The recipient phone format is invalid."],"consignment_id":null,"tracking_code":null}`.

Service disruption (S4):

| Signal | Meaning | Our handling |
|---|---|---|
| `SERVICE_TEMPORARILY_SUSPENDED` | Steadfast has stopped accepting this kind of request | **Do not retry** until lifted. Pause booking for the provider (all tenants), probe with one call every 15 min, alert operators |
| `SERVICE_AVAILABILITY_UNAVAILABLE` with `retryable: true` | Short disruption | Resend the **same** order (same invoice) with backoff, max 3 |
| `service_alert` object on a successful response | Milder disruption; the parcel **is** booked | Treat as success; store the alert; show a banner |

Fraud-score quota (S3): `{"error":"Rate limit exceeded. You have reached your maximum allowed searches.","limit":18,"current":18}`

## Known error codes

| Code | Meaning | Source |
|---|---|---|
All from S4 (legacy bulk item codes; `create_order` uses the same rules):

| Code | Meaning | Our pre-check catches it? |
|---|---|---|
| `INVOICE_IS_REQUIRED` | Missing invoice | Yes |
| `INVOICE_MUST_BE_ALPHA_NUM_DASH_UNDERSCORE` | Bad characters | Yes |
| `INVOICE_LENGTH_SHOULD_BE_LESS_THAN_100_CHARS` | Too long | Yes |
| `THIS_INVOICE_ALREADY_EXISTS` | Invoice already used on this account | No → reconcile |
| `RECEIVER_NAME_IS_REQUIRED` | Missing name | Yes |
| `RECEIVER_NAME_LENGTH_SHOULD_BE_LESS_THAN_100_CHARS` | Name too long | Yes |
| `RECEIVER_PHONE_IS_REQUIRED` | Missing phone | Yes |
| `RECEIVER_PHONE_LENGTH_SHOULD_BE_LESS_THAN_40_CHARS` | Phone too long | Yes |
| `RECEIVER_ADDRESS_IS_REQUIRED` | Missing address | Yes |
| `RECEIVER_ADDRESS_LENGTH_SHOULD_BE_LESS_THAN_500_CHARS` | Address too long (the field table says 490; we enforce 490) | Yes |
| `RECEIVER_NOTE_LENGTH_SHOULD_BE_LESS_THAN_500_CHARS` | Note too long (field table: 480; we enforce 480) | Yes |
| `COD_AMOUNT_ERROR` | COD missing | Yes |
| `ERROR` | COD not a number | Yes |
| `EXCHANGE_MUST_BE_TRUE_OR_FALSE` | Bad `exchange` | Yes |
| `SERVICE_TEMPORARILY_SUSPENDED` | See above | — |
| `SERVICE_AVAILABILITY_UNAVAILABLE` | See above | — |

Other endpoints: `PICKUP_REQUEST_EXISTS` (409, pickup). Store any unknown code verbatim and show it to staff.

## Internal error mapping (proposal)

| Steadfast outcome | Our `customError` | HTTP to dashboard | `code` |
|---|---|---|---|
| Integration disabled | 422 | 422 | `COURIER_NOT_CONFIGURED` (existing) |
| 401/403 | 502 | 502 | `COURIER_AUTH_FAILED` (403 → `COURIER_ACCOUNT_RESTRICTED`) |
| 422 / per-item validation | 422 | 422 | `COURIER_VALIDATION_FAILED` |
| Duplicate invoice, reconciled | — | 200 | — (booking recovered) |
| 429 | 503 | 503 | `COURIER_RATE_LIMITED` |
| `SERVICE_TEMPORARILY_SUSPENDED` | 503 | 503 | `COURIER_SUSPENDED` |
| 5xx / timeout | 502 | 502 (or 202 if queued) | `COURIER_UNAVAILABLE` |
