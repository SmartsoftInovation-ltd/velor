# Pathao Sprint 4 — Webhook, sync, returns, money

> [Overview](sprint-overview.md) · Needs Steadfast Sprint 5 merged (webhook store, sync service, returns UI).

## Tasks

| Area | Task |
|---|---|
| Backend | New `handlePathaoHook` body ([webhooks](../04-api-guide/webhooks/README.md)); integration-secret header; content-hash dedupe; flag `pathaoWebhookV2` |
| Backend | Worker: event table, rank guard, money fields, `order.created` matching, `store.*` cache clear, deadline job for `awaitingWebhookUntil` |
| Backend | Safety-net polling with `nextPollDelay`; webhook health in `CourierIntegrationState` |
| Backend | Returns: return progress, "Receive returned stock" task |
| Frontend | Timeline reasons, fees (quote vs actual), return stages, banners |
| QA | Portal TEST button for all 24 events on a pilot tenant (live); out-of-order replay test |

## Acceptance

PFR-TR1–TR5, PFR-RT1–RT2, PFR-MN1; webhook p99 ack < 1 s under 50 req/s.
