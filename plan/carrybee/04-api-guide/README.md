# CarryBee API Guide

> External API only, CarryBee API v2.0. Primary source **S4**: the CarryBee merchant portal's own API guide (account menu > API Integration, `/webhook/documentation`), read 2026-12-22 in a logged-in, read-only session ([source copy](sources/courier-api-report-carrybee-2026-12-22.md)). No CarryBee API was called while writing this plan. Our own internal endpoints are in [09-dashboard-api-integration](../09-dashboard-api-integration/internal-api-contracts.md).

Tags used across the guide: **[S4]** = seen in CarryBee's docs or portal; **[APP]** = our design choice; **[UNVERIFIED]** = not in S4, must be confirmed in the sandbox or with CarryBee ([unverified-information.md](unverified-information.md)).

## Read in this order

1. [01-api-overview.md](01-api-overview.md): what the API can and cannot do
2. [02-authentication.md](02-authentication.md): the three static headers
3. [03-base-urls-and-environments.md](03-base-urls-and-environments.md): sandbox and live
4. [api-matrix.md](api-matrix.md): all 14 endpoints with verification status
5. [endpoints/](endpoints/): one page per endpoint group
6. [request-response/](request-response/): envelope, error shape, samples
7. [business-rules/](business-rules/): field limits, status lifecycle, operational rules
8. [webhooks/](webhooks/README.md): the 25 events, setup handshake, signature fallback, polling
9. [official-documentation-sources.md](official-documentation-sources.md): where every fact came from
10. [unverified-information.md](unverified-information.md): gaps and questions for CarryBee
11. [sources/courier-api-report-carrybee-2026-12-22.md](sources/courier-api-report-carrybee-2026-12-22.md): the raw portal report (S4)

## Folder map

```
04-api-guide/
├── endpoints/
│   ├── location.md            (cities, zones, areas, area suggestion, address details)
│   ├── stores.md              (create store, list stores)
│   ├── create-order.md
│   ├── bulk-create-order.md   (202, results by webhook)
│   ├── order-details.md       (the only status/tracking read)
│   ├── cancel-order.md
│   ├── reverse-pickup.md      (standalone and from a delivered order)
│   └── exchange.md
├── request-response/
│   ├── errors.md
│   └── response-shapes.md
├── business-rules/
│   ├── field-validation.md
│   ├── status-lifecycle.md
│   └── operational-rules.md
├── webhooks/
│   ├── README.md
│   ├── events.md
│   ├── signature-verification.md
│   └── polling-alternative.md
└── sources/
    └── courier-api-report-carrybee-2026-12-22.md
```

## Eight facts that drive the design

1. **Auth is three static headers** (`Client-ID`, `Client-Secret`, `Client-Context`), with a separate set per business **and per environment** [S4]. There is no token call. → [02-authentication.md](02-authentication.md), [CRB-003](../11-risk-and-decisions/architecture-decisions.md)
2. **There is a sandbox** (`https://sandbox.carrybee.com`) with its own credentials [S4]. Unlike Steadfast, every flow can be tested without booking a real parcel. → [03-base-urls-and-environments.md](03-base-urls-and-environments.md)
3. **An order needs a `store_id`, and the business has no store yet** [S4]. Creating a store returns no ID, so we list stores afterwards and match. Store creation is a go-live step. → [stores.md](endpoints/stores.md), [CRB-006](../11-risk-and-decisions/architecture-decisions.md)
4. **Weight is in grams, an integer from 1 to 25,000**, and is required [S4]. Velor stores `Order.productWeight` in grams, but product weights have no stated unit. → [field-validation.md](business-rules/field-validation.md), [CRB-004](../11-risk-and-decisions/architecture-decisions.md)
5. **Locations are CarryBee ids** (city / zone / area). Optional on order create, **required** (city and zone) on standalone reverse pickup and on store create [S4]. Velor addresses are free text. → [location.md](endpoints/location.md), [CRB-005](../11-risk-and-decisions/architecture-decisions.md)
6. **Bulk answers `202` with no IDs; each result arrives later by webhook**: `order.created` (with `merchant_order_id`) or `order.create-failed` (with `position`, no consignment ID, no batch ID) [S4]. → [bulk-create-order.md](endpoints/bulk-create-order.md), [CRB-007](../11-risk-and-decisions/architecture-decisions.md)
7. **Cancel, reverse pickup and exchange are real API calls** [S4], unlike Steadfast. The statuses in which cancel is allowed are not documented. → [cancel-order.md](endpoints/cancel-order.md), [reverse-pickup.md](endpoints/reverse-pickup.md), [exchange.md](endpoints/exchange.md)
8. **The webhook signature header `X-Carrybee-Webhook-Signature` exists but its method is not documented** [S4]. Until it is verified, a webhook is only a trigger to re-read the order from CarryBee; it never changes state on its own. → [signature-verification.md](webhooks/signature-verification.md), [CRB-008](../11-risk-and-decisions/architecture-decisions.md)

## Account state seen in the portal (2026-12-22)

- Credentials exist for both sandbox and live (ID 36 chars, secret 36 chars, context 30 chars) [S4].
- **No store yet**; the dashboard lists "store", "first parcel" and "payment method" as still to do [S4].
- **No webhook saved**; only the "Add Webhook" form was seen [S4].
- No account block seen (no KYC hold like Steadfast's).

See owner actions in [sprint-01](../08-sprints/sprint-01.md#owner-actions-before-sprint-1).
