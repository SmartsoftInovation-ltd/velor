# 02 · Authentication

> Back to [API guide](README.md) · Credential handling in our app: [03-credentials](../03-credentials/credential-inventory.md)

## Mechanism — VERIFIED (S1, S2, S4, S8)

Static key pair sent as HTTP headers on **every** request. No OAuth, no token exchange, no expiry, no IP allow-list (S4). Keys are revoked by hand in the portal.

| Header | Type | Value | Source |
|---|---|---|---|
| `Api-Key` | string | API key issued by Steadfast | S1 table, S2 |
| `Secret-Key` | string | Secret key issued by Steadfast | S1 table, S2 |
| `Content-Type` | string | `application/json` | S1 table |

Header names are case-insensitive (S2 sends `api-key` / `secret-key`; our code sends `Api-Key` / `Secret-Key` — both work per S7 history).

`GET /ping` is the only call that needs no keys (S3, observed live in S8).

## Where keys come from

The merchant generates/copies them in the Steadfast merchant portal (`https://steadfast.com.bd/user/api`). Up to **5 key pairs per profile**, and each business has its own keys (S4). Observed lengths: Api-Key 32 characters, Secret-Key 24 (useful for input validation). Steadfast suggests `GET /get_balance` to test keys, which our tester already does. The portal login is the account owner's; **our application never stores the portal username/password** — only the API key pair and the webhook token. See [credential-inventory.md](../03-credentials/credential-inventory.md).

## Failure responses

| Situation | HTTP | Body | Source |
|---|---|---|---|
| Missing keys | 401 | `{"status":401,"message":"Unauthorized Access (missing API credentials)"}` | **S8 live** |
| Wrong / revoked keys, or consignment owned by another merchant | 401 | similar | S3 |
| Account inactive / KYC needs resubmitting | 403 | message | **S4** |
| Too many requests or failures | 429 | message | **S4** |

## Lock-out rule — VERIFIED (S4)

> Ten failures within five minutes from one address and key give `429` for 60 minutes, even with correct keys.

Design consequences:

- **Never retry a 401** (or any 4xx). Mark the integration `auth_failed`, stop the queue for that tenant, alert the seller.
- The "Test connection" button must be rate-limited (e.g. 5 per 10 min per tenant).
- Polling must stop for a tenant after the first 401 until credentials are saved again.
- A 429 that is not explained by our own request rate is treated as a lock-out: pause the tenant for 60 minutes, not seconds.
- All our workers share one egress address per cluster, so one tenant's failures cannot lock out another tenant's key, but a bad key retried by several replicas reaches ten quickly. The per-tenant pause must live in Redis, not in process memory.
- Health checks use `/ping` (no keys) — never `get_balance` in a loop.

## Webhook direction (Steadfast → us)

Separate secret: the optional auth token the merchant types into the portal's webhook settings. Steadfast sends `Authorization: Bearer <token>` **and** `X-Signature` = hex HMAC-SHA256 of the raw body keyed with that token (S4). Bearer is already implemented in `SteadFastCourier.isValidWebhookToken`; HMAC verification is new ([ADR-017](../11-risk-and-decisions/architecture-decisions.md)). See [webhooks/README.md](webhooks/README.md).
