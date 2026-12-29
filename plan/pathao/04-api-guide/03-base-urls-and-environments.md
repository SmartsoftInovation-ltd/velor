# Base URLs and Environments

> [API guide](README.md) · Source S4 §2 header and §2.1 #3.

| Environment | Base URL | Credentials | Path prefix |
|---|---|---|---|
| **Live** | `https://api-hermes.pathao.com` | The merchant's own live client id/secret + portal login | `/aladdin/api/v1` |
| **Sandbox** | `https://courier-api-sandbox.pathao.com` | Shared test credentials shown on the Developer's API page (client id 10 chars, secret 40 chars, `test@pathao.com`, password 10 chars) | `/aladdin/api/v1` |
| Portal | `https://merchant.pathao.com` (docs at Developer's API, `/courier/developer-api`) | — | — |

## Rules

- Sellers choose **Sandbox** or **Live** in settings; the base URL comes from a fixed table in code. No free-form URL (fixes legacy D10; [PTH-012](../11-risk-and-decisions/architecture-decisions.md)). The platform may override the two URLs by env for testing (`PATHAO_LIVE_BASE_URL`, `PATHAO_SANDBOX_BASE_URL`).
- Sandbox shared credentials are **not** stored in the repo or in any tenant. CI and local runs read them from `PATHAO_SANDBOX_CLIENT_ID`, `PATHAO_SANDBOX_CLIENT_SECRET`, `PATHAO_SANDBOX_USERNAME`, `PATHAO_SANDBOX_PASSWORD` (empty by default).
- Location ids (city/zone/area) and `store_id` values differ between sandbox and live (assumption A-P3); caches are keyed by environment.
- A token from one environment is never sent to the other (the environment is part of `credHash`).
- Whether sandbox sends webhooks: **not documented** (U12). Webhook tests use the stub server and the portal's TEST buttons on live.
