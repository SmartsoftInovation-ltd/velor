# Sprint Overview (CarryBee)

> Phase 5 · Four sprints sized for the CarryBee **delta** (assumed 2 weeks each, for sizing only). Sprint names are prefixed **CB** to avoid confusion with the Steadfast sprints. Strategy: [development-strategy](../07-implementation-plan/development-strategy.md).

| Sprint | Theme | Main outcome | Depends on |
|---|---|---|---|
| [CB-0 (owner)](sprint-01.md#owner-actions-before-sprint-1) | Account readiness | Sandbox credentials shared safely, CarryBee questions sent, live business confirmed | - |
| [CB-1](sprint-01.md) | Foundation (pure code + sandbox contract) | Redaction fix, interface extension, client, mapper, normaliser, status table, webhook parser, fixtures; sandbox answers to CU7/8/10/11/13/19/20/22/28/29 | Plan approval, sandbox credentials |
| [CB-2](sprint-02.md) | Settings, stores, locations, single booking | Seller connects sandbox, creates a store, books one order with resolved location and weight | CB-1, **Steadfast Sprint 2** (Shipment core) |
| [CB-3](sprint-03.md) | Webhooks, sync, bulk | Webhook route with handshake and trigger-only mode, reread + polling, async bulk with correlation and deadline reconcile; signature method settled or trigger-only accepted | CB-2, **Steadfast Sprint 3** (queue/worker) |
| [CB-4](sprint-04.md) | Cancel, reverse pickup, exchange, money, rollout | Actions in the UI, fees and paid state, pilot sandbox → live, GA | CB-3, **Steadfast Sprint 4** (shipment UI shell) |

## Dependencies on the Steadfast track

| CarryBee needs | Built in | If Steadfast slips |
|---|---|---|
| Shipment, ShipmentEvent, CourierBatch, CourierApiLog, CourierIntegrationState models | Steadfast Sprint 2 | CB-2 builds the models itself from the [shared design](../05-architecture/database-design.md); Steadfast reuses them |
| ShipmentService (lock, transaction, reconcile) | Steadfast Sprint 2 | same |
| Courier queue, worker, socket bridge | Steadfast Sprint 3 | CB-3 builds them |
| Webhook raw body, CourierWebhookEvent, processing job | Steadfast Sprint 5 (deferred) | **CB-3 builds them in any case** |
| Polling scheduler with Redis lock | Steadfast Sprint 5 | CB-3 builds it |
| Shipments list, detail, Needs Attention, Returns UI | Steadfast Sprint 4-5 | CB-4 builds the minimum (list + detail) |

```mermaid
gantt
  dateFormat X
  axisFormat %s
  section Steadfast (shared)
  SF-2 models + booking   :s2, 0, 1
  SF-3 queue/worker/UI    :s3, 1, 2
  SF-4 lists/bulk         :s4, 2, 3
  section CarryBee
  CB-1 pure + sandbox     :c1, 0, 1
  CB-2 settings/stores/book :c2, 1, 2
  CB-3 webhooks/sync/bulk :c3, 2, 3
  CB-4 actions/money/rollout :c4, 3, 4
```

(Units are sprint slots, not dates.)

## Critical path

Sandbox credentials → CU13 (E10 by `merchant_order_id`) answered in CB-1 → reconcile design confirmed → CB-2 booking. In parallel: store approval in live (unknown duration, CU15) → pilot. The signature method (CU1) is **not** on the critical path: trigger-only mode is safe for GA.

## Team assumption (sizing only)

1 backend (CB-1, CB-2), 2 backend (CB-3), 1 frontend (CB-2 to CB-4), QA part-time with sandbox access.
