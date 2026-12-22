# Folder Structure (RedX additions)

> Phase 5 · Shared layout: Steadfast [folder-structure-proposal](../../steadfast/07-implementation-plan/folder-structure-proposal.md).

```
backend/src/service/couriers/providers/
├── CourierProvider.js              (extended, RDX-002)
├── index.js                        (BUILT_IN.redx)
└── redx/
    ├── redxClient.js               only HTTP module
    ├── redxResponse.js             pure
    ├── redxMapper.js               pure
    ├── redxStatus.js               pure
    ├── redxWebhook.js              pure
    └── redxProvider.js
backend/src/controller/redxLookup.controller.js     areas, pickup stores, charge quote
backend/src/validation/redx.validation.js           Joi for the above + webhook body
backend/tests/fixtures/redx/                        S4 examples + sandbox captures (no real data)
backend/tests/unit/redx{Client,Response,Mapper,Status,Webhook,Provider,Fixtures}.test.js
backend/tests/integration/redxSettings.test.js
backend/tests/integration/redxLookup.test.js
backend/tests/integration/redxHooks.test.js
backend/scripts/redx-sandbox-check.js               manual, owner-run (testing-strategy §4)

dashbaord/src/components/courier/RedxSettings.tsx (+ .test.tsx)
dashbaord/src/components/courier/redx/{AreaPicker,PickupStoreSelect,CreatePickupStoreDialog,ChargeEstimate}.tsx (+ tests)
```
