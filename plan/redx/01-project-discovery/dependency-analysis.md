# Dependency Analysis — What RedX Touches

> Phase 1 · The Steadfast plan's [dependency analysis](../../steadfast/01-project-discovery/dependency-analysis.md) covers every reader of `Order.courier` and the legacy courier code. RedX adds no new reader of `Order.courier`; it writes it through the shared `ShipmentService` like Steadfast.

## Files RedX changes or adds

| File | Change | Risk | Sprint |
|---|---|---|---|
| `backend/src/service/couriers/providers/CourierProvider.js` | Additive: new not-supported methods (`cancel`, `listAreas`, `listPickupStores`, `getPickupStore`, `createPickupStore`, `quoteCharge`), new capability flags, optional 2nd arg to `mapStatus` | Low: Steadfast keeps the defaults; its tests must stay green | 01 |
| `backend/src/service/couriers/providers/index.js` | `BUILT_IN.redx` | Low | 01 |
| `backend/src/service/couriers/providers/redx/*` | New | — | 01 |
| `backend/src/service/couriers/courierLog.js` | Add `api-access-token` to `SECRET_KEY`, `customer_phone` to `PHONE_KEYS` | Low (pure; unit tested) | 01 |
| `backend/src/settings/definitions.js` | New `redx` section | Low | 00 |
| `backend/src/settings/settings.service.js` | `getFeatures().couriers.redx`; `getWebhookUrls().redx` (token never included) | Low; platform webhook page reads it | 00 |
| `backend/src/settings/testers.js` | `redx` tester (`GET /pickup/stores`) | Low | 00 |
| `backend/src/controller/courierSettings.controller.js` | `COURIERS = ["steadfast", "redx"]`; webhook-token endpoint; pickup-store and area proxies | Medium: shared controller | 00 / 02 |
| `backend/src/routes/api/courier.api.js` | New routes under `/courier/redx/*` | Low | 02 |
| `backend/src/routes/api/hooks.api.js` | `POST /redx/:webhookKey` | Low | 04 |
| `backend/src/app.js` | Morgan format that strips `token=` from `/hooks/` URLs | Medium: every request log line | 04 (before the URL is shared) |
| Shared `Shipment` model (Steadfast Sprint 2) | `provider` enum + `redx`; new optional fields `environment`, `destination`, `pickupStore`, `weightGrams`, `declaredValue`, `cancelRequest.providerAccepted` | Medium: coordinate with the Steadfast Sprint 2 owner | 02 |
| `backend/tests/integration/courierSettings.test.js:127` | Change the "unknown courier" probe from `redx` | Low | 00 |
| `dashbaord/src/components/courier/RedxSettings.tsx` | New card | — | 00 |
| `dashbaord/src/pages/Courier/Courier.tsx` | Mount the card | Low | 00 |
| `dashbaord/src/components/courier/CourierForm.tsx:17`, `CourierUpdate.tsx:14`, `tables/CourierTable/CourierTable.tsx:194` | Remove RedX from legacy lists | Low | 00 |
| `dashbaord/src/components/courier/shipmentMeta.ts` | `unknown_booking` label "Checking with Steadfast" → "Checking with the courier" (or per provider) | Low | 02 |

## Not touched

Pathao code, legacy Steadfast code (`SteadFastCourier.js`), `Order` schema, storefront (`frontend/`), stock logic. Profit rules (`.claude/rules/profit-calculation.md`) are unaffected: courier delivery charges are not part of sale profit.
