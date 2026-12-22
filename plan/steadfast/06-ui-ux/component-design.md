# Component Design

> Phase 4 · New components and the existing ones they build on. Folder layout in [frontend-design.md §2](../05-architecture/frontend-design.md#2-code-organisation-matches-house-rules).

| Component | Props (key) | Built from | Notes |
|---|---|---|---|
| `ShipmentStatusPill` | `status`, `providerStatus?`, `size` | status pill rule (`rounded-full ring-1` + dot) | Tones from `shipmentMeta.ts`; secondary raw status text optional |
| `HealthBadge` | `health` | StatusPill style | Connected / Auth failed / Restricted / Locked out / Not configured / Disabled / Paused |
| `CourierAuthBanner` | — (reads settings query) | `Alert` | Shown on every courier page when auth failed, restricted, locked out (with end time) or Steadfast suspended |
| `SteadfastSettings` | — | `IntegrationForm` (section `steadfast`), `ComponentCard`, `SegmentedPicker`, `Switch`, `TextArea` | Masked secrets reuse IntegrationForm's Replace/Remove |
| `WebhookPanel` | `url`, `token`, `onGenerate`, `lastSignedWebhookAt` | `ComponentCard`, copy button | Token reveal once in a `Modal`; note that SF keeps one callback URL per account |
| `ReadyToShipTable` | `filters`, `selection`, `onBook` | `Table` + `colgroup`, `MobileCardList`, `Checkbox` | Ineligible rows show reason chip; row action `size-10` accent button |
| `BulkBookBar` | `count`, `onBook`, `onClear` | sticky bar (like `MobileActionBar`) | Disabled > 500 |
| `BookOrderModal` | `orderId`, `onDone` | `Modal` (sheet on mobile), `InputField`, `TextArea`, `SegmentedPicker` | Calls preview then book; shows field errors |
| `BulkConfirmModal` / `BulkProgressModal` | `orderIds` / `batchId` | `Modal`, progress bar div | Progress from batch query + socket |
| `ShipmentTable` | `query` | `Table`, `MobileCardList`, `OptionsMenu` | Date column stacked date + time with seconds (date-time-columns skill) |
| `StatusTabs` | `counts`, `value`, `onChange` | `SegmentControl` pattern (local in OrderTable — extract to `components/common/SegmentControl.tsx`) | Scrollable on mobile |
| `ShipmentDetail` | `shipmentId` | `Modal` side variant / full-screen sheet | Info grid + timeline + actions |
| `TrackingTimeline` | `events`, `compact?` | list with dots | Internal events toggle; relative + absolute time |
| `ShipmentActions` | `shipment` | `OptionsMenu`, row buttons | Driven by `shipment.actions` flags |
| `CancelRequestModal`, `RecallModal` (was `ReturnRequestModal`), `ReceiveReturnModal` | `shipment` | `Modal` | Recall: reason ≤ 500, shows SF refusal reason; Receive validates qty ≤ sent |
| `ShipmentFlags` | `shipment` | small pills | Cancel requested / SF cancel request / Recall / Coming back (table in dashboard-requirements §3) |
| `ServiceAlert` | `alert` | `Alert` (info) | Steadfast `service_alert` text on booking result and detail |
| `AttentionTable` | — | grouped lists | Reason chips |
| `PayoutTable`, `CodSummary` | range | `Table`, stat cards | CSV via `F4 format=csv` |
| `CourierOverview`, `StatCard` | range | `ComponentCard`, ApexCharts | Same chart config as existing reports |
| `IntegrationLogs`, `JsonViewer` | type | `Table`, `<pre>` | No `dangerouslySetInnerHTML` |
| `ShipmentPanel` (OrderView) | `orderId` | `ComponentCard` | Replaces 3 `Field`s |
| `useCourierSocket` | — | `getSocket()` | Named handlers, proper `off` |

## Shared helpers

- `shipmentMeta.ts`: `STATUS_META[status] = {label, tone, icon}`, `ERROR_COPY[code]`, `formatTaka()` (reuse `taka()` from `orderMeta.ts`).
- `maskPhone()` for logs.
- Extract `SegmentControl` from `OrderTable.tsx` into `components/common/` (small refactor, needed twice).

## Testing (vitest)

Each component gets a `*.test.tsx` next to it: renders states (loading/empty/error), permission-hidden actions, socket handler cleanup, bulk limit 500, COD reason required.
