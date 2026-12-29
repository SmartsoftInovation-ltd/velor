# Authentication

> [API guide](README.md) · Source: [S4](sources/courier-api-report-2026-12-22-redx.md) §4.1 rows 2–3.

## The header

Every call carries:

```
API-ACCESS-TOKEN: Bearer <token>
```

- `<token>` is a JWT (S4). Our client always writes the `Bearer ` prefix itself. If a seller pastes `Bearer eyJ…`, the settings save strips a leading `Bearer ` (case-insensitive) and surrounding spaces before storing.
- No login call, no refresh token, no second key. Expiry: **not found** (RU10).
- `Content-Type: application/json` on `POST` and `PATCH` (assumed; S4 shows JSON bodies).

## Two tokens

| Token | Where it comes from | State seen 2026-12-22 |
|---|---|---|
| Sandbox | RedX portal > Developer APIs | **Present** (masked) |
| Live | RedX portal > Developer APIs > "Request token" | **Not issued.** Button not pressed. Process and lead time unknown (RU18) |

A sandbox token must never be sent to the live base URL or the other way round. Velor stores them in two separate secret fields and picks one from the shipment's `environment` ([RDX-003](../11-risk-and-decisions/architecture-decisions.md), [RDX-004](../11-risk-and-decisions/architecture-decisions.md)).

## Expiry handling (token lifetime unknown)

1. On save, decode the JWT payload **without verifying it** (base64url → JSON). If it has a numeric `exp`, store `tokenExpiresAt` (non-secret) and show "Expires on <date>" in settings. If decoding fails or `exp` is absent, show "Expiry unknown". Never log the decoded payload.
2. A daily check raises a settings banner 7 days before `tokenExpiresAt`.
3. Any `401` from RedX: no retry, pause the token (`courierPauseStore`, reason `auth`), mark the integration `authStatus: failed`, banner "RedX rejected the access token. Paste a new token from the RedX portal (Developer APIs)."

## Lock-out

None documented (RU9). We do not know whether repeated failures lock a token. The client therefore never retries a `401`/`403` and limits the settings test to 5 per 10 minutes (existing `courierTestLimiter`).

## Account restrictions

The profile is 1/3 complete and the Parcels and Payment Info menus are greyed out, reason not stated (S4 row 15). Whether the API refuses calls while the profile is incomplete is unknown (RU17). A `403` is mapped to `COURIER_ACCOUNT_RESTRICTED` with the message "RedX refused this account. Finish the RedX profile and check the Developer APIs page."
