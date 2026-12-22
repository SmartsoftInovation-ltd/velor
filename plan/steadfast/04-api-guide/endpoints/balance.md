# Current Balance

> [API matrix](../api-matrix.md) · Verification: **VERIFIED** (S1, S2, S4, S8 route, S7 used by our settings tester) · Researched 2026-12-22

| Item | Value |
|---|---|
| Purpose | Merchant's current Steadfast balance (BDT) |
| Method | `GET` |
| URL | `https://portal.packzy.com/api/v1/get_balance` |
| Params / body | none |
| Auth | `Api-Key`, `Secret-Key` |

## Response — HTTP 200

```json
{ "status": 200, "current_balance": 4820 }
```

`current_balance` is a number and **can be negative** (S2 example shows `-10`) — the merchant owes Steadfast charges.

S4 definition: `current_balance` = COD of delivered parcels − delivery charges − 1% COD collection charge.

## Errors

| Case | Response |
|---|---|
| No keys | 401 `{"status":401,"message":"Unauthorized Access (missing API credentials)"}` (S8) |
| Bad keys | 401 — counts toward lock-out (10 in 5 min → 429 for 60 min) |
| Inactive account / KYC | 403 |

## Our use

- **Connection test** (existing `backend/src/settings/testers.js:60-66`; S4 recommends exactly this call): success = HTTP 200 and `status === 200`. Rate-limit the test button.
- Balance card on the courier overview, cached 5 min per tenant.
