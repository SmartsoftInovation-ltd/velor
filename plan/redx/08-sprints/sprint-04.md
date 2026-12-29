# Sprint 04 — Webhook, polling, go-live

> Waits for Steadfast Sprint 05 (sync scheduler, CourierWebhookEvent, webhook pipeline). FRs: FR-RX-30–35, 50–53. Decision: RDX-007.

## Backend

1. **First:** morgan redaction for `/hooks/*` query strings + test; DevOps confirms proxy logs (security-design W4/W5).
2. Webhook token generate/rotate endpoint; `getWebhookUrls().redx` without token.
3. `POST /hooks/redx/:webhookKey` → token check → store (dedupe) → 200 → `sync:` job.
4. RedX polling cadence; relaxed with healthy webhooks; stop rules.
5. Rejected-call counter + platform alert (W10).

## Frontend

Webhook URL panel (generate/rotate dialog, last received, rejected count); token expiry banner.

## Go-live (pilot)

Gates: live token issued and saved; profile complete; `COURIER_REDX_WEIGHT_VERIFIED=true`; sandbox gate passed; morgan redaction live; callback URL saved in RedX for the pilot tenant. Pilot 1–2 tenants for 2 weeks: watch unrecognised statuses, 429s, unknown bookings, quote-vs-charge differences. Then GA via the shared flag.

## Acceptance

Webhook tests (bad/good/previous/expired-grace tokens, dedupe, one sync job per burst); access-log test has no token; pilot metrics meet the PRD success measures.
