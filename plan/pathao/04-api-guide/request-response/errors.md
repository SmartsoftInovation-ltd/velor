# Errors

> [API guide](../README.md) · **Pathao's error format and codes are not documented (U6).** This page is our normalisation rule, not Pathao's contract. Shared error codes: [../../../steadfast/05-architecture/backend-design.md](../../../steadfast/05-architecture/backend-design.md#9-error-handling).

## Normalisation by HTTP status

| Pathao answer | Our code | HTTP to our caller | Retry? |
|---|---|---|---|
| 200/202 with `type:"success"` | — (ok) | — | — |
| 2xx but missing expected `data` (e.g. no `consignment_id`) | `COURIER_UNAVAILABLE`, `uncertain: true` on writes | 502 | Never for create |
| 400 / 422 | `COURIER_VALIDATION_FAILED`; `fields` from `errors` if the body has an object of arrays (assumed Laravel style, unverified), else `message` | 422 | No |
| 401 on a data call | token refresh once, call repeated once (reads); then `COURIER_AUTH_FAILED` | 502 | Once |
| 401 / 400 on issue-token | `COURIER_TOKEN_FAILED` → after password-grant fallback fails: `COURIER_AUTH_FAILED` | 502 | No |
| 403 | `COURIER_ACCOUNT_RESTRICTED` (meaning unknown; shown as "Pathao refused this account") | 502 | No |
| 404 on order info | `COURIER_NOT_FOUND` | 404 | No |
| 404 on a location list | `COURIER_VALIDATION_FAILED` ("unknown city/zone") | 422 | No |
| 429 | `COURIER_RATE_LIMITED`, pause the credential hash for `Retry-After` (else 60 s) | 503 | Reads: after the pause |
| 5xx, timeout, connection reset | `COURIER_UNAVAILABLE`; writes `uncertain: true` | 502 | Reads ×2 with backoff; writes never |

New code for Pathao only: **`COURIER_TOKEN_FAILED`** (internal; surfaced to users as `COURIER_AUTH_FAILED` with the text "Pathao refused the client id, secret, email or password").

## User-facing messages

| Code | Message |
|---|---|
| `COURIER_AUTH_FAILED` | "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings. If you changed your Pathao password, enter the new one here." |
| `COURIER_VALIDATION_FAILED` | Pathao's `message` (tags stripped), plus our field labels |
| `COURIER_UNAVAILABLE` on create | "We could not confirm this booking with Pathao. Do not book again — we will check automatically. If it is still unconfirmed in 30 minutes, search the Pathao portal for merchant order id `<invoice>`." |
| `COURIER_RATE_LIMITED` | "Pathao is limiting requests. Try again after <time>." |

All messages pass through the settings `scrub()` rule so no secret value is ever echoed (`backend/src/settings/testers.js:96-99`).
