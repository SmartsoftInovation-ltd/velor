# Webhooks — What RedX Offers

> [API guide](../README.md) · Source: [S4 §4.3](../sources/courier-api-report-2026-12-22-redx.md). Decision: [RDX-007](../../11-risk-and-decisions/architecture-decisions.md). Security detail: [security-design §2](../../05-architecture/security-design.md#2-webhook-token-in-the-url).

## Verification result: **documented, unsigned**

| Item | S4 |
|---|---|
| Registration | Developer APIs > Webhook > Configuration: **one** callback URL for all updates. The box was **empty** (no URL saved) |
| Method / body | POST, JSON |
| Signature header | **None documented** |
| Credential | In the URL, such as `https://example.com/callback?token=<token>`; "treat the whole URL as a secret" |
| Event picker, retry policy, timeout, source IPs, test button | Not found (RU11) |
| Timestamp format | Not found (RU12) |

## Payload (S4)

```json
{"tracking_number":"<tracking_id>","timestamp":"<timestamp>","status":"<status>","message_en":"<text>","message_bn":"<text>","invoice_number":"<invoice>","delivery_type":"<type>"}
```

Statuses and delivery types: [status-lifecycle](../business-rules/status-lifecycle.md).

## Our inbound contract (application-side)

| Item | Value |
|---|---|
| URL given to the seller | `https://<API_PUBLIC_URL>/api/v1/hooks/redx/<tenant webhookKey>?token=<redx webhook token>` |
| Tenant | from `webhookKey` (existing `resolveWebhookTenant`) |
| Auth | `token` query value compared in constant time with the tenant's current RedX webhook token, or the previous one during its 7-day grace window. Missing or wrong → `401`, nothing stored but `{receivedAt, authOk:false, ip}` |
| Body limit | 16 KB JSON |
| Dedupe | `CourierWebhookEvent.dedupeKey` = sha256(`tracking_number` + `\|` + `status` + `\|` + `timestamp`) (RedX sends no idempotency key) |
| Processing | store → respond `200 {"status":"ok"}` → enqueue `sync:<shipmentId>` (deterministic jobId, so 10 webhooks in a minute cause one poll) |
| Lookup | `Shipment` by `(provider "redx", consignmentId = tracking_number)` inside the tenant; not found → `result: "unrecognised"` (could be a parcel booked in the RedX portal) |
| Applied? | **No direct apply.** The poll of `/parcel/info` decides the status. The webhook body is kept for the timeline text (`message_en`/`message_bn`) and as evidence |
| Expected response | Unknown (RU11). We answer `200` JSON quickly; a sandbox test (if the sandbox sends webhooks) confirms RedX accepts it |

## Before go-live (owner / seller)

1. Velor generates the tenant's RedX webhook token (Courier Settings → RedX → "Webhook URL" → Generate). The full URL is shown **once** with a copy button.
2. The seller pastes it into RedX portal > Developer APIs > Webhook > Configuration and saves.
3. Velor shows "Last webhook received: never" until the first authenticated delivery; polling covers status meanwhile.
4. Rotation: "Rotate URL" generates a new token; the old one keeps working for 7 days or until the first delivery with the new token, whichever comes first. The seller must paste the new URL into RedX.
