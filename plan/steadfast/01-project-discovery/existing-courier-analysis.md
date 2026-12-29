# Existing Courier Implementation Audit

> Phase 1. Read-only audit, 2026-12-22. Every claim has a file:line reference (repo-relative).
> Back to [README](../README.md) · Related: [dependency-analysis.md](dependency-analysis.md)

## 1. Summary

- Implemented couriers: **Pathao** and **Steadfast** only. The dashboard also offers RedX, PaperFly and eCourier, which have no backend.
- Two credential systems exist side by side:
  - **Current:** per-tenant `TenantSettings` sections `pathao` / `steadfast` (Platform Console only).
  - **Legacy:** `Merchant` collection + `/merchant/*` CRUD + dashboard "Create Courier Merchant". Booking no longer reads it inside a tenant (dead fallback).
- Booking is synchronous: controller → courier class → axios. No queue, no retry, no idempotency, no timeout.
- Status sync: per-tenant webhooks only. No polling.
- **Steadfast booking is broken (BUG-073)** and the **Courier Return flow is broken end to end**.

## 2. Component inventory

| # | Component | Existing responsibility | Dependencies | Recommendation |
|---|---|---|---|---|
| 1 | `backend/src/service/couriers/BaseCourier.js:1-24` | Abstract class: `createOrder`, `trackOrder`, `cancelOrder`, `bulkOrder`, `getStatus` all throw. No subclass implements track/cancel/getStatus; bulk method names differ per subclass | — | **Replace** with a real provider interface ([backend-design.md](../05-architecture/backend-design.md)) |
| 2 | `backend/src/service/couriers/steadFast/SteadFastCourier.js:1-140` | `createOrder` → `POST {baseURL}/create_order` with `Api-Key`/`Secret-Key`; `bulkCreateOrders` = `Promise.all` of single calls; `isValidWebhookToken`; `applyWebhook` | axios, `Order`, `customError`, `secretEquals` | **Replace** (new Steadfast client + shipment service). Keep `isValidWebhookToken` logic |
| 3 | `backend/src/service/couriers/PathaoCourier.js:1-248` | Pathao booking, bulk loop, `getOrderInfo`, webhook | `PathaoAuth`, axios, `Order` | **Out of scope** — keep working; migrate onto the same provider interface later |
| 4 | `PathaoAuth.js`, `pathaoTokenStore.js`, `courierCityZone.js` | Pathao OAuth, Redis token store, city/zone/area lookups | Redis | **Keep (out of scope)** |
| 5 | `backend/src/integrations/config.js:118-152` `getCourierConfig` | Maps tenant settings to legacy "Merchant" shape; 422 `COURIER_NOT_CONFIGURED` | settings service | **Reuse / Modify** — add a Steadfast-native shape (`apiKey`, `secretKey`) |
| 6 | `backend/src/settings/definitions.js:85-109` (`steadfast` section) | Declares `enabled, baseUrl, apiKey*, secretKey*, webhookToken*` | settings service | **Reuse / Modify** — add booking defaults and polling flags ([database-design.md §3](../05-architecture/database-design.md)) |
| 7 | `backend/src/settings/testers.js:60-66` | Test button → `GET {baseUrl}/get_balance` | axios | **Reuse** |
| 8 | `backend/src/settings/settings.service.js:266-277` `getWebhookUrls` | Builds `/api/v1/hooks/steadfast/<webhookKey>` | Tenant.webhookKey | **Reuse** |
| 9 | `backend/src/controller/courier.controller.js:1-166` | Pathao + Steadfast booking handlers, both webhook handlers | couriers, settings | **Modify** — Steadfast handlers move to new controller; Pathao handlers stay until migrated |
| 10 | `backend/src/routes/api/courier.api.js` (`/courier/steadfast-create-order` :40, `/courier/steadfast-bulk-create-orders` :45) | Legacy booking routes (`courier-delivery:add`) | controller | **Retire** after the new `/shipments` routes ship (keep as thin proxies during transition) |
| 11 | `backend/src/routes/api/hooks.api.js:13-14` + `middleware/webhookTenant.middleware.js:8-15` | `POST /hooks/steadfast/:webhookKey` → tenant from key | Tenant | **Reuse** routing + middleware; replace handler body |
| 12 | `backend/src/models/order.model.js:167-178` `courier` subdoc | Name, tracking id, raw response, status | — | **Modify** — keep as a denormalised summary written by the new shipment service; add index |
| 13 | `backend/src/models/marchant.model.js`, `controller/marchant.controller.js`, `routes/api/merchant.api.js`, `validation/marchant.validation.js` | Legacy merchant credential CRUD. `getAllMerchants`/`getMerchantById` **return secrets** | tenantPlugin | **Retire** (after migration 001 already imported them) |
| 14 | `backend/src/models/courierReturn.model.js`, `controller/curierReturn.controller.js`, `routes/api/courierReturn.api.js` | Courier return stock-in. Broken (see §6) | Product, Variant | **Replace** with Steadfast return requests + a working stock-in ([courier-prd.md](../02-requirements/courier-prd.md)) |
| 15 | `backend/src/seeder/permissionSeeder.js:31-33`, `rolePermissionSeeder.js` | Seeds `courier-merchant`, `courier-delivery`, `courier-return` | — | **Reuse** slugs; fix role grants |
| 16 | `dashbaord/src/components/tables/CourierTable/CourierTable.tsx` (502 lines) | Lists CourierPending orders, per-row send via localStorage `merchantId`. Bulk button has no handler; date pickers and search unwired | `axiosSecure`, socket | **Replace** |
| 17 | `dashbaord/src/components/courier/CourierForm.tsx`, `CourierUpdate.tsx`, `CourierMerchantList.tsx`, `tables/CourierTable/CourierMerchantTable.tsx` | Merchant CRUD UI; **shows secrets in plain text** | `/merchant/*` | **Retire** |
| 18 | `dashbaord/src/components/courier/CourierReturnList.tsx`, `CourierReturnTable.tsx` | Return list — always empty | `/courier-return/*` | **Replace** |
| 19 | `dashbaord/src/pages/Settings/StoreSettings/IntegrationForm.tsx`, `IntegrationGrid.tsx`, `integrationMeta.tsx:117-130` | Schema-driven settings form with masked secrets, Test button | `/platform/.../settings` | **Reuse** — mount for sellers too |
| 20 | `dashbaord/src/components/routes/FeatureGate.tsx` | `couriers.steadfast` gating | AuthContext features | **Reuse** |
| 21 | `dashbaord/src/pages/Order/OrderView.tsx:159-167` | Shows courier name / tracking id / status | — | **Modify** — add shipment panel + timeline |
| 22 | `dashbaord/src/components/tables/OrderTable/orderMeta.ts` | Status labels/tones | — | **Reuse** |
| 23 | `dashbaord/src/components/tables/OrderTable/FraudCheckModal.tsx:5-45` | Courier success ratio with **hard-coded sample data** | — | **Modify** later (Steadfast fraud check is not a documented API — see [unverified-information.md](../04-api-guide/unverified-information.md)) |

