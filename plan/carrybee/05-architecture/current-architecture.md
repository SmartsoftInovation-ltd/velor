# Current Architecture (for CarryBee)

> Phase 3 · Full picture: [Steadfast current architecture](../../steadfast/05-architecture/current-architecture.md). State of the courier code on 2026-12-22:

```mermaid
flowchart LR
  subgraph Built["Built (Steadfast Sprints 0-1)"]
    REG[providers/index.js registry] --> CP[CourierProvider contract]
    CP --> SFP[steadfast provider: client, mapper, response, status]
    SFP --> LOG[courierLog] & PAUSE[courierPauseStore] & RL[courierRateLimiter stub]
    SET[courierSettings.controller + /courier/settings/:courier] --> TS[(TenantSettings.steadfast)]
  end
  subgraph Legacy["Legacy (still live)"]
    SFC[SteadFastCourier.js] --> ORD[(Order.courier)]
    PC[PathaoCourier.js] --> ORD
    HOOK[/hooks/steadfast, /hooks/pathao/] --> SFC & PC
  end
  subgraph Planned["Planned (Steadfast Sprints 2-6, not built)"]
    SH[(Shipment, ShipmentEvent, CourierBatch, logs)]
    Q[courier queue + worker]
    WH[webhook store + process]
  end
```

Nothing for CarryBee exists ([existing-courier-analysis](../01-project-discovery/existing-courier-analysis.md)).
