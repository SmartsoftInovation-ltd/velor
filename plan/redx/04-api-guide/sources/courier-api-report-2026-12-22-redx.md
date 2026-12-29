# Source S4 (RedX): Courier Merchant API Report, RedX section

> Verbatim copy of sections 4 and 5 of `courier-api-report.md` (repo root), read 2026-12-22 (Asia/Dhaka) from the logged-in RedX merchant portal (Developer APIs, `/developer-api/`). Read-only: no API call was made, and nothing was created, edited or regenerated. Secrets appear only as `<present, masked>`. The original file's intro (method, secret notation) is reproduced below the line for context. Back to [API guide](../README.md).

Report intro (lines 1-14 of the original):

> Date: 2026-12-22 (Asia/Dhaka). Method: read-only look at the logged-in merchant portals. No API call was made, and nothing was created, edited or regenerated.
> Secrets are written as `<present, N characters>`. Names, phones and addresses in the examples are the sample values from the couriers' own docs.

---

# 4. RedX

- **Live base URL:** `https://openapi.redx.com.bd/v1.0.0-beta`
- **Sandbox base URL:** `https://sandbox.redx.com.bd/v1.0.0-beta`
- **Portal:** `https://redx.com.bd` (docs at Developer APIs, `/developer-api/`)

The portal shows the base URLs without `https://`; the scheme is assumed.

## 4.1 Findings

| # | Topic | Finding | Source | Confidence |
|---|---|---|---|---|
| 1 | API docs | 11 documented calls, listed in 4.2 | Developer APIs | seen in docs |
| 2 | Authentication | Header `API-ACCESS-TOKEN: Bearer <token>` (a JWT). Separate sandbox and live tokens. Expiry: not found | Developer APIs | seen in docs |
| 2 | Live token | **Not issued yet.** The page shows a "Request token" button, which was not pressed | Developer APIs | seen in UI |
| 3 | Sandbox | Yes. Token `<present, masked>` | Developer APIs | seen in UI |
| 4 | Webhook | One callback URL for all updates. See 4.3 | Developer APIs > Webhook | seen in docs |
| 5 | Bulk order API | not found | - | - |
| 6 | Cancel / edit API | `PATCH /parcels`. Cancel is the documented example; `delivery_address` is also named. Statuses in which it works: not found | Developer APIs | seen in docs |
| 7 | Statuses | See 4.3. `pickup-pending` also appears in a parcel example | Developer APIs | seen in docs |
| 8 | Tracking | Text messages in English and Bangla with a time; no type code | Developer APIs | seen in docs |
| 9 | Returns | Return Approvals page exists, empty. `paid_return_charge` can be set on create. Return fee: not found | `Return Approvals`; Developer APIs | seen in docs / UI |
| 10 | Payments | No payment API. Webhook status `paid`. Payout to bank or bKash. Schedule: not found | Developer APIs; `/update-shop-payment/` | seen in docs / UI |
| 10 | Timezone | API times end in `Z` (UTC). Webhook timestamp format: not found | Developer APIs | seen in docs |
| 11 | Charges | By API: `/charge/charge_calculator`. Also `charge` in parcel details. Charge table: not found | Developer APIs | seen in docs |
| 12 | Validation | Required fields only. Length, phone and COD limits, and error format: not found | Developer APIs | seen in docs |
| 13 | Rate limits | not found | - | - |
| 14 | Pickup stores | Managed by API or portal; `pickup_store_id` is used on create | Developer APIs | seen in docs |
| 15 | Account limits | Profile is 1/3 complete, and the Parcels and Payment Info menus are greyed out. The reason is not stated | Side menu | seen in UI |

## 4.2 Endpoints

### POST /parcel
| Field | Type | Required | Notes |
|---|---|---|---|
| customer_name | string | yes | |
| customer_phone | string | yes | |
| delivery_area | string | no | Area name |
| delivery_area_id | integer | no | From `/areas` |
| customer_address | string | yes | |
| cash_collection_amount | string | yes | COD |
| paid_return_charge | number | no | 0 or leave out if not used |
| parcel_weight | string | yes | Unit is unclear on create; parcel details and the charge call use grams |
| merchant_invoice_id | string | no | |
| instruction | string | no | |
| type | string | no | Mainly for reverse shipments |
| value | string | yes | Declared value, for compensation |
| is_closed_box | boolean | no | true = customer cannot open before paying |
| parcel_details_json | array of objects | no | Each needs `name`, `category`, `value` (integer) |
| pickup_store_id | string | no | |

The sample request sends some of these types differently (for example `value` and `parcel_weight` as numbers). Confirm in the sandbox.
```json
{"tracking_id":"20A312THJDJ8"}
```

