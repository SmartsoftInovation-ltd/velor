# RedX API Guide

> Phase 2 · Research date **2026-12-22**. Only source: the RedX merchant portal's Developer APIs page, as recorded in the portal report ([S4, RedX section](sources/courier-api-report-2026-12-22-redx.md)). No RedX API was called. Our own internal endpoints are in [09-dashboard-api-integration](../09-dashboard-api-integration/internal-api-contracts.md).

## Read in this order

1. [01-api-overview.md](01-api-overview.md): what the API can and cannot do
2. [02-authentication.md](02-authentication.md): one bearer token, sandbox vs live, requesting the live token
3. [03-base-urls-and-environments.md](03-base-urls-and-environments.md)
4. [api-matrix.md](api-matrix.md): all 11 calls plus the webhook, with verification status
5. [endpoints/](endpoints/): one page per endpoint group
6. [request-response/](request-response/): response shapes and the (undocumented) error handling
7. [business-rules/](business-rules/): field rules, status lifecycle, operational rules
8. [webhooks/](webhooks/README.md): callback contract and our polling design
9. [official-documentation-sources.md](official-documentation-sources.md)
10. [unverified-information.md](unverified-information.md): RU1–RU24, each with how we will close it

## Folder map

```
04-api-guide/
├── endpoints/
│   ├── create-parcel.md          POST /parcel
│   ├── update-parcel.md          PATCH /parcels (cancel)
│   ├── parcel-info.md            GET /parcel/info/{tracking_id}
│   ├── tracking.md               GET /parcel/track/{tracking_id}
│   ├── areas.md                  GET /areas
│   ├── pickup-stores.md          POST /pickup/store, GET /pickup/stores, GET /pickup/store/info/{id}
│   └── charge-calculator.md      GET /charge/charge_calculator
├── request-response/
│   ├── response-shapes.md
│   └── errors.md
├── business-rules/
│   ├── field-validation.md
│   ├── status-lifecycle.md
│   └── operational-rules.md
├── webhooks/
│   ├── README.md
│   └── polling.md
└── sources/
    └── courier-api-report-2026-12-22-redx.md   (S4, RedX section verbatim)
```

## Seven facts that drive the design

1. **Static JWT** in header `API-ACCESS-TOKEN: Bearer <token>`; separate sandbox and live tokens; live token not issued yet.
2. **Sandbox exists** (`sandbox.redx.com.bd`), so unknowns are closed by test, not by guess.
3. **Create returns only `tracking_id`.** No status, no charge. Read both with `GET /parcel/info`.
4. **No lookup by invoice**, and invoice uniqueness is not documented. An uncertain create cannot be reconciled by the system.
5. **Cancel by `PATCH /parcels`** answers "Request Accepted"; the effect must be confirmed by polling.
6. **No bulk, payment, balance or return-request API.** Bulk = queued singles.
7. **Webhook: one URL, no signature**, credential in the URL; 8 documented statuses plus `pickup-pending` from a parcel example.
