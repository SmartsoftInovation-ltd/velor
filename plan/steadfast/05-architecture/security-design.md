# Security Design

> Phase 3 · Covers credentials, authn/authz, tenant isolation, webhooks, input, rate limiting, logging, privacy. Production risks: [technical-risks.md](../11-risk-and-decisions/technical-risks.md).

## 1. Threats and controls

| # | Threat | Control |
|---|---|---|
| T1 | API keys leak via logs | Client never logs axios objects; API log stores allow-listed fields only; test greps console for the key (backend-design §11) |
| T2 | API keys leak via API responses | Settings framework returns `maskSecret` only; legacy `/merchant` routes removed; Merchant secrets purged (migration 024) |
| T3 | API keys leak via audit diffs | Settings audit records field names changed, not values |
| T4 | Forged webhook moves order to Delivered | Bearer token per tenant **and** HMAC-SHA256 `X-Signature` over the raw body, both constant-time (ADR-017); tenant from unguessable `webhookKey`; webhooks are hints — a `delivery_status` triggers a poll for the exact status; auto order-status off by default and never on `_approval_pending` (ADR-016) |
| T5 | Cross-tenant data access | `tenantPlugin` on all models; webhook tenant from key; worker `tenantJob`; isolation tests |
| T6 | Staff without rights books / changes COD | `authorize("courier-delivery","add")` for booking; COD override requires `edit` + reason + audit |
| T7 | Seller escalates via settings | Only `courier-merchant:edit` may change courier settings; platform-only fields stay non-`ownerEditable` |
| T8 | Account lock-out by SF (10 failures in 5 min from one address + key → 429 for 60 min, even with correct keys) | No 401 retries; 429 pauses the tenant 60 min with no retry; test button rate-limited (5 per 10 min) |
| T9 | Replay / flood of webhooks | Dedupe by `Idempotency-Key`; signature binds the body; 120/min per key; 64 KB body limit; unauthorised calls store no body |
| T10 | Injection via SF data shown in UI | React escapes by default; no `dangerouslySetInnerHTML` for tracking `text` |
| T11 | Personal data exposure in logs | Phone/address masked in API log; raw webhook bodies visible only to owner + platform operator; 30-day TTL |
| T12 | SSRF via `baseUrl` setting | `baseUrl` editable only by platform superadmin (not `ownerEditable`); allow-list host `portal.packzy.com` unless operator overrides |
| T13 | Double shipments (financial) | Idempotency design ([proposed-architecture.md §6](proposed-architecture.md#6-idempotency-summary)) |
| T14 | SF account sends webhooks (status, COD, and customer addresses in `consignment_update`) to a host that is not ours. Observed: the account's callback is `cyclone-mern2403.onrender.com` (R19) | Settings page shows the exact URL to paste and warns that SF keeps one URL per account; go-live checklist: owner confirms the URL in the SF portal equals ours (Q13); health shows "no signed webhook in 24 h" |
| T15 | Silent data change by SF (truncation of long fields, `{ } ; < > $` → spaces) | Mapper rejects over-long values and strips those characters itself; what we store is what SF stores |

## 2. Secrets at rest <a id="secrets-at-rest"></a>

Fact: settings secrets are stored in plain text (migration 010 removed encryption). Options:

| Option | Effort | Protection |
|---|---|---|
| A. Keep as-is (DB access = keys) | none | Relies on MongoDB access control + encrypted disks/backups |
| B. Re-introduce field encryption for `secret` fields (existing `settings/crypto.js` keyring) | medium, platform-wide | Protects against DB dump leaks |
| C. External secret manager | high | Best; new infra |

Recommendation: **A for v1** (consistency with every other integration, no scope creep) + confirm MongoDB encryption-at-rest and backup encryption with DevOps; raise B as a separate platform task ([ADR-006](../11-risk-and-decisions/architecture-decisions.md)).

## 3. RBAC <a id="rbac"></a>

| Permission slug (existing) | Label | Actions used |
|---|---|---|
| `courier-delivery` | Courier Delivery | view: lists, detail, overview, payouts · add: book single/bulk · edit: retry, cancel request, COD override, refresh |
| `courier-return` | Courier Return | view: returns list · add: request return · edit: confirm receipt (stock-in) |
| `courier-merchant` | Courier Merchant (shown as **"Courier Settings"** in the dashboard; DB name unchanged, ADR-012) | view: settings (masked), logs · edit: save keys, toggle, generate token, test |

No new slugs → no permission-seed churn; migration 023 fixes role grants (D9). Only the dashboard display label in `lib/permissionCatalog.ts` changes.

Owner/superadmin roles bypass as today. Platform operators use existing `/platform/tenants/:id/settings/*` plus a new read-only `/platform/tenants/:id/courier/health|logs`.

## 4. Webhook security <a id="webhook-security"></a>

Documented by Steadfast in the merchant portal (S4, ADR-017):

| Steadfast sends | We check |
|---|---|
| `Authorization: Bearer <auth token>` | equals `webhookToken` (or `webhookTokenPrevious` within 48 h), constant-time |
| `X-Signature`: hex HMAC-SHA256 of the raw body, keyed with the auth token | recomputed over the **raw** bytes (`express.raw` on this route, parse JSON after) with the token that matched; `crypto.timingSafeEqual`; missing → reject |
| `Idempotency-Key` (same on retries) | dedupe key |
| `User-Agent: Steadfast-Webhook/1.0` | logged only, not trusted |

- URL: `/api/v1/hooks/steadfast/<webhookKey>` — key is random, immutable, per tenant. One callback URL per SF account (no event picker).
- Token: 32 random bytes base64url generated server-side (`crypto.randomBytes`), shown once, stored as secret; it is also the HMAC key.
- Rotation: new token → previous kept in `webhookTokenPrevious` for 48 h (the owner updates the SF portal in between).
- Delivery: SF waits 5 s; 5xx/timeouts retried at +30 s and +2 min (3 attempts); 4xx never retried. So auth failures answer 401 and processing happens in the worker, never in the request.
- Source IPs: not published by SF, so no IP allow-list.
- Response never reveals whether a tenant/consignment exists beyond 401/404 already given by middleware.

## 5. Input validation

Joi on every route; ObjectId checks; bulk max 500 unique ids; string lengths; COD 0–1,000,000. Provider mapper enforces Steadfast limits before sending.

## 6. Rate limiting

| Surface | Limit | Store |
|---|---|---|
| `POST /shipments` | 60/min per user | existing in-memory limiter pattern |
| `POST /shipments/bulk` | 10/hour per tenant | Redis (multi-replica safe) |
| Test connection | 5 per 10 min per tenant (keeps a wrong key far below SF's 10-failure lock-out) | Redis |
| Refresh shipment | 1 per 60 s per shipment | Redis key |
| Webhook | 120/min per webhookKey | Redis |
| Outbound to SF | ≤ 800/min per API key (SF: 1,000/min, 6,000/min booking) | Redis token bucket |

Note: existing limiters use `MemoryStore` (per process). Courier limits that protect Steadfast must use Redis.

## 7. Audit

`logAudit` entries: `CREATE` Shipment (book), `UPDATE` (retry, COD override, cancel request), `STATUS_CHANGE` (order status by courier sync, actor "system:courier-sync"), `STOCK_ADJUST` (return receipt), `UPDATE` settings (`steadfast`, field names only).

## 8. Monitoring and alerting

Metrics derived from Mongo (no new infra): API error rate per tenant (CourierApiLog), webhook auth and signature failures, hours since the last signed webhook, unknown_booking count, oldest due poll lag, batch failure ratio. Health job raises in-app notifications; platform console shows per-tenant health.

## 9. Backup and recovery

Shipments/events live in MongoDB (existing backups). Redis loss is tolerated (rebuild from `nextPollAt`). Logs are disposable.
