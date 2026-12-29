# Frontend Design (dashboard)

> Phase 3 · Screens and wireframes: [06-ui-ux](../06-ui-ux/dashboard-requirements.md). Data contracts: [09-dashboard-api-integration](../09-dashboard-api-integration/frontend-api-mapping.md).

## 1. Placement in the existing app

- Sidebar group **"Courier"** (renamed from "Courier & Merchant") under *Website Management* in `dashbaord/src/layout/sidebarNav.tsx`:

| Entry | Path | module / action |
|---|---|---|
| Overview | `/courier` | `courier-delivery` / view |
| Ready to Ship | `/courier/ready` | `courier-delivery` / add |
| Shipments | `/courier/shipments` | `courier-delivery` / view |
| Needs Attention | `/courier/attention` | `courier-delivery` / edit |
| Returns | `/courier/returns` | `courier-return` / view |
| Payouts & COD | `/courier/payouts` | `courier-delivery` / view |
| Courier Settings | `/courier/settings` | `courier-merchant` / view (edit to save) |
| Integration Logs | `/courier/logs` | `courier-merchant` / view |

- Old routes `/create-courier-delivery`, `/courier-merchant-list`, `/update-merchant/:id`, `/courier-return-list` redirect to the new ones for one release, then are removed.
- All new routes wrapped `<ProtectedRoute module action>` **and** `<FeatureGate feature="couriers.steadfast">` except Settings (must be reachable to enable it).

## 2. Code organisation (matches house rules)

```
src/pages/Courier/                 thin page wrappers (PageMeta + PageBreadcrumb + component)
src/components/courier/
  api.ts                           typed endpoint functions (pattern: src/platform/endpoints.ts)
  queryKeys.ts                     ["courier", ...] keys
  types.ts                         Shipment, ShipmentEvent, Batch, ... (mirror API)
  shipmentMeta.ts                  status → label, tone, icon (like orderMeta.ts); return-progress labels; error code → text
  hooks/useShipments.ts, useShipment.ts, useBulkBatch.ts, useCourierSocket.ts
  settings/SteadfastSettings.tsx   reuses IntegrationForm + extra panels
  booking/BookOrderModal.tsx, BulkBookBar.tsx, BulkProgressModal.tsx
  detail/ShipmentDetail.tsx, TrackingTimeline.tsx, ShipmentActions.tsx
  returns/ReturnRequestModal.tsx, ReceiveReturnModal.tsx
  overview/CourierOverview.tsx, StatCards.tsx
  logs/IntegrationLogs.tsx
src/components/tables/CourierTable/
  ReadyToShipTable.tsx, ShipmentTable.tsx, AttentionTable.tsx, ReturnTable.tsx, PayoutTable.tsx
```

Legacy `CourierTable.tsx`, `CourierForm.tsx`, `CourierUpdate.tsx`, `CourierMerchantTable.tsx`, `CourierMerchantList.tsx`, `CourierReturnTable.tsx`, `CourierReturnList.tsx` are deleted in the retirement sprint.

## 3. Data fetching

- `@tanstack/react-query` with keys under `["courier", …]` (auto-namespaced by workspace in `queryClient`).
- Lists: cursor pagination with `useInfiniteQuery` + "Load more" (pattern: `AuditLogTable.tsx`), server-side filters — **not** the load-everything approach of `OrderTable`.
- Mutations: `useMutation` → on success `invalidateQueries(["courier","shipments"])`, `["courier","ready"]`, `["orders"]`, `["order", id]`.
- Bulk: `POST /shipments/bulk` → batch id → `useQuery(["courier","batch",id], {refetchInterval: 2000 while running})` + socket push.
- Errors: `showApiError(err, fallback)`; map `code` (e.g. `SHIPMENT_NOT_ELIGIBLE`, `COURIER_RATE_LIMITED` with `retryAt`, `COURIER_SUSPENDED`, `COURIER_ACCOUNT_RESTRICTED`, `RECALL_NOT_ALLOWED`) to friendly text in `shipmentMeta.ts`.
- Capabilities: `GET /courier-settings/steadfast` returns `capabilities` ([proposed-architecture §9](proposed-architecture.md#9-provider-capabilities)); actions such as Cancel and Recall are shown from these flags, not from a hard-coded provider name.

## 4. Realtime

`useCourierSocket()` subscribes to `courier:shipment-updated`, `courier:batch-progress`, `courier:integration-status`; on event → `queryClient.setQueryData` for the detail and `invalidateQueries` for lists (debounced 1 s). Always remove handlers with the **same function reference** (`socket.off(evt, handler)`) — the legacy table's `socket.off("orderPlaced")` bug (D12) must not be repeated.

## 5. Reused pieces

`Modal` (bottom sheet on mobile), `ComponentCard`, `PageBreadCrumb`, `ListEmptyState`, `MobileCardList`, `OptionsMenu`, `StatusPill` style rules, `SegmentControl` pattern, `OrderDateFilter`, `IntegrationForm`, `FeatureGate`, `usePermission`, `useIsMobile`, `OrderStickerModal` (add tracking code + barcode).

## 6. Order screens

- `OrderView.tsx`: replace the three `Field`s with a **Shipment panel**: status pill, consignment id, tracking code (copy + link to the shipment's `trackingLink` from SF), COD, delivery charge (when reported), last update, return progress, SF cancel-request notice, actions (Book / Refresh / Cancel request / Recall parcel), compact timeline.
- `OrderTable.tsx` row menu: add "Book with Steadfast" (eligible rows) and "View shipment"; add a courier status column (hidden on mobile).

## 7. Platform Console

`SellerDetailPage` keeps its integration grid; adds read-only **Courier health** (auth status, last success, last webhook) and a link to the seller's integration logs (platform endpoint).
