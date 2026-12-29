# Proposed Architecture (Pathao)

> Phase 3 · Back to [README](../README.md). The shared target architecture (layers, Shipment state machine, idempotency, transactions, order-status service): [../../steadfast/05-architecture/proposed-architecture.md](../../steadfast/05-architecture/proposed-architecture.md).

## 1. Principles (Pathao additions)

1. Pathao is just another provider: no service branches on its name ([PTH-001](../11-risk-and-decisions/architecture-decisions.md)).
2. Uncertain is not failed: without a lookup by our id, an uncertain booking waits for proof, never for a retry ([PTH-004](../11-risk-and-decisions/architecture-decisions.md)).
3. Webhook first, poll second ([PTH-007](../11-risk-and-decisions/architecture-decisions.md)).
4. Secrets include a portal password: nothing Pathao-related is ever logged except the one-line call log.

## 2. High-level view

```mermaid
flowchart LR
  subgraph Dashboard
    S[Courier Settings: Pathao card]
    R[Ready to Ship / Book modal: store, city/zone/area, weight, quote]
    L[Shipments, Needs attention, Returns]
  end
  subgraph API process
    CS[courierSettings.controller]
    SH[shipment routes]
    LOC[courier-locations routes]
    WH[POST /hooks/pathao/:webhookKey]
  end
  subgraph Shared services
    SVC[ShipmentService]
    SYNC[ShipmentSyncService]
  end
  subgraph Pathao provider
    PP[pathaoProvider]
    TM[pathaoTokenManager]
    PC[pathaoClient]
    PM[pathaoMapper / pathaoStatus / pathaoWebhook / pathaoLocations]
  end
  Q[(BullMQ courier queue)]
  W[worker:courier]
  M[(Mongo: Shipment, ShipmentEvent, CourierWebhookEvent ...)]
  RD[(Redis: tokens, locks, caches, pauses)]
  PA[[Pathao API]]
  S --> CS --> PP
  R --> SH --> SVC --> PP
  R --> LOC --> PP
  WH --> M
  WH --> Q --> W --> SYNC --> PP
  PP --> PM
  PP --> PC --> TM --> RD
  PC --> PA
  PA -- 24 webhook events --> WH
  SVC --> M
  SYNC --> M
```

## 3. Shipment states for Pathao

The shared state machine is unchanged. Pathao reaches: `booking → booked | failed | unknown_booking`; `unknown_booking → booked` (webhook or staff "Found it") or `→ booking` (staff "Not in Pathao"); then `booked → in_transit ⇄ on_hold → delivered | partially_delivered | cancelled`, `booked → exception → in_transit`, `booked → cancelled` (pickup cancelled). `awaiting_approval` is unused. Event table: [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md).

## 4. Key flows

[data-flow.md](data-flow.md): single booking, uncertain resolution, bulk (single mode and endpoint mode), webhook, safety-net polling, token refresh.

## 5. Capabilities used by the UI

| Flag | Pathao | UI effect |
|---|---|---|
| `sandbox` | true | Environment select on the settings card; "SANDBOX" badge on shipments |
| `stores` | true | Store picker in settings and in the Book modal |
| `locations` | true | City/zone/area pickers in the Book modal |
| `chargeQuote` | true | Live quote in the Book modal |
| `weightUnit` | `kg` | Weight input (0.5–10) |
| `bulk` | `queued` | Bulk runs in background with progress |
| `statusSource` | `webhook` | Webhook health on the settings card is a primary indicator |
| `cancel`, `returnRequest`, `balance`, `payouts` | false / none | Hidden; portal links instead |
