# Current Architecture (as-is)

> Phase 3 · Evidence in [existing-courier-analysis.md](../01-project-discovery/existing-courier-analysis.md). This page is the "before" picture.

```mermaid
flowchart TB
  subgraph Dashboard[dashbaord/ React]
    CT[CourierTable.tsx\nper-row send, localStorage merchantId]
    CF[CourierForm / CourierUpdate / MerchantTable\nlegacy credentials, shows secrets]
    OV[OrderView.tsx\ncourier name / tracking / status]
    PC[Platform Console\nIntegrationGrid steadfast section]
  end
  subgraph API[backend/ Express, one process]
    CR[/courier/steadfast-create-order\n/courier/steadfast-bulk-create-orders/]
    MR[/merchant/* CRUD/]
    HK[/hooks/steadfast/:webhookKey/]
    PS[/platform/tenants/:id/settings/couriers/steadfast/]
    CC[courier.controller.js]
    SF[SteadFastCourier.js\naxios, no timeout, logs headers]
    ST[settings.service + TenantSettings]
  end
  DB[(MongoDB\nOrder.courier subdoc\nMerchant\nTenantSettings)]
  EXT[(Steadfast API\nportal.packzy.com/api/v1)]

  CT --> CR --> CC --> SF --> EXT
  SF -->|save fails: BUG-073| DB
  CF --> MR --> DB
  PC --> PS --> ST --> DB
  CC --> ST
  EXT -.webhook.-> HK --> CC --> SF
  OV --> DB
```

## Characteristics

| Aspect | Today |
|---|---|
| Booking | Synchronous inside the HTTP request; bulk = `Promise.all` of singles |
| Persistence | Only `Order.courier` (name, trackingId, status, rawResponse); no shipment entity, no history |
| Idempotency | None; retry after BUG-073 books twice |
| Status sync | Webhook only; matched by unindexed `invoiceId`; never moves `orderStatus` |
| Queue / cron | None for couriers |
| Credentials | TenantSettings (platform only) + dead legacy Merchant store |
| Observability | `console.log` of full axios response (leaks headers) |
| Tests | One `test.failing` pinning BUG-073; webhook auth and tenant isolation covered |
| UI | Legacy blue style; no bulk, no timeline, no settings for sellers |

## What stays

TenantSettings + settings service, `/hooks/:provider/:webhookKey` routing with `resolveWebhookTenant`, `getWebhookUrls`, settings tester, `IntegrationForm`, `FeatureGate`, `Order.courier` (as summary), Pathao stack.
