# Current Architecture (as-is, RedX view)

> Phase 3 · Full as-is picture: Steadfast [current-architecture](../../steadfast/05-architecture/current-architecture.md). Audit: [existing-courier-analysis](../01-project-discovery/existing-courier-analysis.md).

```mermaid
flowchart LR
  subgraph Dash[Dashboard]
    CT[CourierTable: option 'redx'] -->|POST /courier/redx-create-order| X((404: no route))
    CF[CourierForm: 'RedX'] -->|POST /merchant/create-merchant| MER[(Merchant doc, never read)]
    SS[SteadfastSettings card]
  end
  subgraph API[Backend]
    CSC[courierSettings.controller COURIERS = steadfast] --> TS[(TenantSettings)]
    REG[providers/index.js BUILT_IN = steadfast]
    HK[/hooks/:provider/:webhookKey: sslcommerz, pathao, steadfast/]
  end
  SS --> CSC
```

State on 2026-12-22: no RedX client, settings section, hook route, tester or model field. The shared provider framework is in place (interface, registry, Steadfast provider, log/pause/limiter helpers); the Shipment entity, worker and sync are not built yet.
