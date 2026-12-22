# Frontend Design (CarryBee delta)

> Phase 3 · Shared design (placement, react-query, realtime, order screens): [Steadfast frontend-design](../../steadfast/05-architecture/frontend-design.md).

## 1. Placement

| Screen | Where | New or shared |
|---|---|---|
| CarryBee settings card (credentials, environment, test) | `pages/Courier/Courier.tsx`, below `SteadfastSettings` (line 31) | new `components/courier/carrybee/CarryBeeSettings.tsx` reusing `IntegrationForm` |
| Store panel | inside the CarryBee card | new `CarryBeeStores.tsx`, `CarryBeeStoreForm.tsx` |
| Webhook panel | inside the CarryBee card | new `CarryBeeWebhook.tsx` |
| Go-live checklist | top of the CarryBee card | new `CarryBeeChecklist.tsx` |
| Location picker | book modal, reverse pickup modal, store form | new `CarryBeeLocationPicker.tsx` |
| Book modal / bulk / shipments / detail | shared (Steadfast Sprints 3-4) | provider-aware fields shown by capabilities |
| Cancel, Return pickup, Exchange modals | shared shipment detail | new modals, shown by capabilities |

## 2. Code organisation

`dashbaord/src/components/courier/carrybee/` for CarryBee-only components; `services/courier/carrybee.ts` for API calls; shared types in `components/courier/types.ts` with `CourierName = "steadfast" | "carrybee"` (gap G10).

## 3. Data fetching

| Query key | Source | staleTime |
|---|---|---|
| `["courier-settings","carrybee"]` | `GET /courier/settings/carrybee` | 0 |
| `["carrybee","stores"]` | `GET /courier/carrybee/stores` | 60 s |
| `["carrybee","cities"]` | `GET …/locations/cities` | 24 h |
| `["carrybee","zones",cityId]` | `GET …/cities/:id/zones` | 24 h |
| `["carrybee","areas",cityId,zoneId]` | `GET …/areas` | 24 h |
| `["carrybee","suggest",q]` | `GET …/locations/suggest?q=` | 5 min, debounced 300 ms, enabled when `q.length >= 3` |

## 4. Capability-driven UI

The dashboard reads `capabilities` from the shipment DTO / settings view and never checks `provider === "carrybee"` for behaviour (only for labels and the logo):

| Capability | UI |
|---|---|
| `locations: "ids"` | location row in the book modal |
| `weightUnit: "g"` | weight field in grams with the source ("from order", "default") |
| `cancel: true` | "Cancel shipment" calls the API |
| `reversePickup` | "Return pickup" / "Collect from customer" |
| `exchange` | "Exchange" |
| `stores` | store selector in the book modal |
| `sandbox` | environment switch, "Sandbox" tags |

## 5. Labels

`shipmentMeta.ts` gets `providerLabel(provider)` ("Steadfast", "CarryBee") and templated texts: "Checking with {courier}", "Connect your {courier} account…". CarryBee raw event labels in `PROVIDER_STATUS_LABELS_CARRYBEE` (25 entries, plain English, for example `order.received-at-last-mile-hub` → "At the delivery hub").
