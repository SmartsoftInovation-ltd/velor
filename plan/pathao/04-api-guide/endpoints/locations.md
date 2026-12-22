# Locations: city, zone, area

> [API guide](../README.md) · [Matrix](../api-matrix.md) rows 8–10 · Source S4 §2.2 · Mapping rules: [PTH-008](../../11-risk-and-decisions/architecture-decisions.md), [field-validation](../business-rules/field-validation.md#address-ids)

Hierarchy: **city → zone → area**. Bearer token required.

| Call | Response `data.data[]` item |
|---|---|
| `GET /aladdin/api/v1/city-list` | `{"city_id":1,"city_name":"Dhaka"}` |
| `GET /aladdin/api/v1/cities/{city_id}/zone-list` | `{"zone_id":298,"zone_name":"60 feet"}` |
| `GET /aladdin/api/v1/zones/{zone_id}/area-list` | `{"area_id":37,"area_name":" Bonolota","home_delivery_available":true,"pickup_available":true}` |

Envelope: `{"message","type":"success","code":200,"data":{"data":[…]}}`. Note the leading space in `" Bonolota"`: names are trimmed before display and matching.

## Where each level is used

| Pathao call | city | zone | area |
|---|---|---|---|
| Create order | optional (omit, never `null`) | optional (omit, never `null`) | optional |
| Price plan | **required** (`recipient_city`) | **required** (`recipient_zone`) | — |
| Create store | required | required | required |

## Cache

| Key (platform, not tenant data) | TTL |
|---|---|
| `p:courier:pathao:loc:<env>:cities` | 7 days |
| `p:courier:pathao:loc:<env>:zones:<cityId>` | 7 days |
| `p:courier:pathao:loc:<env>:areas:<zoneId>` | 7 days |

Fetched with the requesting tenant's token (lists are assumed identical across merchants, U14; if Pathao says otherwise, add `<credHash>` to the key). A miss fetches once under a short lock so many tenants do not stampede. Areas with `home_delivery_available: false` are shown disabled with "No home delivery".
