# Security Design (Pathao delta)

> Phase 3 · Back to [README](../README.md). Shared controls (RBAC, masking, audit without values, webhook key per tenant, rate limits): [../../steadfast/05-architecture/security-design.md](../../steadfast/05-architecture/security-design.md).

## 1. Secrets handled

| Secret | Sensitivity | Stored | Shown | Logged |
|---|---|---|---|---|
| `clientSecret` | High | TenantSettings (secret) | `{isSet, last4, updatedAt}` only | Never |
| `password` (portal login) | **Highest** — full portal access | TenantSettings (secret) | `{isSet, updatedAt}` (no last4) | Never |
| Access / refresh token | High (5 days of API access) | Redis only | Never | Never |
| `webhookSecret`, `webhookIntegrationSecret` | Medium | TenantSettings (secret) | `{isSet, last4}` | Never |
| Sandbox shared credentials | Low (public on the docs page) but must not be in git | CI env only | — | Never |

## 2. Controls

| Control | Detail |
|---|---|
| Hotfix D1 | Remove `console.log("Access Token:", …)` (`PathaoCourier.js:177`) and the full-body logs (`:212`, `:67`, `:193`) |
| Redaction patterns | Extend `courierLog.js:4` to cover `client_secret`, `access_token`, `refresh_token`, `x-pathao-signature`, `x-pathao-merchant-webhook-integration-secret`; phone masking for `recipient_secondary_phone`, `contact_number`, `secondary_contact`, `otp_number` |
| Log-scan test | Jest captures console output across all Pathao tests and asserts none of the fixture secret, password, token or phone values appear |
| No free-form URL | Environment enum (PTH-012) — the password can only go to the two Pathao hosts |
| Credential reuse | Same credential hash in two tenants refused (409) |
| Webhook | Constant-time compare; 401 without the integration header; 64 KB body limit; 120 req/min per `webhookKey`; minimal record for failed auth |
| Test button | `courierTestLimiter` (5 per 10 min per store) — protects the seller's portal account from lock-outs we cannot see (U5) |
| Errors | Provider messages pass through `scrub()` (`testers.js:96-99`) |
| Audit | Field names only (`courierSettings.controller.js:60-71` pattern) |
| Remove from source | Sandbox login literals (`PathaoAuth.js:40-42`) in Sprint 00 |

## 3. Data sent to Pathao

Recipient name, phone(s), address, COD amount, item description and note. No email, no order items list beyond the description. The callback URL must be Velor's own (owner action PO2), otherwise Pathao sends parcel events to a third party.