### PATCH /parcels
| Field | Type | Required |
|---|---|---|
| entity_type | string (`parcel-tracking-id`) | yes |
| entity_id | string (tracking ID) | yes |
| update_details.property_name | string (such as `status`) | yes |
| update_details.new_value | string (such as `cancelled`) | yes |
| update_details.reason | string | no |

```json
{"success":true,"message":"Request Accepted"}
```

### GET /parcel/track/{tracking_id}
```json
{"tracking":[{"message_en":"Package is created successfully","message_bn":"<Bangla text>","time":"2020-02-04T21:19:41.000Z"}]}
```

### GET /parcel/info/{tracking_id}
```json
{
  "parcel": {
    "tracking_id": "21A427TU4BN3R",
    "customer_address": "<redacted>",
    "delivery_area": "Mirpur DOHS",
    "delivery_area_id": 12,
    "charge": 60,
    "customer_name": "<redacted>",
    "customer_phone": "<redacted>",
    "cash_collection_amount": 13293,
    "parcel_weight": 500,
    "merchant_invoice_id": "ACBD1234TEST",
    "status": "pickup-pending",
    "instruction": "",
    "created_at": "2021-04-27T08:29:14.000Z",
    "delivery_type": "regular",
    "value": "0",
    "pickup_location": {"id":1,"name":"Malibag","address":"Malibagh","area_name":"Malibag","area_id":1}
  }
}
```

### GET /areas
Optional filters: `?post_code=1206` or `?district_name=<name>`.
```json
{"areas":[{"id":1,"name":"Mohammadpur(Dhaka)","post_code":1207,"division_name":"Dhaka","zone_id":1}]}
```

### POST /pickup/store
Required: `name`, `phone`, `address` (strings), `area_id` (integer).
```json
{"id":1,"name":"Test Pickup Store","address":"<redacted>","area_name":"Mohammadpur(Dhaka)","area_id":1,"phone":"<redacted>"}
```

### GET /pickup/stores
Returns `pickup_stores[]` with the fields above plus `created_at`.

### GET /pickup/store/info/{pickup_store_id}
Returns one `pickup_store` object with the same fields.

### GET /charge/charge_calculator
Query, all required: `delivery_area_id`, `pickup_area_id`, `cash_collection_amount`, `weight` (grams).
```json
{"deliveryCharge":60,"codCharge":0}
```

## 4.3 Webhook

Set at Developer APIs > Webhook > Configuration: one callback URL. The box was empty when viewed, so no callback URL appears to be saved.

- Method POST, JSON body.
- **No signature header is documented.** Credentials go in the URL, such as `https://example.com/callback?token=<token>`, so treat the whole URL as a secret.
- Event picker, retry policy, timeout, source IPs and a test button: not found.

```json
{"tracking_number":"<tracking_id>","timestamp":"<timestamp>","status":"<status>","message_en":"<text>","message_bn":"<text>","invoice_number":"<invoice>","delivery_type":"<type>"}
```

| Status | Meaning |
|---|---|
| ready-for-delivery | Received from the merchant |
| delivery-in-progress | With the rider |
| delivered | Delivered |
| agent-hold | On hold |
| agent-returning | Return in progress |
| returned | Returned |
| agent-area-change | Area change requested and in progress |
| paid | Parcel amount paid |

| delivery_type | Meaning |
|---|---|
| regular | Forward delivery |
| reverse | Reverse delivery |
| exchange-delivery | Forward exchange parcel |
| exchange-return | Reverse exchange parcel |
| partial-delivery | Partial delivery |
| partial-return | Partial return |

## 4.4 Not found in the RedX portal

- Bulk order, payment, balance and return request APIs
- Error format and codes; rate limits; token expiry; IP allow-list
- Field length, phone and COD limits; invoice uniqueness
- Charge table, return fee and payout schedule
- Webhook signature, retry policy, timeout and source IPs

Not checked: Parcels and Payment Info (greyed out), Coupons, Customer Address, Credit History, Manage Team and the Create Parcel form.

---

# 5. Side by side

| | SteadFast | Pathao | CarryBee | RedX |
|---|---|---|---|---|
| Auth | 2 static headers | OAuth token, 5 days | 3 static headers | Static bearer token |
| Sandbox | not found | yes | yes | yes |
| Weight on create | not sent | kg, 0.5-10 | grams, 1-25,000 | unit unclear |
| Bulk | 500, results at once | queued | queued, results by webhook | not found |
| Cancel API | not found | not found | yes | yes |
| Return / reverse API | return request | not found | reverse pickup, exchange | reverse parcel `type` (details not found) |
| Charge API | not found | yes | not found | yes |
| Balance / payment API | yes | not found | not found | not found |
| Webhook check | HMAC-SHA256 | shared secret in a header | signature header, method not found | token in the URL |
| Before going live | Submit KYC, change password | Tick 3 return events | Create a store, add webhook | Request live token, save callback URL |
