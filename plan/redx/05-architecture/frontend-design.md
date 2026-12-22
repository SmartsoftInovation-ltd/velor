# Frontend Design (RedX delta)

> Phase 3 · Shared design: Steadfast [frontend-design](../../steadfast/05-architecture/frontend-design.md). Screens: [wireframes](../06-ui-ux/wireframes.md).

| Piece | File (dashboard, `dashbaord/src/`) | Notes |
|---|---|---|
| RedX connection card | `components/courier/RedxSettings.tsx` | Copy of `SteadfastSettings.tsx` pattern: `IntegrationForm` with the owner-editable schema from `GET /courier/settings/redx`; plus mode switch, default pickup store select, webhook URL panel |
| Pickup store picker / create dialog | `components/courier/redx/PickupStoreSelect.tsx`, `CreatePickupStoreDialog.tsx` | react-query key `["redx", env, "pickup-stores"]` |
| Area picker | `components/courier/redx/AreaPicker.tsx` | Combobox: suggestions (history, post code), search over the cached list; key `["redx", env, "areas", filter]`, `staleTime` 24 h |
| Charge estimate | `components/courier/redx/ChargeEstimate.tsx` | Debounced 500 ms; hidden when any input is missing |
| Book modal (shared) | provider tab "RedX" shows area, pickup store, weight, closed box, estimate | Fields come from `capabilities()` (`areas`, `pickupStores`, `chargeQuote`) so the modal does not branch on the name |
| Unknown booking resolver | `components/courier/UnknownBookingPanel.tsx` (shared, shown when `capabilities.reconcileByInvoice === false`) | "I found it" / "Not booked at RedX" |
| Test badge | shared shipment row/detail | `environment === "sandbox"` → grey "Test" pill |
| Types | `components/courier/types.ts` | Add `RedxStatus`, `RedxDeliveryType`, `Environment`, capability fields |
| Meta | `components/courier/shipmentMeta.ts` | `unknown_booking` label → "Checking with the courier" (currently "Checking with Steadfast") |
| Legacy cleanup | `CourierForm.tsx:17`, `CourierUpdate.tsx:14`, `tables/CourierTable/CourierTable.tsx:194` | Remove "RedX" |

Permissions: `courier-merchant` (settings, stores), `courier-delivery` (book, cancel, areas, quote), unchanged slugs (shared ADR-012).
