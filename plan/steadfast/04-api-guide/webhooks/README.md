# Webhooks — What Steadfast Offers

> [API guide](../README.md) · Researched 2026-12-22, **verified from the merchant portal's own API guide and webhook page (S4)** · Our internal design: [polling-alternative.md](polling-alternative.md), [proposed-architecture.md](../../05-architecture/proposed-architecture.md) · Decision: [ADR-017](../../11-risk-and-decisions/architecture-decisions.md)

## Verification result: **VERIFIED (S4)**, except source IPs

Webhooks are not in S1 or S2, but the portal documents them. Earlier S3/S6 claims (Bearer token, `X-Signature` HMAC, `notification_type`, `delivery_charge`) are now confirmed.

## Registration

| Item | Value (S4) |
|---|---|
| Where | Portal → Tools → Webhook (`/user/webhook/add`); current value also shown on `/user/api` |
| Fields | **Callback URL** (https) and an optional **auth token** |
| Scope | **One callback URL per Steadfast account.** No event picker: every event goes to that URL |
| Test button | None seen |
| Registration API | None |

**Current state (2026-12-22):** the callback is `https://cyclone-mern2403.onrender.com/api/v1/order/webhook` and shows "No deliveries yet". That is **not** Velor's URL. Until the owner confirms who controls that host, treat it as a data leak risk: `consignment_update` carries customer addresses ([technical-risks.md R19](../../11-risk-and-decisions/technical-risks.md), [open-questions.md Q13](../../11-risk-and-decisions/open-questions.md)).

## Delivery contract (S4)

| Header | Value |
|---|---|
| `Authorization` | `Bearer <auth token>` |
| `X-Signature` | Hex HMAC-SHA256 of the **raw** request body, keyed with the auth token |
| `Idempotency-Key` | Same value on every retry of one event |
| `User-Agent` | `Steadfast-Webhook/1.0` |
| `Content-Type` | `application/json` |

| Behaviour | Value |
|---|---|
| Timeout | **5 s**; any 2xx counts as delivered |
| Retries | On 5xx or unreachable: at +30 s and +2 min (3 attempts in all) |
| 4xx | **Never retried** — so a 401 from us loses the event (polling recovers it) |
| Ordering | Not guaranteed; dedupe and order by `updated_at` |
| Source IPs | **Not published** — no IP allow-list possible |
| Timestamps | `updated_at` like `"2025-03-02 12:45:30"`, no zone → assume Asia/Dhaka |

## Events (`notification_type`)

| Event | When | Fields | Example in S4 |
|---|---|---|---|
| `delivery_status` | Delivery status changed | `consignment_id`, `invoice`, `cod_amount`, `status`, `delivery_charge`, `tracking_message`, `updated_at` | Yes |
| `tracking_update` | New tracking step | `consignment_id`, `invoice`, `tracking_message`, `updated_at` | Yes |
| `consignment_update` | Merchant changed a parcel in the portal (address, COD, …) | `event_id`, `consignment_id`, `invoice`, `tracking_id`, `changed[]`, `values{}`, `updated_at` | Yes |
| `return_list_accepted` | Merchant confirmed a return list | `return_list_id`, `status`, `item_count`, consignments | Words only |
| `payment_request` | A payout was requested | `payment_request_id`, `amount`, `method`, `status`, `note` | Words only |
| `cancel_request` | A cancellation was raised or decided | parcel keys, `cancel_request_id`, `reason_id`, `note`, `verify_status` | Words only |
| `return_request` | A return was raised | parcel keys, `return_request_id`, `reason`, `status` | Words only |
| `pickup_request` | A pickup was requested | `pickup_request_id`, `address_id`, `pickup_location`, `service_type`, `estimated_qty` | Words only |
| `user_update` | Account details changed | not documented | No |

Webhook `status` values (S4): `pending`, `delivered`, `partial_delivered`, `cancelled`, `unknown`. This is **coarser** than the API's 12 statuses — no `_approval_pending`, `hold`, `in_review` or `exceptional`.

