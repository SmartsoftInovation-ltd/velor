# Response Shapes

> [API guide](../README.md) · Every shape below is from S4 ([source](../sources/courier-api-report-2026-12-22-redx.md) §4.2–4.3). RedX uses no common envelope: each call has its own top-level key.

| Call | Success shape | Key we read | Success test |
|---|---|---|---|
| `POST /parcel` | `{"tracking_id": "<string>"}` | `tracking_id` | 2xx and non-empty string |
| `PATCH /parcels` | `{"success": true, "message": "Request Accepted"}` | `success`, `message` | 2xx and `success === true` |
| `GET /parcel/track/{id}` | `{"tracking": [{message_en, message_bn, time}]}` | `tracking` | 2xx and array |
| `GET /parcel/info/{id}` | `{"parcel": {…}}` | `parcel.status`, `parcel.charge`, `parcel.delivery_type` | 2xx and object with string `status` |
| `GET /areas` | `{"areas": [{id, name, post_code, division_name, zone_id}]}` | `areas` | 2xx and array |
| `POST /pickup/store` | `{id, name, address, area_name, area_id, phone}` (no wrapper key) | `id` | 2xx and `id` present |
| `GET /pickup/stores` | `{"pickup_stores": [ … + created_at ]}` | `pickup_stores` | 2xx and array |
| `GET /pickup/store/info/{id}` | `{"pickup_store": {…}}` | `pickup_store` | 2xx and object |
| `GET /charge/charge_calculator` | `{"deliveryCharge": 60, "codCharge": 0}` | both | 2xx and both finite numbers |
| Webhook body | `{tracking_number, timestamp, status, message_en, message_bn, invoice_number, delivery_type}` | all | — |

## Normalised envelope (Velor, same as Steadfast's `steadfastResponse.js`)

`redxResponse.normalizeResponse({operation, httpStatus, body})` returns:

```js
{ ok: true, httpStatus, data }                              // success test passed
{ ok: false, httpStatus, uncertain, error: { code, message, fields, retryable } }
```

`uncertain: true` only for **writes** (`create_parcel`, `update_parcel`, `create_pickup_store`) that failed with 5xx, timeout, network error after send, a non-JSON body, or a 2xx that fails the success test. See [errors.md](errors.md).

## Types to treat loosely

- Ids: `tracking_id` string; area and store `id` integers in responses, but `pickup_store_id` is a string on create. Store all ids as strings in Velor.
- Money: `charge`, `cash_collection_amount` numbers in info; `value` a string (`"0"`). Parse with `Number()`, reject `NaN`.
- Times: ISO-8601 UTC with `Z`. Webhook `timestamp` format is unknown (RU12): accept ISO strings and epoch seconds/milliseconds; otherwise use receipt time.
