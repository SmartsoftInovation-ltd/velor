# Folder Structure Proposal

> Phase 5 · New (＋), changed (～), removed later (－). Follows existing naming ([codebase-conventions.md](../01-project-discovery/codebase-conventions.md)).

## Backend

```
backend/
├── docs/openapi.yaml                                  ～ add courier routes
├── package.json                                       ～ "worker:courier", add to worker:all
├── index.js                                           ～ schedule courier cron jobs, start courier-events subscriber
└── src/
    ├── controller/
    │   ├── shipment.controller.js                     ＋
    │   ├── courierSettings.controller.js              ＋
    │   ├── courierFinance.controller.js               ＋
    │   ├── courierHook.controller.js                  ＋ (Steadfast handler; Pathao handler stays in courier.controller.js)
    │   ├── courier.controller.js                      ～ Steadfast handlers → proxies, later removed
    │   ├── marchant.controller.js                     － (Sprint 6)
    │   └── curierReturn.controller.js                 － (Sprint 6)
    ├── routes/api/
    │   ├── shipment.api.js                            ＋  mount /shipments
    │   ├── courierSettings.api.js                     ＋  mount /courier-settings
    │   ├── courierFinance.api.js                      ＋  mount /courier-finance
    │   ├── hooks.api.js                               ～  steadfast → courierHook.controller
    │   ├── courier.api.js                             ～  steadfast routes proxied then removed
    │   ├── merchant.api.js, courierReturn.api.js      －
    │   └── ../platform/tenant.api.js                  ～  courier health/logs
    ├── routes/index.js                                ～  mounts
    ├── validation/shipment.validation.js              ＋
    ├── models/
    │   ├── shipment.model.js                          ＋
    │   ├── shipmentEvent.model.js                     ＋
    │   ├── courierBatch.model.js                      ＋
    │   ├── courierApiLog.model.js                     ＋
    │   ├── courierWebhookEvent.model.js               ＋
    │   ├── courierPayout.model.js                     ＋
    │   ├── courierIntegrationState.model.js           ＋
    │   ├── order.model.js                             ～  courier.{shipmentId,consignmentId,updatedAt}
    │   ├── courierReturn.model.js                     ～  shipment, reason, receivedBy/At
    │   └── marchant.model.js                          －  (after 024)
    ├── service/
    │   ├── orderStatus.service.js                     ＋  extracted from order.controller.updateOrder
    │   └── couriers/
    │       ├── providers/
    │       │   ├── CourierProvider.js                 ＋
    │       │   ├── index.js                           ＋  registry
    │       │   └── steadfast/
    │       │       ├── steadfastClient.js             ＋
    │       │       ├── steadfastProvider.js           ＋
    │       │       ├── steadfastMapper.js             ＋
    │       │       ├── steadfastStatus.js             ＋
    │       │       └── steadfastWebhook.js            ＋  Bearer + HMAC verify, 9 event parsers
    │       ├── shipment.service.js                    ＋
    │       ├── shipmentSync.service.js                ＋
    │       ├── courierReturn.service.js               ＋
    │       ├── courierPayout.service.js               ＋
    │       ├── courierIntegrationState.js             ＋
    │       ├── courierRateLimiter.js                  ＋
    │       ├── courierEvents.js                       ＋  Redis pub/sub bridge
    │       ├── BaseCourier.js                         －  (when Pathao migrates)
    │       └── steadFast/SteadFastCourier.js          －  (Sprint 6)
    ├── integrations/config.js                         ～  getCourierConfig returns native fields too
    ├── settings/definitions.js                        ～  steadfast new fields
    ├── settings/testers.js                            ～  use steadfastClient
    ├── queues/courier.queue.js                        ＋
    ├── workers/courier.worker.js                      ＋
    ├── jobs/
    │   ├── courierPollScheduler.job.js                ＋
    │   ├── courierNightly.job.js                      ＋
    │   ├── courierHealth.job.js                       ＋
    │   └── courierProviderProbe.job.js                ＋  clears a SERVICE_TEMPORARILY_SUSPENDED pause
    ├── migrations/
    │   ├── 021-courier-indexes.js                     ＋
    │   ├── 022-backfill-steadfast-shipments.js        ＋
    │   ├── 023-courier-permission-grants.js           ＋
    │   ├── 024-purge-merchant-secrets.js              ＋ (Sprint 6)
    │   └── runner.js                                  ～  append
    └── seeder/permissionSeeder.js                     ～  relabel "Courier Merchant" → "Courier Settings"? (slug must not change — see note)
tests/
    ├── fixtures/steadfast/*.json                      ＋  from the portal guide examples (S4); webhook bodies + signatures
    ├── unit/steadfastMapper.test.js, steadfastStatus.test.js, steadfastWebhook.test.js, courierRateLimiter.test.js  ＋
    ├── integration/shipments.test.js, shipmentBulk.test.js, courierSync.test.js, courierWebhook.test.js,
    │   courierSettings.test.js, courierReturns.test.js, courierFinance.test.js, courierIsolation.test.js  ＋
    ├── integration/courier.test.js                    ～  BUG-073 test.failing → passing via new path
    └── worker/courier.worker.test.js                  ＋
```

Note on relabelling: the permission slug is derived from `permissionName` (`slugify`). Renaming the name would change the slug, so **keep `permissionName: "Courier Merchant"`** and change only the dashboard display label (`lib/permissionCatalog.ts`). Migration 023 does not rename anything.

## Dashboard

```
dashbaord/src/
├── App.tsx                                            ～ new routes, redirects
├── layout/sidebarNav.tsx                              ～ "Courier" group
├── config/permissions.ts, lib/permissionCatalog.ts    ～ labels
├── components/common/SegmentControl.tsx               ＋ (extracted)
├── pages/Courier/
│   ├── CourierOverviewPage.tsx  ReadyToShipPage.tsx  ShipmentsPage.tsx  ShipmentDetailPage.tsx
│   ├── AttentionPage.tsx  ReturnsPage.tsx  PayoutsPage.tsx  CourierSettingsPage.tsx  IntegrationLogsPage.tsx   ＋
│   ├── Courier.tsx  CreateCourierDelivery.tsx         －
├── components/courier/                                ＋ (see frontend-design.md §2)
│   ├── CourierForm.tsx CourierUpdate.tsx CourierMerchantList.tsx CourierReturnList.tsx  －
├── components/tables/CourierTable/
│   ├── ReadyToShipTable.tsx ShipmentTable.tsx AttentionTable.tsx ReturnTable.tsx PayoutTable.tsx LogTable.tsx  ＋
│   ├── CourierTable.tsx CourierMerchantTable.tsx CourierReturnTable.tsx  －
├── components/tables/OrderTable/OrderTable.tsx        ～ book action, courier column
├── components/tables/OrderTable/OrderStickerModal.tsx ～ tracking code + barcode
├── pages/Order/OrderView.tsx                          ～ ShipmentPanel
└── pages/PlatformConsole/SellerDetailPage.tsx         ～ courier health card
```

## Storefront

No change required. Optional: show "Track on Steadfast ↗" link next to the tracking number in `components/track/track-status-card.tsx`.
