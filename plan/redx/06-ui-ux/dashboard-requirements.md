# Dashboard Requirements (RedX)

> Phase 4 · Shared screens and rules: Steadfast [dashboard-requirements](../../steadfast/06-ui-ux/dashboard-requirements.md). RedX adds or changes:

| Screen | Change for RedX |
|---|---|
| Courier page (`pages/Courier/Courier.tsx`) | New **RedX** card under the Steadfast card; legacy "Other couriers" form no longer lists RedX |
| RedX card | Enable, Mode (Sandbox/Live segmented control), Sandbox token, Live token, Test connection, Default pickup store (+ Add store), Default weight (g), Closed box default, Webhook URL panel (Generate/Rotate, last received, rejected count), token expiry line |
| Book modal | Courier choice shows RedX when enabled; RedX section: Area (required), Pickup store, Weight (g), Declared value, Closed box, Instruction, Estimate line |
| Ready to ship / bulk | RedX bulk shows "Needs area" count before starting and a list after |
| Shipments list | "Test" pill on sandbox shipments; filter "Show test shipments" (off by default) |
| Shipment detail | Tracking id, environment, area, pickup store, estimate vs actual charge, Cancel button (when allowed), "Cancel requested" state, Unknown-booking resolver, Bangla toggle for timeline text |
| Needs attention | New reasons: `area_change`, `unknown_booking` older than 24 h, `paid_unexpected`, `cod_changed`, unrecognised RedX status |

Copy rules: plain English, name RedX explicitly ("RedX rejected the access token"), never show raw HTTP codes to sellers, always say what to do next.
