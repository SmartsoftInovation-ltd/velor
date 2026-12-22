# Component Design (Pathao)

> Back to [README](../README.md). Shared components: [../../steadfast/06-ui-ux/component-design.md](../../steadfast/06-ui-ux/component-design.md).

| Component | Props | Notes |
|---|---|---|
| `PathaoSettings` | — (reads `/courier/settings/pathao`) | Wraps `IntegrationForm` (`pages/Settings/StoreSettings/IntegrationForm.tsx`) for the fields; adds `StorePicker`, `WebhookPanel`, `GoLiveChecklist` |
| `StorePicker` | `value`, `onChange`, `disabled` | Loads `/courier/settings/pathao/stores`; shows inactive stores disabled with "awaiting approval" |
| `WebhookPanel` | `url`, `lastWebhookAt`, `secretsSet` | Copy button; relative time |
| `GoLiveChecklist` | `state` | Items 2 and 3 are self-declared ticks stored in settings (`checklist` object) because Pathao has no API to read them |
| `LocationPicker` | `provider`, `value{cityId,zoneId,areaId}`, `onChange`, `suggestedCityName` | Cascading; area optional; disabled areas without home delivery |
| `ChargeQuote` | `input` | Debounced 500 ms; "Quote unavailable" on error |
| `WeightInput` | `value`, `min=0.5`, `max=10`, `unit="kg"` | From capabilities `weightUnit` |
| `ResolveBookingDialog` | `shipment` | PTH-004 actions |
| `ProviderBadge` | `provider`, `environment` | SANDBOX badge |