### Examples (S4; customer values redacted)

```json
{"notification_type":"delivery_status","consignment_id":12345,"invoice":"INV-67890","cod_amount":1500.0,"status":"delivered","delivery_charge":100.0,"tracking_message":"Your package has been delivered successfully.","updated_at":"2025-03-02 12:45:30"}
```

```json
{"notification_type":"tracking_update","consignment_id":12345,"invoice":"INV-67890","tracking_message":"Package arrived at the sorting center.","updated_at":"2025-03-02 13:15:00"}
```

```json
{"notification_type":"consignment_update","event_id":"0b8f...","consignment_id":12345,"invoice":"INV-67890","tracking_id":"SFR...","changed":["cus_address"],"values":{"cus_address":"<redacted>"},"updated_at":"2025-03-02 13:20:00"}
```

## What our handler does with each event (application-side)

| Event | Action |
|---|---|
| `delivery_status` | Store `delivery_charge` on the shipment; record a `ShipmentEvent`; **enqueue an immediate poll** (the webhook status is coarse). Never set a final status from the webhook alone |
| `tracking_update` | Add a `ShipmentEvent` (`source: "webhook"`, text = `tracking_message`) |
| `consignment_update` | Record which fields changed; enqueue a poll. A `cod_amount` change raises a staff alert (COD differs from the order). Do **not** copy customer addresses into logs |
| `cancel_request` | Set the shipment's cancel-request flag (`cancel_request_id`, `reason_id`, `note`, `verify_status`); notify the seller to answer in the portal |
| `return_request` | Link `return_request_id` to the shipment; trigger the return-request sync |
| `payment_request` | Trigger the payouts sync |
| `return_list_accepted`, `pickup_request`, `user_update` | Store raw only (v1) |
| Anything else | Store raw as `unrecognised`; answer 200 |

## Our inbound contract (application-side)

| Item | Value |
|---|---|
| URL | `POST {API_PUBLIC_URL}/api/v1/hooks/steadfast/{tenant.webhookKey}` (existing, `getWebhookUrls`) |
| Auth | Bearer token constant-time compare **and** `X-Signature` HMAC-SHA256 verified over the raw body (`express.raw` on this route), keyed with the tenant's `webhookToken`. Both must pass. During token rotation also try `webhookTokenPrevious` |
| Missing `X-Signature` | Reject (401), as ADR-017 says. If Steadfast turns out not to sign, polling still delivers every status (ADR-005), and health shows "Webhook rejected: unsigned" so the operator sees it; revisit ADR-017 then, do not weaken the check silently |
| Body limit | 64 KB |
| Response | 200 `{"status":"success"}` after the raw event is stored — target < 1 s, hard limit well inside Steadfast's 5 s. Processing is async. 401 bad token/signature (not retried by Steadfast — fine, polling recovers). Never 5xx for unparseable content (store as `unrecognised`, 200). Return 5xx **only** if we could not store the event, so Steadfast retries |
| Dedupe key | `Idempotency-Key` header; fallback `sha256(raw body)`. Unique index per tenant |
| Ordering | Apply only if `updated_at` is newer than the shipment's `providerUpdatedAt`; never regress from a final bucket |
| Rate limit | 120 req/min per tenant webhook key |

## Actions before implementation

1. **Owner:** confirm who controls `cyclone-mern2403.onrender.com` (Q13). If not theirs, replace the callback URL and set a new auth token now.
2. When Velor goes live for a tenant, set the callback to that tenant's `/hooks/steadfast/<webhookKey>` URL and the auth token from our settings.
3. On the first controlled real parcel, capture real payloads for all events that fire, redact personal data, commit as fixtures. Confirm the HMAC encoding (hex) against a real request.
4. Ask Steadfast for source IP ranges and full examples for the six word-only events ([unverified-information.md](../unverified-information.md#webhooks)).
