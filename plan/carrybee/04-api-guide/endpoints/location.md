# Location Endpoints (E1-E5)

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4.

All answers use the common envelope `{error, message, data}` ([response-shapes](../request-response/response-shapes.md)). Ids are integers.

| # | Method and path | Input | Returns in `data` |
|---|---|---|---|
| E1 | GET `/api/v2/cities` | - | `cities[]`: `id`, `name` |
| E2 | GET `/api/v2/cities/{city_id}/zones` | `city_id` | `zones[]`: `id`, `name`, `city_id` |
| E3 | GET `/api/v2/cities/{city_id}/zones/{zone_id}/areas` | `city_id`, `zone_id` | `areas[]`: `id`, `name`, `zone_id` |
| E4 | GET `/api/v2/area-suggestion` | query `search`, min 3 chars | `items[]`: `city_id`, `city_name`, `zone_id`, `zone_name`, `area_id`, `area_name` |
| E5 | POST `/api/v2/address-details` | body `query`, min 10 chars | `city_id`, `zone_id` |

## Where ids are needed [S4]

| Call | city_id | zone_id | area_id |
|---|---|---|---|
| Store create (E6) | required | required | required |
| Order create (E8) and bulk (E9) | optional | optional | optional |
| Standalone reverse pickup (E12) | **required** | **required** | optional |
| Reverse pickup from order (E13) | optional (falls back to the order) | optional | optional |

Whether CarryBee infers the location from `recipient_address` when ids are omitted on create is **[UNVERIFIED]** (CU12). Our design does not depend on it: we always try to send ids.

## Mapping to Velor addresses [APP]

Velor has no structured address:

- Orders: `Order.shippingInfo.address` (free text), `city` (free text), `postalCode`, and `deliveryZone` (`inside_dhaka | outside_dhaka | sub_area`) (`backend/src/models/order.model.js:36-68`). City/zone/area id fields exist only as comments there (lines 46-57).
- Pickup addresses: `OutletInformation.address` (free text, `outletInformationModel.js:20`) with manager name and mobile.

Resolution order for an order address (in `carrybeeLocation.resolve`), first hit wins:

1. **Manual** ids chosen by staff in the book modal (cascading E1 → E2 → E3, or E4 type-ahead).
2. **Cache**: `t:<tenantId>:carrybee:addr:<sha256(normalised address + city)>` → `{cityId, zoneId, areaId?}`, 30 days.
3. **E5 address-details** with `query = address + ", " + city` when that is ≥ 10 chars. Gives city and zone only.
4. **E4 area-suggestion** with the last address token of ≥ 3 chars, used only when it returns exactly one item whose `city_name` matches the order's `city` (case-insensitive). Otherwise the candidates are shown to staff.
5. **None**: book without ids (create allows it) and show the shipment with "Location not confirmed". Standalone reverse pickup is blocked until ids are chosen.

Every resolved location is stored on the shipment as `location: {cityId, zoneId, areaId, source}` where `source` is `manual | cache | address_details | suggestion | none`. A result from E5 or E4 is cached; a manual choice overwrites the cache for that address hash.

## Caching [APP]

| Data | Key | TTL |
|---|---|---|
| Cities, zones, areas | `p:courier:carrybee:<env>:loc:cities` / `…:zones:<cityId>` / `…:areas:<cityId>:<zoneId>` (platform data, same for every tenant) | 24 h |
| Area suggestion | not cached (type-ahead, debounced 300 ms in the UI) | - |
| Address details | tenant key above | 30 days |

Location lists are the same for every merchant [assumed, UNVERIFIED], so they are cached platform-wide but fetched with the calling tenant's credentials.
