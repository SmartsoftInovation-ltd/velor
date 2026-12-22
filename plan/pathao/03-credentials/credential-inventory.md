# Credential Inventory (Pathao)

> Back to [README](../README.md). **No secret value appears in this plan.** Lengths come from the portal report (S4). The courier contact PDF with plaintext portal passwords is covered in the Steadfast plan (R14): [../../steadfast/03-credentials/credential-inventory.md](../../steadfast/03-credentials/credential-inventory.md).

| Credential | Environment | Seen (S4) | Owner | Lives in | Rotation |
|---|---|---|---|---|---|
| Client ID | live | present, 10 chars | Merchant | `TenantSettings.pathao.clientId` | Portal (not documented) |
| Client secret | live | present, masked | Merchant | `TenantSettings.pathao.clientSecret` (secret) | Portal (not documented) |
| Login email | live | — | Merchant | `TenantSettings.pathao.username` | — |
| Login password | live | — | Merchant | `TenantSettings.pathao.password` (secret) | Whenever changed in the portal → must be updated in Velor |
| Webhook Secret | live | present, masked | Merchant (set in portal) | `TenantSettings.pathao.webhookSecret` (secret) | Change in portal + Velor together (48 h overlap via `previousSecret`) |
| Integration secret (response header) | live | present, 36 chars | Pathao (shown on page) | `TenantSettings.pathao.webhookIntegrationSecret` (secret) | Unknown |
| Sandbox client id / secret / username / password | sandbox | present: 10 / 40 / `test@pathao.com` / 10 chars | Pathao (shared, public on docs page) | **Env only** (`PATHAO_SANDBOX_*`), CI secret store | — |
| Access token / refresh token | both | — | Generated | Redis only | 5 days / unknown |

Found in code (to remove, Sprint 00): sandbox login literals in `backend/src/service/couriers/PathaoAuth.js:40-42`.
