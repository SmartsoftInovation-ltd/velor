# Component Design (RedX)

> Phase 4 · Shared components: Steadfast [component-design](../../steadfast/06-ui-ux/component-design.md).

| Component | Props | Data | States |
|---|---|---|---|
| `RedxSettings` | — | `GET/PATCH /courier/settings/redx`, `POST …/test`, `POST …/webhook-token` | loading, not connected, connected (sandbox/live), token rejected, expiring |
| `PickupStoreSelect` | `environment`, `value`, `onChange` | `GET /courier/redx/pickup-stores?env=` | loading, empty ("Add a store"), error |
| `CreatePickupStoreDialog` | `environment`, `onCreated` | `POST /courier/redx/pickup-stores` | idle, saving, field errors |
| `AreaPicker` | `environment`, `postCode`, `city`, `phone`, `value`, `onChange` | `GET /courier/redx/areas` | suggestions, searching, none found, error (stale list used) |
| `ChargeEstimate` | `environment`, `pickupAreaId`, `deliveryAreaId`, `weightGrams`, `codAmount` | `GET /courier/redx/charge-quote` | hidden, loading, value, unavailable |
| `UnknownBookingPanel` (shared) | `shipment` | `POST /shipments/:id/resolve` | idle, attaching, done |
| `CancelShipmentDialog` (shared) | `shipment` | `POST /shipments/:id/cancel-request` | idle, sending, accepted, refused |
| `EnvironmentPill` | `environment` | — | "Test" only for sandbox |

Booking-modal sections are chosen from `capabilities()` (`areas`, `pickupStores`, `chargeQuote`), so adding CarryBee later reuses the same components.
