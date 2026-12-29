# Polling (safety net)

> [Webhook](README.md) · Decision [PTH-007](../../11-risk-and-decisions/architecture-decisions.md). The Steadfast design polls as the source of truth ([../../../steadfast/04-api-guide/webhooks/polling-alternative.md](../../../steadfast/04-api-guide/webhooks/polling-alternative.md)). Pathao cannot: order info gives one slug and only `Pending` is documented (U1), and there is no history. So for Pathao the **webhook is the truth and polling only catches gaps**.

| Rule | Value |
|---|---|
| Who is polled | Active Pathao shipments (`bucket` not `final`/`returned`, or `awaitsReturn`) whose `sync.lastWebhookAt` (or `createdAt`) is older than `PATHAO_POLL_STALE_HOURS` (12 h) |
| How often | Every 6 h per shipment (`sync.nextPollAt`); every 2 h while the tenant's webhook health is red |
| Call | `GET /orders/{consignment_id}/info` |
| Effect | Recognised slug with a higher rank → apply. Unknown slug → no status change, record `providerStatus` text and event `unrecognised`. `invoice_id` non-null → `payment.invoiceId` |
| Budget | ≤ 200 shipments per tenant per run (shared `COURIER_POLL_BATCH_PER_TENANT`), 60 req/min per credential hash |
| Stop | Same as Steadfast: `delivered`/`returned` + 7 days, or 45 days in any state (then flag `stale`). `pickup-cancelled` stops at once |
| Not polled | `booking` and `unknown_booking` (there is no consignment id to ask about) |

Scheduler: the shared node-cron job (Redis lock, ADR-013 of the Steadfast plan) selects due shipments per provider and enqueues `sync:<shipmentId>:<slot>` jobs; Pathao's provider supplies `nextPollDelay(shipment, health)`.
