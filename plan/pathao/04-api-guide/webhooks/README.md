# Pathao Webhook

> [API guide](../README.md) · Source S4 §2.3 · Decisions: [PTH-006](../../11-risk-and-decisions/architecture-decisions.md) (verification), [PTH-007](../../11-risk-and-decisions/architecture-decisions.md) (webhook is the status source) · Events: [events.md](events.md) · Safety net: [polling-alternative.md](polling-alternative.md)

## Contract (S4)

| Item | Value |
|---|---|
| Configured in | Pathao portal → Developer's API → Webhook Integration: Callback URL, Secret, event checkboxes, a TEST button per event |
| Method / body | `POST`, `Content-Type: application/json` |
| Auth header from Pathao | **`X-PATHAO-Signature`** = the Secret itself (documented as the secret, **not an HMAC**) |
| Our response must include | Header **`X-Pathao-Merchant-Webhook-Integration-Secret`** with the value shown on the page (36 chars) |
| Endpoint requirements | Reachable; at most 3 redirects; valid SSL if https; **answer within 10 s** |
| Retry policy, source IPs | Not found (U10) |
| Expected status code | Not stated (U11); legacy answers 202 |
| Common fields | `consignment_id`, `merchant_order_id`, `updated_at`, `timestamp`, `store_id`, `event` |

Sample (S4):

```json
{"consignment_id":"DL121224VS8TTJ","merchant_order_id":"TS-123","updated_at":"2024-12-27 23:53:23","timestamp":"2024-12-27T17:53:23+00:00","store_id":130820,"event":"order.delivered","collected_amount":60}
```

## Our endpoint

`POST /api/v1/hooks/pathao/:webhookKey` — **same URL as today** (`backend/src/routes/api/hooks.api.js:13`, URL builder `backend/src/settings/settings.service.js:274`), so sellers who already set it do not need to change it.

```
1. resolveWebhookTenant → tenant context (existing middleware)
2. settings = getSettings(tenantId).pathao; if !enabled → 401
3. provider.verifyWebhook(headers, rawBody, {secret, previousSecret}):
     secretEquals(headers["x-pathao-signature"], secret)  (or previousSecret within 48 h of a rotation)
   fail → store minimal CourierWebhookEvent{authOk:false} (rate-limited) → 401, no integration header
4. parsed = provider.parseWebhook(headers, body)   (never throws; unknown event → type "unrecognised")
5. dedupeKey = sha256(event + "|" + (consignment_id || store_id) + "|" + timestamp + "|" + (return_consignment_id || ""))
   insert CourierWebhookEvent; duplicate (E11000) → step 7
6. enqueue job "webhook" {eventId} on the shared courier queue
7. respond 200 {"message":"ok"} with header X-Pathao-Merchant-Webhook-Integration-Secret: <integration secret>
   Target < 1 s; hard limit 10 s.
```

| Rule | Why |
|---|---|
| Compare with `secretEquals` (constant time) | The header is a plain shared secret |
| Integration secret is a **separate setting** (`webhookIntegrationSecret`), falling back to `webhookSecret` only if empty | Two values appear on the portal page; legacy echoes the signature secret (`PathaoCourier.js:213`); U9 |
| Never echo the integration header on a 401 | Do not reveal it to an unauthenticated caller |
| JSON body is enough (no raw body needed) | No HMAC; `express.json()` (`backend/src/app.js:85`) is fine. Body limit 64 KB on this route |
| Process in the worker, not in the request | Legacy processed inline and swallowed errors (D13) |
| No `Idempotency-Key` from Pathao | Dedupe on the content hash above; same event re-sent with the same `timestamp` is a duplicate |
| Store events (`store.*`) carry no consignment | Worker clears the stores cache; nothing else |
| `merchant_order_id` + `store_id` are used only to finish `booking`/`unknown_booking` shipments | Normal lookups use `consignment_id` (indexed, tenant-scoped) |

## Worker actions

See [events.md](events.md) for each event. Summary: find shipment by `consignment_id` (else, for `order.created` only, by `merchant_order_id` + `store_id` among this tenant's `booking`/`unknown_booking` Pathao shipments); apply the [status table](../business-rules/status-lifecycle.md); store money fields; write a `ShipmentEvent` (dedupe `webhook:<CourierWebhookEvent id>`); emit the socket event.

## Health

`CourierIntegrationState.lastSignedWebhookAt` updated on every verified call. Settings card and Platform Console show "Last webhook: <time>". No signed webhook for 24 h while active shipments exist → banner "Pathao webhooks are not arriving; status updates are delayed" and safety-net polling tightens to every 2 h.

## Before go-live

Tick **Return Id Created**, **Return In Transit**, **Returned To Merchant** (unticked on 2026-12-22). Replace the current callback host `zcommerce-h4ja.onrender.com` with the Velor URL.
