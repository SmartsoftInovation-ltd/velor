# Codebase Conventions

> Phase 1 · The full list is in the [Steadfast plan](../../steadfast/01-project-discovery/codebase-conventions.md) and applies unchanged. Below: the conventions a RedX developer most often needs, and the RedX-specific ones.

## Same as Steadfast (link, do not re-read)

CommonJS, 2-space indent, double quotes; `asynchandeler` + `customError(message, status, code)` + `apiResponse`; Joi validation; `tenantPlugin` on every tenant model (use `partialFilterExpression`, never `sparse`); `tenantAwareQueue` / `tenantJob` for jobs; `runForTenant` / `runAsPlatform`; `cache.util` keys `t:<tenantId>:…` for tenant data and `p:…` for platform data; react-query + `axiosSecure` in the dashboard; `IntegrationForm` for settings forms.

## RedX-specific conventions

| Rule | Why |
|---|---|
| Provider code lives in `backend/src/service/couriers/providers/redx/`; no Mongo, no models, no `axios` outside `redxClient.js` | Same layering as `providers/steadfast/*` (coding-guidelines Must #4 in the Steadfast plan) |
| Log lines are `[Courier:redx] <operation> <httpStatus|ERR> <ms>ms shipment=<id|->` through `courierLog.logCall` | One format, no header ever printed |
| Redis keys for RedX reference data (areas) are platform keys `p:courier:redx:<env>:areas:<filter>`; merchant-specific data (charge quotes, pickup stores) is tenant data `t:<tenantId>:courier:redx:…` | Areas are the same for every merchant; charges and stores may not be |
| Every RedX value that differs by environment carries `environment: "sandbox"|"live"` | Sandbox and live tokens and parcels must never mix ([RDX-004](../11-risk-and-decisions/architecture-decisions.md)) |
| RedX operation names in logs and `CourierApiLog`: `create_parcel`, `update_parcel`, `parcel_info`, `parcel_track`, `areas`, `pickup_stores`, `pickup_store_info`, `create_pickup_store`, `charge_calculator` | Stable names for dashboards and tests |
| Weight inside Velor is always **grams** (integer); only `redxMapper` converts | One unit internally; RedX unit unverified (RU1) |
