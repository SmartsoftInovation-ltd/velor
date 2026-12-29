# Pickup stores — POST /pickup/store, GET /pickup/stores, GET /pickup/store/info/{id}

> [API matrix](../api-matrix.md) X6–X8 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md), finding row 14.

## POST /pickup/store

Required: `name`, `phone`, `address` (strings), `area_id` (integer, from `/areas`).

```json
{"id":1,"name":"Test Pickup Store","address":"<redacted>","area_name":"Mohammadpur(Dhaka)","area_id":1,"phone":"<redacted>"}
```

## GET /pickup/stores

Returns `pickup_stores[]` with the fields above plus `created_at`.

## GET /pickup/store/info/{pickup_store_id}

Returns one `pickup_store` object with the same fields.

## Not documented

Edit or delete a store; duplicate-name rule; whether a store needs RedX approval before use; field limits (RU21).

## Velor use ([RDX-011](../../11-risk-and-decisions/architecture-decisions.md))

| Where | Call | Notes |
|---|---|---|
| Courier Settings → "Test connection" | `GET /pickup/stores` | Read-only, proves the token; returns the store count |
| Courier Settings → "Default pickup store" dropdown | `GET /pickup/stores` | Stored as `defaultPickupStoreId` (string) + non-secret snapshot `{name, areaId, areaName}` |
| Courier Settings → "Add pickup store" | `POST /pickup/store` | Form prefilled from the tenant's store address/phone (`general` settings); area chosen with the area picker. Requires `courier-merchant:edit`. Audit-logged |
| Booking modal | default store, changeable | `pickup_location.area_id` feeds the charge quote |
| Daily health check | `GET /pickup/store/info/{default}` | A missing store raises a settings banner |

Store lists are tenant data: cache `t:<tenantId>:courier:redx:<env>:stores`, TTL 10 min, cleared after a create.
