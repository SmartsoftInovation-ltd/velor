# Errors

> [API guide](../README.md) · **RedX documents no error format and no error codes** (S4 §4.4, RU8). This page defines how Velor classifies answers until sandbox tests show the real shapes.

## Classification (in `redxResponse.js`)

| Answer | Velor code | HTTP to dashboard | Retry by client | Booking outcome |
|---|---|---|---|---|
| 2xx passing the success test | — | — | — | `booked` |
| 2xx failing the success test (write) | `COURIER_UNAVAILABLE` | 502 | no | `unknown` |
| 400, 404, 409, 422 | `COURIER_VALIDATION_FAILED` (`fields` if an object of field messages is found) | 422 | no | `rejected` |
| 401 | `COURIER_AUTH_FAILED` | 502 | no; pause token (reason `auth`) until settings change | `rejected` |
| 403 | `COURIER_ACCOUNT_RESTRICTED` | 502 | no | `rejected` |
| 429 | `COURIER_RATE_LIMITED` (`data.retryAt`) | 503 | no; pause token for `Retry-After` or 5 min | `rejected`, retryable later |
| 5xx, timeout, network, non-JSON on a **read** | `COURIER_UNAVAILABLE` | 502 | yes: 3 attempts, `500 ms × 2^(n-1)` + jitter, cap 10 s (same as Steadfast) | — |
| 5xx, timeout, network after send, non-JSON on a **write** | `COURIER_UNAVAILABLE` + `uncertain: true` | 202 (`unknown_booking`) | **never** | `unknown` |

## Message extraction (best effort)

From the body, in order: `message` (string), `error` (string), `error.message`, `errors` (array of strings → joined with "; ", or object of `field: message|[messages]` → `fields`). Cut to 300 characters. If nothing is found: "RedX refused the request (HTTP <status>)". Every message passes through the secret scrubber before it reaches a log, the database or the dashboard.

## To capture in the sandbox (Sprint 01 gate)

Missing required field · bad phone · unknown `delivery_area_id` · unknown `pickup_store_id` · wrong token · sandbox token on the live URL (expect 401) · cancel of an unknown tracking id · cancel twice. Save each body as a fixture under `backend/tests/fixtures/redx/` with customer values replaced, and update this table.
