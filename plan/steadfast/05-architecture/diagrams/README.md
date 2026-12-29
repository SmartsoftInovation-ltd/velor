# Diagram Index

> Phase 3 · Every required diagram, where it lives. Mermaid renders on GitHub/GitLab and in most Markdown viewers.

| # | Diagram | Location |
|---|---|---|
| 1 | High-level system architecture | [proposed-architecture.md §2](../proposed-architecture.md#2-high-level-view) |
| 2 | Order-to-shipment workflow | [business-workflows.md W2](../../02-requirements/business-workflows.md#w2--order-to-delivery-happy-path) |
| 3 | Frontend-to-backend communication | [data-flow.md §6](../data-flow.md#6-frontend--backend) |
| 4 | Backend-to-Steadfast communication | below (§A) |
| 5 | Shipment creation sequence | [data-flow.md §1](../data-flow.md#1-single-booking), [§2 bulk](../data-flow.md#2-bulk-booking) |
| 6 | Webhook processing sequence | [data-flow.md §3](../data-flow.md#3-webhook) |
| 7 | Polling synchronisation | [data-flow.md §4](../data-flow.md#4-polling), [polling-alternative.md](../../04-api-guide/webhooks/polling-alternative.md) |
| 8 | Background worker architecture | below (§B) |
| 9 | Retry and error handling | [data-flow.md §5](../data-flow.md#5-retry-and-error-handling) |
| — | ER diagram | [database-design.md §2](../database-design.md#2-er-diagram) |
| — | Shipment state machine | [proposed-architecture.md §4](../proposed-architecture.md#4-shipment-state-machine-ours) |
| — | Steadfast status flow (official status list from the portal guide; transition order inferred) | [status-lifecycle.md](../../04-api-guide/business-rules/status-lifecycle.md) |
| — | Current (as-is) architecture | [current-architecture.md](../current-architecture.md) |

## A. Backend → Steadfast

```mermaid
flowchart LR
  S[ShipmentService / SyncService] --> PR[SteadfastProvider\nmap + validate]
  PR --> CL[SteadfastClient]
  CL --> ST{Paused: auth failed / restricted /\n429 lock-out / provider suspended?}
  ST -->|yes| FF[fail fast with the matching code]
  ST -->|no| RL[Redis token bucket\nper API-key hash ≤800/min]
  RL --> AX[axios\nApi-Key · Secret-Key\ntimeouts]
  AX --> SF[(portal.packzy.com/api/v1)]
  SF --> NM[normalise envelope]
  NM --> LOG[CourierApiLog redacted]
  NM --> STT[CourierIntegrationState]
  NM --> PR
```

## B. Background workers

```mermaid
flowchart TB
  subgraph APIProc[API process ×N replicas]
    CRON[node-cron\npoll */5 · nightly 02:30 · health */15\nRedis lock per job]
    HOOK[webhook route]
    SVC[ShipmentService bookOne / startBulk]
    SUB[Redis SUB courier-events → emitToTenant]
  end
  subgraph Redis
    BQ[(BullMQ 'courier'\nprefix bull-NODE_ENV)]
    PS[(pub/sub courier-events)]
    TB[(token buckets)]
  end
  subgraph WorkerProc[worker:courier ×M]
    W[Worker concurrency 5\ntenantJob]
    J1[bulk-chunk]
    J2[reconcile]
    J3[sync]
    J4[tracking]
    J5[webhook]
    J6[returns-sync / payouts-sync]
  end
  CRON --> BQ
  HOOK --> BQ
  SVC --> BQ
  BQ --> W
  W --> J1 & J2 & J3 & J4 & J5 & J6
  W --> PS --> SUB
  W --> TB
```
