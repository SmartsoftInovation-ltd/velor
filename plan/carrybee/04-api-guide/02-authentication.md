# Authentication

> [API guide](README.md) · Source: S4 (API Documentation; `/webhook/credentials`).

## Headers on every call [S4]

| Header | Value | Length seen |
|---|---|---|
| `Client-ID` | per business, per environment | 36 characters |
| `Client-Secret` | per business, per environment | 36 characters |
| `Client-Context` | per business, per environment | 30 characters |
| `Content-Type` | `application/json` | on POST / PUT |

There is **no token call** and no expiry was found. Each business has its own set, and **sandbox and live sets are different** [S4].

## What is not documented [UNVERIFIED]

- What `Client-Context` represents (business, workspace?) and whether it changes when the business changes (CU24).
- The HTTP status and body for a wrong or missing header (401? 403?) (CU10).
- Rate limits, lock-out after repeated failures, IP allow-list, key rotation (CU9).

## Rules we apply [APP]

| Rule | Why |
|---|---|
| All three values are stored as `secret` fields in the tenant's `carrybee` settings section and are never returned to the browser (masked as `{isSet, last4}`) | Same handling as Steadfast keys ([security-design](../05-architecture/security-design.md)) |
| A `401` or `403` is **never retried**; the integration is marked `authStatus: failed` and booking stops until the seller re-tests | Lock-out rules are unknown; Steadfast's (10 failures → 60 min) shows the risk |
| The three headers are added only inside `carrybeeClient.js` | One place to redact ([courierLog.js](../01-project-discovery/existing-courier-analysis.md#4-gaps-in-the-shared-framework-for-carrybee)) |
| Pause keys and rate-limit keys use a hash of `Client-ID` + environment, never the raw value | Matches `keyFingerprint` in `courierPauseStore.js` |
| Changing the environment (sandbox ↔ live) clears the three credentials and the store id | The sets are per environment; a live ID with a sandbox secret can only fail |
| The settings "Test" button calls `GET /api/v2/stores` | Cheap read that also shows whether a store exists and is approved |
