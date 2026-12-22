# Stores: POST and GET /aladdin/api/v1/stores

> [API guide](../README.md) · [Matrix](../api-matrix.md) rows 3–4 · Source S4 §2.1 #14, §2.2

A **store** is a pickup location. Every order carries a `store_id`; it decides where Pathao picks up. Stores can be managed in the portal or by API. New stores wait **about one hour** for approval.

## POST /stores (create)

| Field | Type | Required | Limits |
|---|---|---|---|
| `name` | string | yes | 3–50 chars |
| `contact_name` | string | yes | 3–50 chars |
| `contact_number` | string | yes | 11 chars |
| `secondary_contact` | string | no | 11 chars |
| `otp_number` | string | no | Order OTPs go to this number |
| `address` | string | yes | 15–120 chars |
| `city_id`, `zone_id`, `area_id` | integer | yes | From [locations](locations.md) |

```json
{"message":"Store created successfully, Please wait one hour for approval.","type":"success","code":200,"data":{"store_name":"Demo Store"}}
```

No `store_id` comes back. The id appears in `GET /stores` (and in the `store.created` webhook, which carries `store_id`, `store_name`, `store_address`, `is_active`) once created.

## GET /stores (list)

```json
{
  "message":"Store list fetched.","type":"success","code":200,
  "data":{
    "data":[{"store_id":"<store_id>","store_name":"<store_name>","store_address":"<redacted>","is_active":1,"city_id":"<city_id>","zone_id":"<zone_id>","hub_id":"<hub_id>","is_default_store":false,"is_default_return_store":false}],
    "total":1,"current_page":1,"per_page":1000,"total_in_page":1,"last_page":1
  }
}
```

Paginated (`per_page` 1000 seen). Read every page until `current_page == last_page`. Query parameter for the page: **not documented**; assume `?page=N` (U-style assumption A-P6).

## Our use

| Use | Rule |
|---|---|
| Settings store picker | List stores with `is_active == 1`; default selection = current `storeId`, else `is_default_store`; show `store_address` |
| Connection test | Pass if the saved `storeId` is in the list **and** active; otherwise "Connected, but store `<id>` is not active on this Pathao account" |
| Cache | `t:<tenantId>:courier:pathao:stores:<credHash>`, 10 min; cleared by `store.created` / `store.updated` webhooks and on settings change |
| Create store (v1.1, PQ8) | Form in settings; after 200 show "Pathao approves new stores in about an hour"; the picker shows it once `is_active` is 1 |
| Return store | `is_default_return_store` shown as information only; no API field selects a return store (not in S4) |
