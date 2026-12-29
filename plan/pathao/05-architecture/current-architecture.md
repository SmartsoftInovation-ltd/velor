# Current Architecture (Pathao, as-is)

> Phase 3 · Back to [README](../README.md). Evidence and defects: [existing-courier-analysis.md](../01-project-discovery/existing-courier-analysis.md).

```mermaid
flowchart LR
  CT[CourierTable.tsx localStorage merchantId] -->|POST /courier/pathao-create-order| CC[courier.controller]
  CC -->|getCourierConfig pathao| CFG[(TenantSettings.pathao)]
  CC --> PCO[PathaoCourier]
  PCO --> PAU[PathaoAuth]
  PAU --> TS[(Redis t:tenant:courier:pathao:token)]
  PCO -->|axios, no timeout| PA[[Pathao API]]
  PCO -->|orderStatus COURIER_Pending → save fails| ORD[(Order)]
  PA -->|webhook| HK[POST /hooks/pathao/:webhookKey]
  HK --> PCO
  PCO -.->|reads body.order_status: never present| ORD
  LK[/courier/cities, zone, areas/] --> CZ[courierCityZone] --> PA
```

| Aspect | Today |
|---|---|
| Booking | Synchronous, no idempotency, consignment lost on save (D3) |
| Bulk | Sequential loop of singles inside the HTTP request |
| Status | Webhook accepted but a no-op (D2); no polling |
| Tokens | Redis per tenant, not per credential (D4); refresh failure permanent (D6) |
| Secrets | Bearer token logged (D1); sandbox login in source (D9) |
| Settings | Platform Console only; free-form base URL (D10) |
