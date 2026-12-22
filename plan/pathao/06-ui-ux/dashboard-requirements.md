# Dashboard Requirements (Pathao)

> Back to [README](../README.md). Shared screens (Overview, Ready to Ship, Shipments, Needs attention, Returns, Logs, Order panel) and design rules: [../../steadfast/06-ui-ux/dashboard-requirements.md](../../steadfast/06-ui-ux/dashboard-requirements.md). Pathao uses them all; this page lists only the Pathao-specific parts, driven by capabilities, not by provider name.

| Screen | Pathao-specific requirement |
|---|---|
| Courier Settings → Pathao card | Environment select; client id, client secret, login email, password; store picker; webhook URL + Secret + integration secret; go-live checklist; last webhook time; token status ("Connected — token valid for 4 days") |
| Book modal | Store, weight (kg), item type, delivery speed, quantity, city/zone/area, quote, COD integer note ("Rounded from ৳1,249.50") |
| Bulk modal | Same defaults for all; per-item weight override not in v1; warning "Orders without a zone use Pathao's address matching" |
| Shipments list | Provider column; SANDBOX badge; Pathao consignment id |
| Shipment detail | Timeline of events with `reason`; delivery fee (quote vs actual); collected amount; payment invoice id; return consignment id |
| Needs attention | Reasons: `unconfirmed-booking` (actions Found it / Not in Pathao), `pickup-failed`, `delivery-failed`, `webhook-unhealthy`, `store-inactive` |
| Returns | Tabs show Pathao return stages: Returning (return id created / in transit), Returned (to receive) |
| Hidden for Pathao | Recall parcel, Balance, Payouts (capabilities false) |
