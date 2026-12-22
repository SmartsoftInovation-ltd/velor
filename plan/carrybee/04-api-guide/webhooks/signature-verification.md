# Webhook Signature Verification

> [Webhooks](README.md) · Decision: [CRB-008](../../11-risk-and-decisions/architecture-decisions.md). Risk: [CR-01](../../11-risk-and-decisions/technical-risks.md).

## What we know [S4]

- CarryBee sends `X-Carrybee-Webhook-Signature` on each event, described only as "your webhook signature".
- The Add Webhook form has a **secret** field.
- How the signature is computed is **not documented** (CU1).

Plausible schemes, none confirmed: (a) the header simply equals the secret (as Pathao's `X-PATHAO-Signature`); (b) hex HMAC-SHA256 of the raw body keyed by the secret (as Steadfast's `X-Signature`); (c) base64 of the same; (d) an HMAC over timestamp + body.

## Layers that do not depend on the method [APP]

1. **Unguessable URL.** `tenant.webhookKey` in the path; an unknown key answers 404 (existing middleware).
2. **Tenant scoping.** A shipment is only looked up inside the tenant the key resolves to, and the event's `store_id` must equal the shipment's store.
3. **Trigger-only processing while unverified.** The event never sets a status, money field or bulk result on its own; it only schedules an E10 re-read with **our** credentials. A forged event can at most cause one extra read per consignment per 60 s (debounce).
4. **Size and rate limits.** 64 KB body; 600 events per minute per tenant key (express-rate-limit, Redis store), excess → 429.

With these, an attacker who learns a webhook URL cannot change a shipment, mark COD paid, or fail a bulk item.

## The verification modes [APP]

Setting `webhookSignatureMode` (platform-only, enum):

| Mode | Check | Use |
|---|---|---|
| `unknown` (default) | none; every event is `unverified` | until a mode is proven |
| `equals_secret` | constant-time compare of the header with `webhookSecret` | if (a) is proven |
| `hmac_sha256_hex` | `timingSafeEqual(header, hex(HMAC_SHA256(secret, rawBody)))` | if (b) |
| `hmac_sha256_base64` | same, base64 | if (c) |

A mode is set only by evidence, never guessed in production:

- **Learning (sandbox only).** While the tenant is in `sandbox` and the mode is `unknown`, the handler computes all three candidates for each event and records which (if any) matched in `CourierWebhookEvent.signatureProbe` (a boolean per candidate; never the secret or the header value). After **3 consecutive events** match the **same** candidate and **none** match another, the platform operator (not the seller) can promote that mode in the platform console. Promotion is global for the provider (`COURIER_CARRYBEE_SIGNATURE_MODE` env default) once confirmed on two tenants or by CarryBee in writing.
- **No match.** If no candidate matches, the mode stays `unknown` and a ticket goes to CarryBee (scheme (d) or other).

In a known mode: match → `verified`; mismatch → `failed`, 401, alert after 5 failures in an hour (possible secret mismatch after a rotation).

## Secret rotation

"Generate new secret" in Courier Settings creates a new value, shows it once, and keeps the old one as `webhookSecretPrevious` for 48 h (both are tried in a known mode). The seller must paste the new value into the CarryBee form.

## How Sprint 1 settles the method

1. Sandbox webhook pointing to a capture URL on our staging API (`/hooks/carrybee/<staging key>`), with a known test secret.
2. Book one order and cancel it; capture at least 3 events (raw bytes + headers) in `CourierWebhookEvent`.
3. Run the three candidates offline against the capture; record the result in [unverified-information](../unverified-information.md) (CU1) and in [CRB-008](../../11-risk-and-decisions/architecture-decisions.md).
4. If none matches, keep trigger-only mode for GA; it is safe, only slower (one E10 per event).
