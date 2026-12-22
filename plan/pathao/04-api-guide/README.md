# Pathao API Guide

> Phase 2 deliverable. Research date **2026-12-22**. Primary source **S4**: the Pathao merchant portal's own Developer's API page, read by the owner while logged in ([copy](sources/courier-api-report-2026-12-22-pathao.md)). External API only; our own endpoints are in [09-dashboard-api-integration](../09-dashboard-api-integration/internal-api-contracts.md).

## Read in this order

1. [01-api-overview.md](01-api-overview.md) — what the API can and cannot do
2. [02-authentication.md](02-authentication.md) — OAuth password grant, 5-day token, refresh
3. [03-base-urls-and-environments.md](03-base-urls-and-environments.md) — sandbox vs live
4. [api-matrix.md](api-matrix.md) — every call with verification status
5. [endpoints/](endpoints/) — one page per endpoint group
6. [request-response/](request-response/) — envelope, errors, sample payloads
7. [business-rules/](business-rules/) — field rules, status lifecycle, charges, operational rules
8. [webhooks/](webhooks/README.md) — the webhook contract, 24 events, polling safety net
9. [official-documentation-sources.md](official-documentation-sources.md) — where each fact came from
10. [unverified-information.md](unverified-information.md) — gaps and questions for Pathao
11. [other-couriers-comparison.md](other-couriers-comparison.md) — how Pathao differs from Steadfast for the shared interface

## Folder map

```
04-api-guide/
├── endpoints/
│   ├── issue-token.md          (POST /aladdin/api/v1/issue-token)
│   ├── stores.md               (POST + GET /aladdin/api/v1/stores)
│   ├── create-order.md         (POST /aladdin/api/v1/orders)
│   ├── bulk-create-order.md    (POST /aladdin/api/v1/orders/bulk)
│   ├── order-info.md           (GET /aladdin/api/v1/orders/{consignment_id}/info)
│   ├── locations.md            (city-list, zone-list, area-list)
│   └── price-plan.md           (POST /aladdin/api/v1/merchant/price-plan)
├── request-response/
│   ├── errors.md
│   └── response-shapes.md
├── business-rules/
│   ├── field-validation.md
│   ├── status-lifecycle.md
│   ├── charges.md
│   └── operational-rules.md
├── webhooks/
│   ├── README.md
│   ├── events.md
│   └── polling-alternative.md
└── sources/
    └── courier-api-report-2026-12-22-pathao.md   (S4, copy)
```

## Seven facts that drive the design

1. **OAuth 2.0 password grant**: `client_id`, `client_secret`, login `username` (email) and `password`. `expires_in` = 432000 s (5 days); `grant_type: refresh_token` supported. → [02-authentication.md](02-authentication.md), [PTH-003](../11-risk-and-decisions/architecture-decisions.md)
2. **A sandbox exists** at `https://courier-api-sandbox.pathao.com` with shared test credentials; live is `https://api-hermes.pathao.com`. → [03-base-urls-and-environments.md](03-base-urls-and-environments.md)
3. **No lookup by `merchant_order_id`, no cancel, no edit, no return API, no payment API.** Only order info by `consignment_id`. → [unverified-information.md](unverified-information.md), [PTH-004](../11-risk-and-decisions/architecture-decisions.md)
4. **Bulk is queued**: `{"orders":[…]}`, HTTP 202, `data: true`, no consignment ids, no per-item errors, maximum not stated. → [bulk-create-order.md](endpoints/bulk-create-order.md), [PTH-005](../11-risk-and-decisions/architecture-decisions.md)
5. **Webhooks are the status source**: 24 events, shared secret in `X-PATHAO-Signature`, our response must carry `X-Pathao-Merchant-Webhook-Integration-Secret`, answer within 10 s. No status list exists. → [webhooks/README.md](webhooks/README.md), [PTH-006](../11-risk-and-decisions/architecture-decisions.md), [PTH-007](../11-risk-and-decisions/architecture-decisions.md)
6. **Addresses use Pathao ids** (`city_id → zone_id → area_id`); `store_id` is the pickup location; weight is **kg, 0.5–10**; COD is an **integer**. → [field-validation.md](business-rules/field-validation.md)
7. **A charge quote API exists** (`price-plan`), and `delivery_fee` comes back on create and in four webhook events. → [charges.md](business-rules/charges.md)

## Account state seen in the portal (2026-12-22)

Live client ID present (10 chars) and secret present (masked). Webhook active, all events ticked **except the three return events**. Callback host `zcommerce-h4ja.onrender.com` — not a Velor host as far as this repo shows (same class as Steadfast R19). The dashboard asks for a payout method. No account restriction seen. → [R-P04, R-P05](../11-risk-and-decisions/technical-risks.md)