## 3. How a Steadfast booking runs today

```mermaid
sequenceDiagram
  participant UI as CourierTable.tsx
  participant API as POST /courier/steadfast-create-order
  participant C as courier.controller.createSteadFastOrder
  participant S as SteadFastCourier.createOrder
  participant SF as Steadfast API
  participant DB as Order
  UI->>UI: read merchantId from localStorage (blocks if missing)
  UI->>API: {merchantId, orderId}
  API->>C: authGuard + authorize(courier-delivery, add)
  C->>C: getCourierConfig("steadfast") (merchantId ignored)
  C->>S: new SteadFastCourier(config).createOrder(orderId)
  S->>DB: Order.findById
  S->>SF: POST /create_order {invoice, recipient_*, cod_amount}
  SF-->>S: {status:200, consignment{tracking_code, status,...}}
  S->>DB: order.orderStatus = "COURIER_in_review" → save() FAILS enum
  S-->>UI: 500 — parcel exists at Steadfast, tracking lost
```

Request body sent (`SteadFastCourier.js:26-32`): `invoice`, `recipient_name`, `recipient_phone`, `recipient_address`, `cod_amount = finalAmount`. Not sent: `note`, `alternative_phone`, `recipient_email`, `item_description`, `total_lot`, `delivery_type`. `consignment_id` from the response is not stored.

## 4. Status sync today

- `POST /hooks/steadfast/:webhookKey` (`hooks.api.js:14`) → `resolveWebhookTenant` → `handleSteadfastHook` (`courier.controller.js:151-166`).
- Auth: `Authorization: Bearer <settings.steadfast.webhookToken>` checked with constant-time compare, only while the integration is enabled; else 401.
- `applyWebhook` (`SteadFastCourier.js:124-137`) finds the order by `invoiceId` (unindexed) and sets `courier.status`, `courier.trackingId = tracking_code`, merges the body into `rawResponse`.
- Does **not**: change `orderStatus`, record `delivery_charge`/`cod_amount`, dedupe events (Steadfast sends an `Idempotency-Key` and retries up to 3 times), verify the `X-Signature` HMAC, audit, emit socket events, or handle `tracking_update` events differently from `delivery_status` (payload shapes in [webhooks/](../04-api-guide/webhooks/README.md)).
- Live configuration (2026-12-22): the Steadfast portal's callback URL points to a non-Velor host, so this handler has received nothing from that account ([R19](../11-risk-and-decisions/technical-risks.md)).
- Processing errors still return HTTP 200.
- No polling job exists.

