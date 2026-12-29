# Security Design (CarryBee delta)

> Phase 3 · Shared controls (RBAC, secrets at rest R9, audit, monitoring): [Steadfast security-design](../../steadfast/05-architecture/security-design.md).

## 1. Threats and controls

| Threat | Control |
|---|---|
| Credential leak in logs | Extend `courierLog.js` redaction (G1, G2) **before** the client exists; unit test that a logged request object shows `[redacted]` for all three headers |
| Credential leak to the browser | All three are `secret` fields: masked `{isSet, last4}` |
| Sandbox credentials used against live (or the reverse) | Client factory picks the base URL from `environment` and refuses a mismatched host; credentials cleared on switch |
| Forged webhook | Unguessable key + tenant/store scoping + trigger-only until verified ([signature-verification](../04-api-guide/webhooks/signature-verification.md)) |
| Webhook replay | `dedupeKey`; older `timestamptz` cannot move a status; final statuses not reverted by webhooks |
| Webhook flood | 64 KB body, 600/min per key, store-and-enqueue only |
| Integration header leak | stored as `secret`, only echoed in the 202 answer to the handshake |
| Signature probe leaking the secret | the probe stores booleans only, sandbox only |
| Cross-tenant event | lookup by consignment / invoice **inside** the resolved tenant; `store_id` must match |
| SSRF via base URL | base URLs are platform-only `readOnly` fields; the client allows only the two CarryBee hosts |
| Customer PII in logs | phone keys masked (G2); addresses not logged; webhook bodies stored redacted |
| Rider PII | rider phone stored masked (last 4) |

## 2. Secrets at rest

Same as Steadfast (plain text in v1, owner decision Q12 / ADR-006). CarryBee adds five secret fields per tenant.

## 3. RBAC

No new slug ([CRB-013](../11-risk-and-decisions/architecture-decisions.md)): settings, stores, webhook → `courier-merchant`; booking, cancel, exchange, location lookups → `courier-delivery`; reverse pickup, receive → `courier-return`. Promoting a signature mode → platform console, superadmin.

## 4. Webhook security

See [webhooks/README](../04-api-guide/webhooks/README.md#our-inbound-contract-app). We do not allow-list IPs (none published, CU2). HTTPS only (CarryBee requires valid SSL for https).

## 5. Audit

Audit entries for: settings change (field names only), environment switch, store create, default store change, webhook secret generated, signature mode promoted, cancel, reverse pickup, exchange.
