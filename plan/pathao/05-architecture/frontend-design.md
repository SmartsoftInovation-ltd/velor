# Frontend Design (Pathao delta)

> Phase 3 · Back to [README](../README.md). Shared pages, hooks and state: [../../steadfast/05-architecture/frontend-design.md](../../steadfast/05-architecture/frontend-design.md).

| Area | Change |
|---|---|
| `types.ts` | `Shipment.provider: "steadfast" \| "pathao"`; `CourierCapabilities` gains `statusSource`, `locations`, `stores`, `bulk: … \| "queued"`; new `PathaoDestination`, `PathaoStore`, `ChargeQuote`; `ShipmentFlags` gains `deliveryFailed`, `exchange`, `awaitsReturn`; `returnProgress` widened to a provider-neutral `{stage, returnConsignmentId?, returnType?}` |
| `shipmentMeta.ts` | `unknown_booking` label becomes provider-neutral ("Checking with courier") with the provider name injected; Pathao return stages labels |
| `components/courier/PathaoSettings.tsx` | New card next to `SteadfastSettings.tsx`, reusing `IntegrationForm`; adds store picker and webhook checklist ([configuration-ui](../09-dashboard-api-integration/configuration-ui.md)) |
| `components/courier/LocationPicker.tsx` | City → zone → area cascading selects; react-query keys `["courier-loc","pathao",level,parentId]`, `staleTime` 24 h |
| `components/courier/ChargeQuote.tsx` | Debounced quote display |
| Book modal | Renders store, weight, item type, speed, `LocationPicker`, `ChargeQuote` when capabilities say so |
| Needs attention | New reason `unconfirmed-booking` with "Found it" / "Not in Pathao" actions |
| `integrationMeta.tsx:100-115` | Platform Console: environment select replaces base URL; new fields |
