# API Matrix

> [API guide](README.md) · Every RedX call documented in S4 ([source](sources/courier-api-report-2026-12-22-redx.md) §4.2–4.3). Paths are relative to the base URL ([environments](03-base-urls-and-environments.md)).
> Status key: **S4** = seen in the portal docs, not yet called · **SBX** = to verify in the sandbox (Sprint 01 gate) · **USE** = used in v1 · **—** = not used in v1.

| # | Method | Path | Purpose | Velor operation name | Provider method | Kind | Status | v1 | Page |
|---|---|---|---|---|---|---|---|---|---|
| X1 | POST | `/parcel` | Create a parcel → `{tracking_id}` | `create_parcel` | `book()` | write | S4, SBX (types, weight unit) | USE | [create-parcel](endpoints/create-parcel.md) |
| X2 | PATCH | `/parcels` | Update a parcel; cancel is the documented example | `update_parcel` | `cancel()` (new) | write | S4, SBX (statuses allowed) | USE (cancel only) | [update-parcel](endpoints/update-parcel.md) |
| X3 | GET | `/parcel/track/{tracking_id}` | Tracking messages EN/BN with time | `parcel_track` | `getTracking()` | read | S4 | USE | [tracking](endpoints/tracking.md) |
| X4 | GET | `/parcel/info/{tracking_id}` | Parcel details: `status`, `charge`, `parcel_weight`, `pickup_location` | `parcel_info` | `getStatus()` | read | S4, SBX (weight read-back) | USE | [parcel-info](endpoints/parcel-info.md) |
| X5 | GET | `/areas` (`?post_code=` or `?district_name=`) | Delivery areas with `id`, `name`, `post_code`, `division_name`, `zone_id` | `areas` | `listAreas()` (new) | read | S4, SBX (unfiltered size) | USE | [areas](endpoints/areas.md) |
| X6 | POST | `/pickup/store` | Create a pickup store | `create_pickup_store` | `createPickupStore()` (new) | write | S4 | USE (from settings) | [pickup-stores](endpoints/pickup-stores.md) |
| X7 | GET | `/pickup/stores` | List pickup stores | `pickup_stores` | `listPickupStores()` (new) | read | S4 | USE (+ connection test) | [pickup-stores](endpoints/pickup-stores.md) |
| X8 | GET | `/pickup/store/info/{pickup_store_id}` | One pickup store | `pickup_store_info` | `getPickupStore()` (new) | read | S4 | USE (validate default store) | [pickup-stores](endpoints/pickup-stores.md) |
| X9 | GET | `/charge/charge_calculator` | `deliveryCharge`, `codCharge` for areas, COD, weight (g) | `charge_calculator` | `quoteCharge()` (new) | read | S4 | USE (estimate) | [charge-calculator](endpoints/charge-calculator.md) |
| W1 | POST (inbound) | seller-configured callback URL | Status update, JSON body | — | `parseWebhook()` | inbound | S4 (no signature) | USE (poll trigger) | [webhooks](webhooks/README.md) |

S4 says "11 documented calls"; the report lists the nine above. The two not itemised are not named anywhere in S4 (RU24). Nothing here is invented to fill the gap.

## Not available (S4 §4.4)

Bulk create · lookup by invoice · parcel list · payment / balance / payout · return request · webhook test button · error codes · rate limits.

## Capability flags for `redxProvider.capabilities()`

| Flag | Value | Reason |
|---|---|---|
| `cancel` | `true` | X2 |
| `sandbox` | `true` | Sandbox base URL + token |
| `bulk` / `bulkMax` | `"none"` / `0` | No bulk API; the shared bulk worker sends singles |
| `returnRequest` | `"none"` | No return request API; reverse `type` out of v1 |
| `chargeQuote` | `true` | X9 |
| `balance` / `payouts` | `false` / `false` | Not in S4 |
| `webhookAuth` | `"urlToken"` | Token in the callback URL |
| `weightUnit` | `"g"` (default, platform-switchable to `"kg"`) | RU1 |
| `reconcileByInvoice` (new) | `false` | No lookup by invoice |
| `areas` (new) | `"required"` | `delivery_area_id` |
| `pickupStores` (new) | `"api"` | X6–X8 |