## 5. Credentials today

| Store | Written by | Read by booking? |
|---|---|---|
| `TenantSettings.data.steadfast` | Platform Console (superadmin) | **Yes** |
| `Merchant` collection | Seller dashboard "Create Courier Merchant" | No (dead fallback, `courier.controller.js:9-15`) |
| Browser `localStorage[merchantId_steadfast]` | `CourierForm.tsx:73-77` | Only as a UI gate |
| Env vars | — | No courier env vars in `.env.sample`. Migration 001 once read `STEADFAST_API_KEY` |

## 6. Defects found

| # | Severity | Defect | Evidence |
|---|---|---|---|
| D1 | High | **BUG-073** — `orderStatus = "COURIER_<status>"` is outside the enum; save fails after Steadfast already created the parcel; retry double-books | `SteadFastCourier.js:66`; `tests/integration/courier.test.js:88` (`test.failing`); `backend/BUGS_FOUND.md:964` |
| D2 | High | API key and secret written to logs: `console.log(response)` prints axios `config.headers` | `SteadFastCourier.js:47` |
| D3 | High | Legacy merchant API returns secrets; dashboard shows them in plain text | `marchant.controller.js:29-61`; `CourierMerchantTable.tsx:197-288` |
| D4 | High | Courier return writes objects into ObjectId arrays (CastError), never creates `CourierReturn` docs, list always empty, `/create-courier-return` route missing | `curierReturn.controller.js:10-115`; `product.model.js:183`; `CourierReturnTable.tsx:59-61` |
| D5 | Medium | Webhook reads `tracking_code`; the payload (confirmed by the portal's own webhook docs, S4) carries `notification_type`, `consignment_id`, `invoice`, `cod_amount`, `status`, `delivery_charge`, `tracking_message`, `updated_at` — no `tracking_code`. The handler also ignores `notification_type` and never verifies `X-Signature` — see [webhooks](../04-api-guide/webhooks/README.md) | `SteadFastCourier.js:126` |
| D6 | Medium | No index on `invoiceId` or `courier.trackingId`, both used by webhooks | `order.model.js` indexes |
| D7 | Medium | Errors mapped to 500 (`"Failed to create steadFast order: " + err`) — a 404 order becomes 500 | `SteadFastCourier.js:68-72` |
| D8 | Medium | Bulk booking uses parallel single calls, no concurrency cap, ignores Steadfast's bulk endpoint | `SteadFastCourier.js:78-115` |
| D9 | Medium | Admin/manager roles lack `courier-delivery:add`, which booking requires | `rolePermissionSeeder.js:96-98,166-167` |
| D10 | Medium | Order Joi validation omits `CourierPending` | `order.validation.js:66-76` |
| D11 | Low | Dashboard routes `/courier-merchant-list`, `/update-merchant/:id`, `/courier-return-list` lack `ProtectedRoute` | `App.tsx:794-808` |
| D12 | Low | `CourierTable` cleans up with `socket.off("orderPlaced")` (no handler) — removes other components' listeners | `CourierTable.tsx:78-94` |
| D13 | Low | Prepaid (`sslcommerz` + `success`) orders would be sent with COD = `finalAmount` | `SteadFastCourier.js:31` |
| D14 | Low | Report courier-return column computed from `$salesReturn` (possible double count) | `report.controller.js:1499,1517` |

D1–D3 are fixed by design in the new module; they are recorded here so the migration does not reintroduce them.

## 7. Reuse / Replace / Retire overview

```mermaid
flowchart LR
  subgraph Reuse
    A[TenantSettings steadfast section]
    B[settings testers get_balance]
    C[hooks routing + resolveWebhookTenant]
    D[getWebhookUrls]
    E[IntegrationForm / IntegrationGrid UI]
    F[FeatureGate / orderMeta]
    G[secretEquals]
  end
  subgraph Replace
    H[SteadFastCourier class]
    I[BaseCourier]
    J[CourierTable booking UI]
    K[Courier Return backend + UI]
    L[Steadfast webhook handler body]
  end
  subgraph Retire
    M[Merchant model/controller/routes]
    N[CourierForm/CourierUpdate/MerchantTable]
    O[/courier/steadfast-* routes/]
  end
  subgraph Untouched
    P[Pathao stack]
  end
```

Detailed migration order: [migration-strategy.md](../07-implementation-plan/migration-strategy.md).
