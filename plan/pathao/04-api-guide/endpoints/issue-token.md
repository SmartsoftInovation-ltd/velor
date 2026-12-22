# POST /aladdin/api/v1/issue-token

> [API guide](../README.md) · [Matrix](../api-matrix.md) row 1–2 · Source S4 §2.2 · Rules: [02-authentication.md](../02-authentication.md)

No `Authorization` header. `Content-Type: application/json`.

## Request

| Field | Type | Required | Notes |
|---|---|---|---|
| `client_id` | string | yes | 10 chars on the live account seen |
| `client_secret` | string | yes | secret |
| `grant_type` | string | yes | `password` or `refresh_token` |
| `username` | string | for `password` | portal login email |
| `password` | string | for `password` | portal login password |
| `refresh_token` | string | for `refresh_token` | from the last token response |

```json
{"client_id":"<client_id>","client_secret":"<client_secret>","grant_type":"password","username":"<login email>","password":"<login password>"}
```

## Response (200)

```json
{"token_type":"Bearer","expires_in":432000,"access_token":"<access_token>","refresh_token":"<refresh_token>"}
```

Note: this response is **not** wrapped in the `{message,type,code,data}` envelope the other calls use.

## Errors

Not documented (U6). Client rule: 400/401/422 → `COURIER_AUTH_FAILED` (wrong client id/secret or login; never retried automatically); 5xx/timeout → `COURIER_UNAVAILABLE`, retried twice with backoff (a token call creates nothing, so it is safe to repeat).

## Our use

- `pathaoTokenManager.getAccessToken(ctx)` — see [backend-design §3](../../05-architecture/backend-design.md#3-token-manager).
- Connection test (step 1 of 2; step 2 is [GET /stores](stores.md)).
- Log line only: `[Courier:pathao] issue_token 200 312ms shipment=-`. The body is never logged or stored.
