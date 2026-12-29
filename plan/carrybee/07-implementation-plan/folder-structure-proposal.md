# Folder Structure (CarryBee additions)

> Shared structure: [Steadfast folder-structure-proposal](../../steadfast/07-implementation-plan/folder-structure-proposal.md).

## Backend

```
backend/src/
├── service/couriers/
│   ├── providers/
│   │   ├── CourierProvider.js            (extended: methods, capabilities, typedefs)
│   │   ├── index.js                      (+ carrybee)
│   │   └── carrybee/
│   │       ├── carrybeeClient.js
│   │       ├── carrybeeMapper.js
│   │       ├── carrybeeResponse.js
│   │       ├── carrybeeStatus.js
│   │       ├── carrybeeLocation.js
│   │       ├── carrybeeWebhook.js
│   │       └── carrybeeProvider.js
│   ├── courierLog.js                     (redaction keys extended)
│   └── carrybeeStore.service.js
├── controller/
│   ├── carrybee.controller.js            (stores, locations)
│   └── courierHook.controller.js         (handleCarrybee; shared with the Steadfast rewrite)
├── routes/api/
│   ├── carrybee.api.js                   (mounted under /courier/carrybee)
│   └── hooks.api.js                      (+ /carrybee/:webhookKey with express.raw)
├── settings/definitions.js               (+ carrybee section)
├── settings/testers.js                   (+ carrybee tester: GET /api/v2/stores)
├── validation/carrybee.validation.js
└── jobs/carrybeeStoresRefresh.job.js
backend/tests/
├── fixtures/carrybee/*.json
├── unit/carrybee{Client,Mapper,Response,Status,Webhook,Location,Provider}.test.js
├── integration/carrybee{Settings,Stores,Booking,Bulk,Webhook}.test.js
└── contract/carrybee.sandbox.test.js     (skipped unless CARRYBEE_SANDBOX_* are set)
```

## Dashboard

```
dashbaord/src/
├── components/courier/carrybee/
│   ├── CarryBeeSettings.tsx (+ .test.tsx)
│   ├── CarryBeeChecklist.tsx
│   ├── CarryBeeStores.tsx
│   ├── CarryBeeStoreForm.tsx
│   ├── CarryBeeWebhook.tsx
│   ├── CarryBeeLocationPicker.tsx
│   └── carrybeeMeta.ts                   (event labels)
├── components/courier/{CancelShipmentModal,ReversePickupModal,ExchangeModal,WeightField}.tsx
└── services/courier/carrybee.ts
```

## Storefront

No change. The storefront reads `Order.courier.trackingId` (the consignment ID for CarryBee).
