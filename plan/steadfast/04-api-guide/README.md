# Steadfast API Guide

> Phase 2 deliverable. Research date **2026-12-22**, updated the same day from the merchant portal's own API guide (S4). External API only — our own internal endpoints are in [09-dashboard-api-integration](../09-dashboard-api-integration/internal-api-contracts.md).

## Read in this order

1. [01-api-overview.md](01-api-overview.md) — what the API can and cannot do
2. [02-authentication.md](02-authentication.md) — headers, keys, lock-out rule
3. [03-base-urls-and-environments.md](03-base-urls-and-environments.md) — base URL, no sandbox
4. [api-matrix.md](api-matrix.md) — every endpoint with verification status
5. [endpoints/](endpoints/) — one page per operation
6. [request-response/](request-response/) — envelopes, error codes, sample payloads
7. [business-rules/](business-rules/) — field rules, status lifecycle, operational rules
8. [webhooks/](webhooks/README.md) — the official webhook contract (S4), and the polling design
9. [official-documentation-sources.md](official-documentation-sources.md) — where every fact came from
10. [unverified-information.md](unverified-information.md) — gaps and questions for Steadfast
11. [other-couriers-comparison.md](other-couriers-comparison.md) — Pathao, CarryBee, RedX side by side, and what they mean for the provider interface
12. [sources/courier-api-report-2026-12-22.md](sources/courier-api-report-2026-12-22.md) — the raw portal report (S4)

## Folder map

```
04-api-guide/
├── endpoints/
│   ├── create-order.md
│   ├── bulk-create-order.md
│   ├── delivery-status.md
│   ├── tracking-history.md
│   ├── balance.md
│   ├── return-requests.md
│   ├── payments.md
│   ├── police-stations-and-pickup.md
│   └── secondary-endpoints.md      (ping, fraud score, stats, parcel states, return status)
├── request-response/
│   ├── errors.md
│   └── response-shapes.md
├── business-rules/
│   ├── field-validation.md
│   ├── status-lifecycle.md
│   └── operational-rules.md
├── webhooks/
│   ├── README.md
│   └── polling-alternative.md
├── sources/
│   └── courier-api-report-2026-12-22.md   (S4, portal report)
├── other-couriers-comparison.md
└── portal-research-prompt.md
```

## Six facts that drive the design

1. **No cancel or edit endpoint and no sandbox (S4 confirms both).** Cancellation is driven by the recipient or hub and confirmed by the merchant in the portal; the portal guide warns its own sample calls book a real parcel. → [ADR-004](../11-risk-and-decisions/architecture-decisions.md), [unverified-information.md](unverified-information.md#cancellation)
2. **`invoice` must be unique per merchant account** (`[A-Za-z0-9_-]`, ≤ 100). It is our idempotency key; reconcile with `status_by_invoice`. → [operational-rules.md](business-rules/operational-rules.md#idempotency)
3. **Bulk is `{"data":[...]}`, ≤ 500, per-item results inside HTTP 200.** Use `/create_order/bulk-order/extended`. → [ADR-014](../11-risk-and-decisions/architecture-decisions.md), [bulk-create-order.md](endpoints/bulk-create-order.md)
4. **Ten failures in five minutes from one address+key give 429 for 60 minutes, even with correct keys (S4, official).** Never retry 401.
5. **Webhooks are official (S4):** one callback URL per account, `Authorization: Bearer`, HMAC-SHA256 `X-Signature`, `Idempotency-Key`, 5 s timeout, 3 attempts, 9 event types. Polling stays the source of truth. → [ADR-017](../11-risk-and-decisions/architecture-decisions.md), [webhooks/README.md](webhooks/README.md)
6. **`_approval_pending` statuses are not final**, and `create_return_request` is a recall of an **undelivered** parcel (refused once delivered). → [ADR-016](../11-risk-and-decisions/architecture-decisions.md), [ADR-015](../11-risk-and-decisions/architecture-decisions.md)

## Account state seen in the portal (2026-12-22)

KYC not submitted, so **parcel booking is on hold**; payment page shows the account as Pending; the portal password has expired; the account's only API key shows "Never used"; and the webhook callback points to `https://cyclone-mern2403.onrender.com/api/v1/order/webhook`, not to Velor. See [R18–R20, Q13, Q14](../11-risk-and-decisions/technical-risks.md).
