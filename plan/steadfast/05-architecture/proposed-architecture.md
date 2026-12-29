# Proposed Architecture (to-be)

> Phase 3 · Decisions recorded in [architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md). All diagrams: [diagrams/README.md](diagrams/README.md).

## 1. Principles

1. **Shipment is a first-class, tenant-scoped entity**; `Order.courier` becomes a denormalised summary for existing readers (ADR-001).
2. **Provider interface** — the shipment service talks to `CourierProvider`; Steadfast is the first implementation; Pathao can move later without touching the service (ADR-002).
3. **Mongo is the source of truth, Redis is only a work queue** — every job can be rebuilt from Mongo.
4. **Idempotent by invoice** — one active shipment per order, the same invoice on every retry, reconcile before re-sending (ADR-003).
5. **Polling is the source of truth for status; webhooks are accelerators** (ADR-005). Webhooks are verified (Bearer token + HMAC-SHA256 `X-Signature`), deduped by `Idempotency-Key`, and acknowledged within 5 s (ADR-017); polling relaxes for tenants whose webhooks are healthy.
6. **Only confirmed statuses count**: `_approval_pending` statuses never change the order or settle money (ADR-016).
7. **No new dependencies**; follow existing conventions ([codebase-conventions.md](../01-project-discovery/codebase-conventions.md)).
8. **Secrets never leave the settings service** except into the HTTP client's headers.

## 2. High-level view

```mermaid
flowchart TB
  subgraph Dash[Dashboard]
    UI1[Courier Settings]
    UI2[Ready to ship / Shipments / Detail]
    UI3[Bulk job progress]
    UI4[Returns / Payouts / Logs / Analytics]
  end
  subgraph API[API process]
    R1[/courier-settings/*/]
    R2[/shipments/*/]
    R3[/hooks/steadfast/:webhookKey/]
    SVC[ShipmentService]
    SYNC[ShipmentSyncService]
    PROV[CourierProvider registry]
    SFP[SteadfastProvider + SteadfastClient]
    SUB[courier-events subscriber → Socket.IO]
    CRON[node-cron: poll scheduler, nightly jobs]
  end
  subgraph W[Worker process: npm run worker:courier]
    WK[courier.worker.js\nbook-bulk-chunk · reconcile · sync · tracking · returns · payouts]
  end
  M[(MongoDB\nShipment · ShipmentEvent · CourierBatch\nCourierApiLog · CourierWebhookEvent\nCourierPayout · CourierIntegrationState\nOrder · TenantSettings)]
  RQ[(Redis\nBullMQ courier queue\nrate-limit buckets\npub/sub courier-events)]
  SF[(Steadfast API)]

  UI1 --> R1
  UI2 --> R2
  UI3 --> R2
  UI4 --> R2
  R1 --> PROV
  R2 --> SVC
  SVC --> PROV --> SFP --> SF
  SVC --> M
  SVC --> RQ
  CRON --> RQ
  RQ --> WK
  WK --> SVC
  WK --> SYNC --> SFP
  SYNC --> M
  SF -. webhook .-> R3 --> M
  R3 --> RQ
  WK -->|publish| RQ
  RQ -->|subscribe| SUB --> Dash
```

## 3. Layers and responsibilities

| Layer | Component | Responsibility | Must not |
|---|---|---|---|
| Route | `routes/api/shipment.api.js`, `courierSettings.api.js`, existing `hooks.api.js` | Auth, permission, Joi validation | Contain logic |
| Controller | `shipment.controller.js`, `courierSettings.controller.js`, `courierHook` handler | Parse request, call service, shape response | Call Steadfast directly |
| Application service | `ShipmentService` | Eligibility, locking, booking orchestration, order summary update, audit, events | Know HTTP details of Steadfast |
| Sync service | `ShipmentSyncService` | Apply status from webhook/poll/tracking, dedupe, order status mapping, next poll time | Book parcels |
| Return / payout services | `CourierReturnService`, `CourierPayoutService` | Return requests, stock-in confirmation, payouts sync | — |
| Provider | `CourierProvider` interface → `SteadfastProvider` | Map our domain ↔ Steadfast payloads/statuses | Touch Mongo |
| Client | `SteadfastClient` | HTTP, timeouts, rate-limit, retries for reads, redaction, API log | Business rules |
| Queue | `queues/courier.queue.js` | Job types, options, tenant stamping | — |
| Worker | `workers/courier.worker.js` | Run jobs in tenant context | Run in API process |
| Cron | `jobs/courierPollScheduler.job.js`, `jobs/courierNightly.job.js` | Enqueue due work per tenant | Call Steadfast |
| Realtime | `courierEvents.js` (Redis publish) + subscriber in API | Bridge worker → Socket.IO (no adapter exists) | — |
| Settings | existing `steadfast` section (+ new fields) | Config + secrets | — |

Details: [backend-design.md](backend-design.md).

## 4. Shipment state machine (ours)

