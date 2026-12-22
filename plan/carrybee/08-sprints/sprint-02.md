# Sprint CB-2 — Settings, stores, locations, single booking

> Depends on CB-1 and Steadfast Sprint 2 (Shipment core). If Steadfast Sprint 2 is not done, this sprint builds the shared models from the [database design](../05-architecture/database-design.md) including the CarryBee fields.

## Tasks by area

| Area | Task | Ref |
|---|---|---|
| BE | `carrybee` settings section; `getFeatures`; `getWebhookUrls`; `COURIERS += carrybee`; tester (E7) with 401/403 texts; environment-switch clearing rule | database-design §1, FR-CB-CM-1..3 |
| BE | `POST /courier/settings/carrybee/webhook-secret` (generate, show once, keep previous 48 h) | FR-CB-CM-6 |
| BE | `carrybeeStore.service` + routes: list, create (guard, create → list → match), default; nightly refresh job | stores, FR-CB-CM-4/5 |
| BE | Location routes + cache (platform lists, tenant address cache) | location |
| BE | Shipment schema CarryBee fields + index change (`kind: "forward"` in the active-order partial) | G11 |
| BE | ShipmentService `prepare` (location, weight, store) and CarryBee single booking + reconcile | FR-CB-SH-1..3, 6 |
| FE | `CarryBeeSettings`, `CarryBeeChecklist`, environment switch, `CarryBeeStores`, `CarryBeeStoreForm`, `CarryBeeLocationPicker` | wireframes §1-2 |
| FE | Book modal CarryBee fields (store, speed, product type, weight, location, COD note) | wireframes §3 |
| QA | Integration tests T1-T6, T18, T19; sandbox: create a store, book one order from the UI | testing-strategy |

## Acceptance

- A seller completes CW1 steps 1-2 and books one sandbox order from the dashboard; the shipment shows consignment ID, fees, location source and weight source.
- Retrying a timed-out booking never creates a second sandbox order (checked in the CarryBee sandbox portal).
- Tenant isolation tests for settings, stores and address cache pass.

## Risks

Store approval in the sandbox may need CarryBee staff (CU15): ask CarryBee at sprint start. Location matching quality unknown (CU12, CU27): track the share of bookings with `location.source = "none"`.
