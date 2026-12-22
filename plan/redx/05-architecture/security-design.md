# Security Design (RedX delta)

> Phase 3 · Shared controls: Steadfast [security-design](../../steadfast/05-architecture/security-design.md) (secrets at rest, RBAC, input validation, audit, monitoring). RedX-specific controls below.

## 1. Tokens

| Control | Detail |
|---|---|
| Storage | `sandboxToken`, `liveToken` are `secret` fields: masked in every API response (owners see `{isSet}` only, as `maskSection` already does; the platform console sees the existing masked form), never in audit diffs (field names only, as `courierSettings.controller.js` does today), plaintext at rest per owner decision Q12 (shared risk R9) |
| Logs | `courierLog.SECRET_KEY` must also match `api-access-token` (today it matches `token`, `authorization` but not RedX's header name). The client never logs headers, bodies or axios objects |
| Scrubbing | RedX error messages pass through the tester's `scrub()` and a shared scrubber before storage or display |
| Mixing | Sandbox and live tokens in separate fields; the client asserts that the base URL host matches the environment (`sandbox.` for sandbox) before sending |
| Pause key | `p:courier:redx:pause:<sha256(token)[0:16]>` via `keyFingerprint` |
| JWT decode | Payload decoded only to read `exp`; never logged, never trusted for anything else |

## 2. Webhook token in the URL

RedX sends no signature. Whoever knows the callback URL can post to it. Controls:

| # | Control |
|---|---|
| W1 | Per-tenant RedX token, 32 random bytes base64url (`crypto.randomBytes`), separate from `Tenant.webhookKey` (which is shared by all providers and immutable) |
| W2 | Constant-time compare (`crypto.timingSafeEqual` after a length check) against the current token, then the previous token if `now < webhookTokenRotatedAt + 7 days` |
| W3 | Rotation endpoint `POST /courier/settings/redx/webhook-token` (`courier-merchant:edit`, audit-logged with no value); the full URL is returned once; later views show `…/hooks/redx/<key>?token=••••<last4>` |
| W4 | **Access logs:** `app.js:33-35` uses `morgan("dev")` / `morgan("combined")`, both log `req.originalUrl` with the query string. Replace the `:url` token with a redacting one (`/api/v1/hooks/*` → query values replaced by `***`) **before** any RedX URL is generated in production. Test: a request to `/api/v1/hooks/redx/k?token=abc` writes no `abc` to the log |
| W5 | Reverse proxy / platform logs: DevOps confirms query strings for `/api/v1/hooks/` are dropped or masked (Dokploy/Traefik access log) |
| W6 | `CourierWebhookEvent` never stores the URL or query |
| W7 | A webhook only enqueues a poll; it cannot change a status, COD or charge on its own. Worst case with a leaked token: extra polls, limited by deterministic job ids and the per-token rate limit |
| W8 | Body ≤ 16 KB; unknown `tracking_number` → stored as `unrecognised`, no further work |
| W9 | Unknown `webhookKey` → 404 (existing middleware); bad token → 401 with a fixed body |
| W10 | Monitoring: > 20 bad-token calls per tenant per hour → platform alert (possible leak or old URL after rotation) |

## 3. Input validation

Area id, store id, weight, value and cancel reason validated by Joi at the route and again by `redxMapper.validate` ([field-validation](../04-api-guide/business-rules/field-validation.md)).

## 4. RBAC

| Action | Permission |
|---|---|
| View / save / test RedX settings, rotate webhook URL, create pickup store | `courier-merchant` view / edit |
| Area lookup, charge quote, book, cancel | `courier-delivery` view / add / edit |

## 5. Privacy

Recipient phone masked in `CourierApiLog` (add `customer_phone` to `courierLog.PHONE_KEYS`). Webhook bodies hold invoice and status text only (no phone/address in the S4 payload).
