# Component Design (CarryBee)

> Phase 4 · Shared components and helpers: [Steadfast component-design](../../steadfast/06-ui-ux/component-design.md).

| Component | Props | Notes |
|---|---|---|
| `CarryBeeSettings` | - | Container; queries settings, stores, health; renders the parts below |
| `CarryBeeChecklist` | `{state}` | 4 steps; "Switch to Live" opens a confirm explaining that values are cleared |
| `CarryBeeEnvironmentSwitch` | `{value, onChange, disabled}` | Confirm dialog; PATCH `environment` |
| `CarryBeeStores` | `{stores, defaultId, canEdit}` | Radio list; unapproved rows disabled with a tooltip |
| `CarryBeeStoreForm` | `{outlets, onCreated}` | Client validation mirrors Joi; uses `CarryBeeLocationPicker` with `requireArea` |
| `CarryBeeWebhook` | `{url, secretSet, headerSet, health}` | Copy button; "Generate new secret" shows the value once in a reveal box with copy |
| `CarryBeeLocationPicker` | `{value, onChange, requireArea?, requireZone?}` | Cascading selects + search box (≥ 3 chars); keyboard accessible combobox |
| `WeightField` | `{grams, source, max: 25000}` | Shared, unit-aware; used by CarryBee and future couriers |
| `CancelShipmentModal`, `ReversePickupModal`, `ExchangeModal` | `{shipment}` | Shared, shown by capability |

## Tests (vitest)

- Settings: secrets never rendered; environment switch confirm; checklist states.
- Store form: limits, location required, error mapping from 422 `fields`.
- Location picker: zones load only after a city; suggestion fires at 3 chars.
- Book modal: weight source text, COD rounding note, location warning.
- Labels: every CarryBee event has a label; unknown → "Needs attention".