```mermaid
stateDiagram-v2
  [*] --> booking: lock acquired
  booking --> booked: SF 200
  booking --> failed: local validation / 400 errors / 422 / 401 / 403
  booking --> unknown_booking: timeout / 5xx / duplicate invoice / SERVICE_AVAILABILITY_UNAVAILABLE
  unknown_booking --> booked: reconcile found consignment
  unknown_booking --> booking: reconcile: not at SF → retry same invoice
  unknown_booking --> failed: retries exhausted
  failed --> booking: staff retry
  booked --> in_transit
  booked --> cancelled
  in_transit --> on_hold
  on_hold --> in_transit
  in_transit --> awaiting_approval
  awaiting_approval --> delivered
  awaiting_approval --> partially_delivered
  awaiting_approval --> cancelled
  in_transit --> exception
  awaiting_approval --> exception
  exception --> in_transit
  exception --> delivered
  exception --> cancelled
  delivered --> [*]
  partially_delivered --> [*]
  cancelled --> [*]
```

`awaiting_approval` covers Steadfast's delivered / partial / cancelled `_approval_pending` statuses: not final, no order-status change, no settlement (ADR-016). `exception` = Steadfast `exceptional`, `unknown` or `unknown_approval_pending`.

`cancel_requested` (ours), `cancelRequest` (raised by the recipient or hub at Steadfast), `returnRequest` (our recall, ADR-015) and `returnProgress` (`*_return_proccessing → *_rider_assigned → *_received` after `cancelled` / `partially_delivered`) are **flags** on the shipment, not states, because Steadfast drives the real state. Mapping from Steadfast statuses: [status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md).

| Steadfast status | Our status |
|---|---|
| `in_review` | `booked` |
| `pending` | `in_transit` |
| `hold` | `on_hold` |
| `delivered_approval_pending`, `partial_delivered_approval_pending`, `cancelled_approval_pending` | `awaiting_approval` |
| `delivered` | `delivered` |
| `partial_delivered` | `partially_delivered` |
| `cancelled` | `cancelled` |
| `exceptional`, `unknown`, `unknown_approval_pending` | `exception` (Needs attention; also not final) |
| anything else | unchanged; event `unrecognised` stored, alert |

## 5. Key flows

- Single booking (synchronous, with async recovery): [data-flow.md §1](data-flow.md#1-single-booking)
- Bulk booking (async): [data-flow.md §2](data-flow.md#2-bulk-booking)
- Webhook: [data-flow.md §3](data-flow.md#3-webhook)
- Polling: [data-flow.md §4](data-flow.md#4-polling)
- Retry and errors: [data-flow.md §5](data-flow.md#5-retry-and-error-handling)

## 6. Idempotency summary

| Layer | Mechanism |
|---|---|
| UI | Button disabled while pending; mutation key per order |
| API | `Idempotency-Key` header optional; primary guard is the DB |
| DB | Unique partial index `(tenantId, order)` where `active: true` on `Shipment`; unique `(tenantId, provider, invoice)` |
| Steadfast | `invoice` unique per merchant account |
| Queue | `jobId` = deterministic (`book:<shipmentId>`, `sync:<shipmentId>:<slot>`) |
| Events | `ShipmentEvent` unique `(tenantId, shipment, dedupeKey)`; `CourierWebhookEvent` unique `(tenantId, dedupeKey)`, where `dedupeKey` = Steadfast's `Idempotency-Key` header (same on its retries), else a hash of the raw body |

## 7. Transactions

Booking success writes `Shipment` (booked) + `ShipmentEvent` + `Order.courier`/`orderStatus` in one Mongo transaction (replica set is already required — provisioning uses transactions). If the transaction fails **after** Steadfast succeeded, the shipment stays `booking` with the SF response stored in `CourierApiLog`; the reconcile job finishes it (this is exactly the BUG-073 situation, now recoverable).

## 8. Order status integration

Uses the existing `updateOrder` stock rules by extracting them into an `orderStatus.service.js` (`changeOrderStatus(order, next, {actor, reason})`) used by both the controller and courier sync — no duplicated stock logic. Auto mapping only when the tenant enables it. See ADR-007.

## 9. Provider capabilities

Couriers differ in what their APIs can do ([other-couriers-comparison.md](../04-api-guide/other-couriers-comparison.md)). The service never branches on the provider name; it asks `provider.capabilities()` and hides or adapts features:

| Flag | Steadfast | Used for |
|---|---|---|
| `cancel` | `false` | Cancel button calls the API or shows portal instructions |
| `sandbox` | `false` | Test-mode switch in settings |
| `bulk` | `"sync"` (results in the response, ≤ 500) | `"async"` providers (CarryBee) finish batch items from webhooks; `"none"` books one by one |
| `bulkMax` | 500 | Chunking |
| `returnRequest` | `"recall"` (undelivered only) | When "Recall parcel" is offered |
| `chargeQuote` | `false` | Showing a delivery-charge estimate before booking |
| `balance`, `payouts` | `true` | Money screens |
| `webhookAuth` | `"hmac"` (Bearer + `X-Signature`) | Hook verification strategy (`sharedSecret`, `urlToken`, `signatureUnknown` for others) |
| `weightUnit` | none (not sent) | kg/gram conversion for others |

Pathao stays on its current code in this project; the flags only keep the interface from hard-coding Steadfast's shape.
