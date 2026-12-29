# Folder Structure (Pathao additions)

> Back to [README](../README.md). Full tree: [../../steadfast/07-implementation-plan/folder-structure-proposal.md](../../steadfast/07-implementation-plan/folder-structure-proposal.md).

```
backend/src/service/couriers/providers/
├── CourierProvider.js            (extended: PTH-002)
├── index.js                      (BUILT_IN gains pathao)
└── pathao/
    ├── pathaoClient.js           only axios user
    ├── pathaoTokenManager.js     Redis cache, single-flight, fallback
    ├── pathaoResponse.js         envelope normaliser (pure)
    ├── pathaoMapper.js           validate + payload (pure)
    ├── pathaoStatus.js           event + slug tables (pure)
    ├── pathaoWebhook.js          verify + parse + dedupe (pure)
    ├── pathaoLocations.js        cached lookups + city match
    └── pathaoProvider.js         contract implementation
backend/src/settings/definitions.js            pathao section v2
backend/src/controller/courierSettings.controller.js   COURIERS += "pathao"; stores route
backend/src/controller/courierLocations.controller.js  new
backend/src/routes/api/courierLocations.api.js         new
backend/src/migrations/0NN-pathao-settings-v2.js       new
backend/tests/fixtures/pathao/
├── index.js
├── token.json  stores.json  create-order.json  bulk.202.json  order-info.json
├── cities.json  zones.json  areas.json  price-plan.json
└── webhooks/<event>.json   (24 files)
backend/tests/unit/pathao{Client,TokenManager,Response,Mapper,Status,Webhook,Locations,Provider}.test.js
dashbaord/src/components/courier/
├── PathaoSettings.tsx  StorePicker.tsx  WebhookPanel.tsx  GoLiveChecklist.tsx
├── LocationPicker.tsx  ChargeQuote.tsx  WeightInput.tsx  ResolveBookingDialog.tsx
└── (types.ts, shipmentMeta.ts extended)
```

Removed at the end (Pathao Sprint 5): `PathaoCourier.js`, `PathaoAuth.js`, `pathaoTokenStore.js`, `courierCityZone.js`, `BaseCourier.js` (once Steadfast's legacy class is gone too), the legacy routes and their tests.
