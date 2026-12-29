# Polling Synchronisation (application-side design)

> [Webhooks](README.md) · **Everything on this page is our proposal, not a Steadfast rule.**

## Why

Webhooks are official now ([README](README.md)), but polling still makes status correct when a webhook is lost (we answer 4xx, or all 3 attempts fail inside 2.5 min), when the merchant never sets the callback (or points it elsewhere — as today), and because the webhook `status` is coarser than the API's. Polling remains the source of truth ([ADR-005](../../11-risk-and-decisions/architecture-decisions.md), amended by [ADR-017](../../11-risk-and-decisions/architecture-decisions.md)).

## Schedule

| Shipment bucket | Poll interval | Why |
|---|---|---|
| `booking` stuck > 2 min / `unknown_booking` | 1 min (reconcile job, max 10 tries) | Recover lost bookings fast |
| `booked` (`in_review`) | 30 min | Changes once or twice a day |
| `in_transit` / `on_hold` | 60 min | Most deliveries take 1–3 days |
| `awaiting_approval` | 3 h | Waiting on Steadfast admin |
| `final` `cancelled` / `partial_delivered` | 6 h via `status_with_return_status_by_cid` | Until `*_return_received` |
| `returning` | 6 h via `status_with_return_status_by_cid` | Until received |
| `delivered` / `returned` (< 7 days old) | 12 h | Late corrections |
| `exception` / `needs_attention` | 6 h | Human is involved |
| Any `delivery_status` / `consignment_update` webhook | poll **now** (≥ 60 s after the last poll) | Webhook status is coarse; get the exact one |
| Tenant whose webhooks are healthy (signed events received in the last 24 h) | multiply the intervals above by 3 | Webhooks carry the freshness; polling only backstops |
| Older than 45 days, or `delivered`/`returned` > 7 days | stop | Cost |

Never poll one shipment more often than every 60 s: Steadfast caches status for 60 s (S4).

Each shipment stores `nextPollAt`; the scheduler only picks due rows (indexed query), so cost grows with active parcels, not history.

## Components

```mermaid
flowchart LR
  CRON[node-cron every 5 min\nsteadfastPollScheduler.job.js] -->|runAsPlatform: find tenants with enabled steadfast| T{for each tenant}
  T -->|runForTenant: shipments where nextPollAt<=now, limit 200| Q[(BullMQ courier-sync queue)]
  Q --> W[courier.worker.js\ntenantJob(processSyncJob)]
  W -->|GET status_by_cid| SF[(Steadfast API)]
  W --> S[ShipmentService.applyStatus]
  S --> DB[(Shipment + ShipmentEvent + Order)]
  S --> IO[socket emit via API process\nor Redis pub/sub]
```

- One job per shipment, `jobId = sync:<shipmentId>:<nextPollAt epoch>` → BullMQ ignores duplicates if the scheduler runs twice.
- Concurrency 5 per worker; a Redis token bucket keeps each API key under 800 req/min.
- 401/403 → stop the tenant (`authStatus=failed` / `restricted`), no more jobs until settings change.
- 429 not explained by our own rate → treat as the S4 lock-out: pause the tenant **60 min** (Redis key). Otherwise delay that tenant's jobs by 60 s × attempt.
- `SERVICE_TEMPORARILY_SUSPENDED` → pause booking jobs for the provider; reads continue.
- 5xx/timeout → BullMQ retry, attempts 3, exponential 30 s.

## Duplicate prevention

`applyStatus(shipment, {status, at, source})` writes a `ShipmentEvent` only when `status !== shipment.providerStatus`. Webhook events are deduplicated first by `Idempotency-Key`. A unique index on `(tenantId, shipmentId, dedupeKey)` makes concurrent webhook + poll writes collapse to one row. The shipment update is a conditional `findOneAndUpdate({_id, providerStatus: previous})` (optimistic concurrency).

## Recovery

- Worker crash: BullMQ re-delivers stalled jobs.
- Redis loss: the scheduler rebuilds jobs from `nextPollAt` in Mongo on its next run — Mongo is the source of truth, Redis only a work queue.
- Long Steadfast outage: shipments keep their `nextPollAt` pushed back; an alert fires if a tenant has had zero successful calls for 2 h while having active shipments.

## Load estimate (fictional example)

200 tenants × 150 active parcels = 30 000 parcels. Average interval ≈ 60 min → 500 calls/min overall, spread across 200 different API keys (≈ 2.5 calls/min per key). Far below the per-key 1000/min limit.
