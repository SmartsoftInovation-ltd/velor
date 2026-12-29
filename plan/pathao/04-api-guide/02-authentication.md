# Pathao Authentication

> [API guide](README.md) · Source S4 §2.1 #2, §2.2 "POST /aladdin/api/v1/issue-token".

## The grant

OAuth 2.0 with two grant types on one endpoint, `POST /aladdin/api/v1/issue-token` (no bearer header):

| Grant | Body fields | When we use it |
|---|---|---|
| `password` | `client_id`, `client_secret`, `grant_type: "password"`, `username` (login email), `password` (login password) | First token; and whenever a refresh fails with 400/401 |
| `refresh_token` | `client_id`, `client_secret`, `grant_type: "refresh_token"`, `refresh_token` | Before the access token expires |

Response (S4):

```json
{"token_type":"Bearer","expires_in":432000,"access_token":"<access_token>","refresh_token":"<refresh_token>"}
```

- `expires_in` = **432000 seconds = 5 days**.
- Every other call sends `Authorization: Bearer <access_token>` and `Content-Type: application/json`.
- Refresh-token lifetime: **not documented** (U3). Whether a refresh returns a *new* refresh token (rotation): the example shows one, so we always store the returned value (U4).

## Credentials per account

| Credential | Length seen (S4) | Secret? | Where it lives in Velor |
|---|---|---|---|
| Live `client_id` | 10 chars | No (identifier) | `TenantSettings.pathao.clientId` |
| Live `client_secret` | masked | **Yes** | `TenantSettings.pathao.clientSecret` (secret type) |
| `username` | login email | No | `TenantSettings.pathao.username` |
| `password` | portal login password | **Yes — this is the merchant's portal login** | `TenantSettings.pathao.password` (secret type) |
| Sandbox `client_id` / `client_secret` / `test@pathao.com` / password | 10 / 40 / — / 10 chars | Shared, public on the docs page | **Never in source or settings**; env vars for CI only ([environment-variables.example](../03-credentials/environment-variables.example)) |

Because the login password is part of the token request, **changing the Pathao portal password breaks the integration** at the next password grant (S4 "inferred"). The UI tells sellers this, and a 401 on the password grant pauses the account ([PTH-003](../11-risk-and-decisions/architecture-decisions.md), [PTH-015](../11-risk-and-decisions/architecture-decisions.md)).

## Our token rules (design, PTH-003)

| Rule | Value |
|---|---|
| Cache | Redis `t:<tenantId>:courier:pathao:token:<credHash>` where `credHash = sha256(environment + clientId + username).slice(0,16)`; value `{accessToken, refreshToken, expiresAt, issuedAt}`; TTL = `expires_in` + 30 days (keeps the refresh token usable) |
| Early refresh | Refresh when less than **24 h** (`PATHAO_TOKEN_REFRESH_BEFORE_SEC`, default 86400) of the 5 days remain |
| Single-flight | Redis lock `t:<tenantId>:courier:pathao:token-lock:<credHash>`, `SET NX PX 10000`; others wait up to 5 s then re-read the cache |
| Refresh fails 400/401 | Try the password grant **once**; if that also fails 400/401 → `COURIER_AUTH_FAILED`, pause the credentials (`p:courier:pathao:pause:<credHash>`) until settings change |
| API call answers 401 | Drop the cached access token, get a new one once, repeat the call once (reads only; for `create_order` see [operational-rules](business-rules/operational-rules.md)) |
| Settings change | Delete the token key and the pause key for the old hash |
| Logging | Never log tokens, `client_secret`, `password`, or the request body of `issue-token` |
