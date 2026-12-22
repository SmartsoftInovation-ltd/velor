# CarryBee Webhooks

> [API guide](../README.md) · Source: S4 (`/webhook/integration`, `/webhook/events`). Pages: [events](events.md) · [signature verification](signature-verification.md) · [polling](polling-alternative.md).

## Verification result: **PARTLY VERIFIED (S4)**

Documented: the setup check, the signature header name, 25 events with their fields, redirect and SSL rules. **Not documented:** how the signature is computed, retry policy, timeout length, source IPs, a test button, the HTTP method and content type (assumed POST JSON).

## Registration [S4]

The "Add Webhook" form has: **URL**, **secret**, **event checkboxes**, and a **sandbox switch**. No webhook is saved on this business yet.

What the seller enters [APP]:

| Form field | Value |
|---|---|
| URL | `https://<API_PUBLIC_URL>/api/v1/hooks/carrybee/<tenant.webhookKey>` (shown in our Courier Settings, copy button) |
| Secret | a 32-byte random value **we** generate, shown once in Courier Settings (stored as `webhookSecret`) |
| Events | all 25 |
| Sandbox | on while `environment = sandbox`; a second webhook with the switch off for live |

## Setup check (handshake) [S4]

On save, CarryBee sends `{"event":"webhook.integration"}`. We must answer status **202** with the header `X-CB-Webhook-Integration-Header` set to the **exact value shown on the CarryBee page** (36 characters).

Our side [APP]: the seller pastes that value into Courier Settings (`webhookIntegrationHeader`, secret field) **before** pressing save in the CarryBee portal. The hook answers the check only when the tenant key resolves, CarryBee is enabled for the tenant, and the value is set; otherwise it answers `404` (so CarryBee shows the setup as failed rather than our endpoint looking healthy). A passed check sets `CourierIntegrationState.carrybee.webhook.handshakeAt`.

Whether the check carries the signature header, and whether it is repeated later, is [UNVERIFIED] (CU28).

## Delivery contract [S4]

- Each event carries `X-Carrybee-Webhook-Signature` with "your webhook signature". **Method not found** (CU1).
- At most 3 redirects; valid SSL if https; must answer "within a timeout" (length not stated).
- Retry policy, source IPs, test button: not found (CU2).
- Common fields: `event`, `store_id`, `consignment_id`, `merchant_order_id`, `timestamptz`.

## Our inbound contract [APP]

| Step | Rule |
|---|---|
| Route | `POST /api/v1/hooks/carrybee/:webhookKey` → existing `resolveWebhookTenant` middleware (`backend/src/middleware/webhookTenant.middleware.js:8`) |
| Body | `express.raw({type: "*/*", limit: "64kb"})` on this route only, so the exact bytes are available for signature checks. Today `app.js:85` applies `express.json()` globally; the hooks router must be mounted so the raw body survives ([backend-design §8](../../05-architecture/backend-design.md#8-webhook-handler)) |
| Handshake | `event === "webhook.integration"` → 202 + header, nothing stored |
| Verify | per [signature-verification.md](signature-verification.md); result is `verified`, `unverified` or `failed` |
| `failed` (mode known and mismatch) | `401`, stored with `rejected: true` for 30 days, never processed |
| Store | `CourierWebhookEvent` (raw body redacted of phones, headers minus the signature) with `dedupeKey`; duplicate → answer 200, do nothing |
| Answer | `200 {"ok":true}` within 1 s; processing happens in the courier worker |
| Process | find the Shipment by `(provider, consignmentId)` or `(provider, invoice = merchant_order_id)` **within the resolved tenant** and check `store_id` matches the shipment's store. No match → stored as `orphan`, no action |
| Apply | `verified`: apply the [mapping](../business-rules/status-lifecycle.md) directly, then a debounced E10 re-read. `unverified`: **only** enqueue the E10 re-read; E10's answer is applied, never the event's own status or money fields |
| Bulk results | `order.created` / `order.create-failed` complete batch items ([bulk-create-order](../endpoints/bulk-create-order.md)). In `unverified` mode, an `order.created` triggers E10 by `merchant_order_id`; an `order.create-failed` marks the item `failed` only after E10 by `merchant_order_id` answers 404 |

## Health

`CourierIntegrationState.carrybee.webhook`: `handshakeAt`, `lastEventAt`, `lastVerifiedAt`, `signatureMode`, `failuresLast24h`. "Healthy" = handshake passed and an event seen in the last 24 h (or a booking younger than 24 h). Health decides polling intervals and whether bulk uses E9 ([polling-alternative](polling-alternative.md)).

## Actions before implementation

1. In the sandbox, save a webhook, pass the check, book one order, and capture the raw request of two events (headers + body) to settle CU1, CU2, CU28, CU29 ([signature-verification](signature-verification.md#how-sprint-1-settles-the-method)).
2. Ask CarryBee support for the signature method, retry policy and source IPs ([unverified-information](../unverified-information.md)).
