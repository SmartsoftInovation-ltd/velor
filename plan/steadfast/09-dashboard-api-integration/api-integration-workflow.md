# API Integration Workflow (dashboard side)

> Phase 4 · How the dashboard talks to the courier endpoints. Conventions from [codebase-conventions.md](../01-project-discovery/codebase-conventions.md#dashboard).

## 1. Service organisation

```ts
// dashbaord/src/components/courier/api.ts   (typed, no React)
import axiosSecure from "../../hooks/useAxiosSecure";
import type { Shipment, Paged, BatchStatus, SteadfastSettings } from "./types";

const data = <T,>(p: Promise<{ data: { data: T } }>) => p.then((r) => r.data.data);

export const courierApi = {
  settings:   () => data<SteadfastSettings>(axiosSecure.get("/courier-settings/steadfast")),
  saveSettings: (patch: Partial<SteadfastSettingsPatch>) => data(axiosSecure.patch("/courier-settings/steadfast", patch)),
  test:       () => data<TestResult>(axiosSecure.post("/courier-settings/steadfast/test")),
  ready:      (q: ReadyQuery) => data<Paged<ReadyOrder>>(axiosSecure.get("/shipments/ready", { params: q })),
  preview:    (body: BookBody) => data<Preview>(axiosSecure.post("/shipments/preview", body)),
  book:       (body: BookBody) => data<Shipment>(axiosSecure.post("/shipments", body)),
  bulk:       (orderIds: string[]) => data<BulkStart>(axiosSecure.post("/shipments/bulk", { orderIds })),
  batch:      (id: string) => data<BatchStatus>(axiosSecure.get(`/shipments/batches/${id}`)),
  list:       (q: ShipmentQuery) => data<Paged<Shipment>>(axiosSecure.get("/shipments", { params: q })),
  // … one function per endpoint in internal-api-contracts.md
};
```

```ts
// dashbaord/src/components/courier/queryKeys.ts
export const ck = {
  all: ["courier"] as const,
  settings: () => [...ck.all, "settings"] as const,
  ready: (q: object) => [...ck.all, "ready", q] as const,
  shipments: (q: object) => [...ck.all, "shipments", q] as const,
  counts: (q: object) => [...ck.all, "counts", q] as const,
  shipment: (id: string) => [...ck.all, "shipment", id] as const,
  events: (id: string) => [...ck.all, "events", id] as const,
  batch: (id: string) => [...ck.all, "batch", id] as const,
  byOrder: (orderId: string) => [...ck.all, "by-order", orderId] as const,
};
```

## 2. Data fetching rules

| Data | Hook | staleTime | Refetch |
|---|---|---|---|
| Settings | `useQuery(ck.settings())` | 30 s | after save/test |
| Ready list | `useInfiniteQuery(ck.ready(q))` | 15 s | after book/bulk |
| Shipment list | `useInfiniteQuery(ck.shipments(q))` | 30 s | socket events (debounced) |
| Counts | `useQuery(ck.counts(q))` | 30 s | socket events |
| Detail | `useQuery(ck.shipment(id))` | 15 s | socket `setQueryData` |
| Timeline | `useQuery(ck.events(id))` | 5 min | refresh action |
| Batch | `useQuery(ck.batch(id), {refetchInterval: running ? 2000 : false})` | 0 | socket |

## 3. Cache invalidation

| Mutation | Invalidate |
|---|---|
| book / retry | `ck.ready`, `ck.shipments`, `ck.counts`, `ck.byOrder(orderId)`, `["orders"]`, `["order", orderId]` |
| bulk start | `ck.ready`; batch query takes over |
| batch completed (socket) | `ck.shipments`, `ck.counts`, `["orders"]` |
| cancel-request / recall (return-request) / receive | `ck.shipment(id)`, `ck.events(id)`, `ck.shipments`, `["order", orderId]` |
| save settings | `ck.settings`; also `["me"]` (features) when `enabled` toggles |

## 4. Form validation (client side, mirrors server)

Book modal: COD number 0–1,000,000; reason required when COD differs from computed; note ≤ 480 chars with counter; address ≤ 490 and phone 11 digits `01…` checked before submit (Steadfast would truncate silently). Recall modal: reason ≤ 500 with counter. Settings: keys non-empty when replacing; default note ≤ 200. Server errors (`fields`) are shown under the matching input.

## 5. Loading / error / empty

- Lists: skeleton rows (`TableSkeleton` pattern), inline error with "Try again", `ListEmptyState` with a contextual hint ("No orders ready — confirm orders first").
- Mutations: buttons show spinner + disabled; toast on success; `showApiError` on failure, with `code`-specific copy from `shipmentMeta.ts` (`COURIER_RATE_LIMITED` shows `retryAt`; `COURIER_SUSPENDED` shows Steadfast's alert; `RECALL_NOT_ALLOWED` shows Steadfast's reason). A booking that returns `serviceAlert` shows a success toast plus the alert.
- `COURIER_NOT_CONFIGURED` anywhere → banner linking to Courier Settings.
- `COURIER_AUTH_FAILED` → red banner on all courier pages until health is ok (driven by `courier:integration-status`).

## 6. Bulk actions

Selection state lives in the table (Set of order ids, max 500, "select all on this page"). Sticky `BulkBookBar` shows count + "Book N with Steadfast". After start, `BulkProgressModal` shows progress; closing it keeps the job running and a toast links back.

## 7. Permission checks

`usePermission("courier-delivery","add")` hides book buttons; server `actions` flags on each shipment decide row actions; routes use `ProtectedRoute`. UI checks are convenience only — the API enforces.

## 8. Tracking refresh and realtime

`useCourierSocket` mounted once in `AppLayout` when `features.couriers.steadfast` is on. Manual refresh button on detail (rate-limited server-side; button disabled 60 s after use).
