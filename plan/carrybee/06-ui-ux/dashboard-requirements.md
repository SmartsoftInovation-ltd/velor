# Dashboard Requirements (CarryBee delta)

> Phase 4 · Shared navigation, screens, status presentation and copy rules: [Steadfast dashboard-requirements](../../steadfast/06-ui-ux/dashboard-requirements.md).

## 1. Navigation

No new menu item. Courier Settings gains a CarryBee card; Shipments, Needs Attention and Returns gain a **Courier** filter (All / Steadfast / CarryBee) and a **Sandbox** toggle (hidden unless the tenant has sandbox shipments).

## 2. Per-screen additions

| Screen | CarryBee additions |
|---|---|
| Courier Settings | CarryBee card: environment, credentials, test, checklist, stores, webhook, defaults |
| Ready to Ship | courier chooser when two are connected; "Location not resolved" warning icon per row |
| Book modal | store, delivery speed, product type, weight (g) with source, location row (auto + Change), COD rounding note |
| Bulk progress | item state "Waiting for CarryBee" (submitted); chunk counter; "Booking one by one (webhook not connected)" note in fallback |
| Shipment detail | fees (delivery, COD fee), collected, paid invoice id, attempts, rider, reason; actions Cancel / Return pickup / Exchange by capability; parent/child shipment links |
| Needs Attention | reasons `pickup_failed`, `delivery_failed_repeated`, `unknown_status`, `location_not_confirmed`, `bulk_no_result`, `cancel_refused`, `webhook_failed_signature` |
| Returns | tabs include reverse pickups and exchanges |
| Platform console | CarryBee health card + "Promote signature mode" (superadmin) |

## 3. Status presentation

Shared statuses and tones. Under the status pill, the raw CarryBee event in plain words (for example "At the delivery hub"), from `PROVIDER_STATUS_LABELS_CARRYBEE`. Sandbox shipments carry a grey "Sandbox" tag.

## 4. Copy rules (CarryBee)

- Say "CarryBee", never "the courier", when the action is CarryBee-specific.
- Weight is always shown with the unit: "750 g", "1.2 kg" (display only; sent in grams).
- Never show raw CarryBee error messages; use our text table.
- "Cancel requested" until CarryBee confirms; never "Cancelled" after the 202 alone.
