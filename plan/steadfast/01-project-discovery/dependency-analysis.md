# Dependency Analysis

> Phase 1. Which modules read or write courier data, and what could break when the courier implementation is replaced.
> Back to [README](../README.md) · Inputs to: [migration-strategy.md](../07-implementation-plan/migration-strategy.md)

## 1. Readers and writers of courier data

| Module | File | Reads / writes | Field(s) | Break risk if changed |
|---|---|---|---|---|
| Steadfast booking | `SteadFastCourier.js:19-74` | W | `order.courier.*`, `orderStatus` | Replaced |
| Steadfast webhook | `SteadFastCourier.js:124-137` | W | `courier.status`, `courier.trackingId`, `courier.rawResponse` | Replaced |
| Pathao booking + webhook | `PathaoCourier.js:59-63, 224-245` | W | same `order.courier` subdoc | **High** — Pathao must keep working; new fields must be additive |
| Courier-pending list | `order.controller.js:692-706` (`GET /order/getallcourierpendingorder`) | R | `orderStatus: "CourierPending"` | Medium — the new "Ready to ship" view replaces it |
| Courier info | `order.controller.js:813-836` (`GET /order/getcourierinfo`) | R | `courier.name` (non-"pathao" defaults to steadfast) | Low |
| Sent orders | `order.controller.js:839-855` (`GET /order/couriersendedorders`) | R | `courier.trackingId != null` | Low — keep `trackingId` populated |
| Status counts | `order.controller.js:726-810` | R | `orderStatus` | Medium — if sync starts moving `orderStatus`, tiles change |
| Manual status update | `order.controller.js:516-583` | W | `orderStatus`; Cancelled ↔ stock restore | **High** — automatic transitions from courier status must reuse this stock logic, not duplicate it |
| Courier send report | `invoice.controller.js:464-535` (`POST /invoice/courier-sendinfo`) | R | `courier.name`, date range | Low |
| Invoice totals | `invoice.controller.js:325-326, 379` | R | `orderStatus === "Courier"` | Medium |
| Stock ledger | `report.controller.js:1907-1920` | R | `CourierReturn` collection | Medium — new return flow must write here (or report updated) |
| Storefront tracking | `shopTrack.controller.js:65-91` → `frontend/src/lib/track-order.ts`, `track-status-card.tsx` | R | `courier.name`, `courier.trackingId`, `orderStatus` | **High** — public contract; keep `courier` + `trackingNumber` |
| Order detail | `dashbaord/src/pages/Order/OrderView.tsx:159-167` | R | `courier.{name,trackingId,status}` | Low |
| Settings | `settings/definitions.js`, `integrations/config.js`, `testers.js` | R | `steadfast` section | Medium — field additions must have defaults |
| Feature flags | `settings.service.js:175-185` → `/auth/getme` → `FeatureGate` | R | `couriers.steadfast` | Low |
| Migrations | `src/migrations/001-import-env-settings.js:43-59` | R | `Merchant` docs | None (already applied) |
| Fraud check UI | `FraudCheckModal.tsx` | — | sample data | None |
| Tests | see [existing-courier-analysis.md](existing-courier-analysis.md) and the list below | — | — | Update alongside code |

Tests touching couriers: `tests/integration/courier.test.js`, `webhookHooks.test.js`, `integrationConfig.test.js`, `settingsTesters.test.js`, `platformSettingsApi.test.js`, `settingsService.test.js`, `migrations.test.js`, `appBoot.test.js`, `supplierAndOrders.routes.test.js`, `commerce.routes.test.js`, `tests/contract/routeMatrix.test.js`; dashboard `IntegrationGrid.test.tsx`, `FeatureGate.test.tsx`, `sidebarNav.test.tsx`, `permissionCatalog.test.ts`, `SellerDetailPage.test.tsx`.

## 2. Business workflows that depend on couriers

```mermaid
flowchart TD
  A[Order placed: web/POS] --> B[Pending]
  B --> C[Confirmed / Packaging]
  C --> D[CourierPending]
  D -->|staff books parcel| E[Courier]
  E --> F[Shipped]
  F --> G[Delivered]
  E -.-> H[Cancelled: stock restored]
  F -.-> H
  D -.-> H
  G -.->|customer returns| R[Courier return → stock in]
```

Today every arrow is a manual status change. The new module automates `D→E` (on booking) and proposes automating `E→G`/`E→H` from Steadfast status, which is a **business decision** ([open-questions.md Q3](../11-risk-and-decisions/open-questions.md)).

## 3. What must remain shared

- `order.courier` subdoc (Pathao still writes it; storefront and reports read it).
- `orderStatus` enum and the stock-restore logic in `updateOrder`.
- Tenant settings framework, `getWebhookUrls`, `/hooks` router.
- Permission slugs `courier-delivery`, `courier-return` (users already hold grants).

## 4. External dependencies

| Dependency | Used for | Notes |
|---|---|---|
| Steadfast API `portal.packzy.com/api/v1` | Booking, status, balance, returns, payments | See [04-api-guide](../04-api-guide/README.md) |
| Redis | BullMQ, cache, settings pub/sub | Already required |
| MongoDB replica set | Transactions for shipment + order update | Already required |
| `API_PUBLIC_URL` | Webhook URL shown to the seller | Must be the public API host |
