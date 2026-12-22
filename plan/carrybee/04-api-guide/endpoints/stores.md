# Stores (E6, E7)

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. A CarryBee **store** is a pickup point. Every order needs a `store_id`, and **this business has no store yet** [S4].

## E6 POST /api/v2/stores

| Field | Type | Required | Limits |
|---|---|---|---|
| `name` | string | yes | 3-30 chars |
| `contact_person_name` | string | yes | 3-30 chars |
| `contact_person_number` | string | yes | valid phone |
| `contact_person_secondary_number` | string | no | phone |
| `address` | string | yes | 3-100 chars |
| `city_id`, `zone_id`, `area_id` | integer | yes | from [location](location.md) |
| `lat`, `lng` | number | no | |

Answers **201** and **does not return the store ID**:

```json
{"error":false,"message":"Store created successfully","data":null}
```

## E7 GET /api/v2/stores

`data.stores[]`: `id` (string), `name`, `contact_person_name`, `contact_person_number`, `address`, `city_id`, `zone_id`, `area_id`, `is_active`, `is_approved`, `is_default_pickup_store`, `is_default_return_store`, `pending_count`.

## How we use them [APP]

1. **Prefill** the create form from an `OutletInformation` record the seller picks (`locationName` → `name`, `managerName` → `contact_person_name`, `managerMobile` → `contact_person_number`, `address` → `address`). The seller must choose city, zone and area ids (cascading pickers); we never guess them for a store.
2. **Validate locally** with the limits above (code points). `name` and `contact_person_name` over 30 chars are refused, not cut.
3. **Create** with E6. On 201, call E7 and **match** the new store: same `name` (trimmed, case-insensitive) **and** same `contact_person_number` **and** same `area_id`, not present in the list taken just before the create. Exactly one match → save its `id`. Zero or several → show the list and let the seller pick. Never take "the newest" blindly.
4. **Approval**: a store with `is_approved: false` or `is_active: false` cannot be the booking default. Settings shows "Waiting for CarryBee approval" and the connection health stays `store_pending`. Whether CarryBee refuses an order for an unapproved store is [UNVERIFIED] (CU15); we refuse first.
5. **Default store**: the tenant setting `defaultStoreId`. `is_default_pickup_store` from CarryBee is shown as a hint only.
6. **Refresh**: the settings page re-reads E7 on open and on "Refresh"; a nightly job updates `CourierIntegrationState.carrybee.store` (`approved`, `active`, `pendingCount`).

Duplicate guard: before E6 we read E7 and refuse to create a store whose `name` already exists in the list (409 `CARRYBEE_STORE_EXISTS`), because E6 gives us no ID to undo a double submit.

Store update and delete are **not in the API** [S4]; they are done in the portal.
