# Source S4 (Pathao part): Courier Merchant API Report, 2026-12-22

> Verbatim copy of section 2 ("Pathao") and section 5 ("Side by side") of `courier-api-report.md` at the repo root (lines copied unchanged). Read-only portal research by the owner on 2026-12-22; no API call was made. Secrets appear only as lengths. Back to the [API guide](../README.md).
>
> Header of the original report: "Date: 2026-12-22 (Asia/Dhaka). Method: read-only look at the logged-in merchant portals. No API call was made, and nothing was created, edited or regenerated. Secrets are written as `<present, N characters>`."

# 2. Pathao

- **Live base URL:** `https://api-hermes.pathao.com`
- **Sandbox base URL:** `https://courier-api-sandbox.pathao.com`
- **Portal:** `https://merchant.pathao.com` (docs at Developer's API, `/courier/developer-api`)

## 2.1 Findings

| # | Topic | Finding | Source | Confidence |
|---|---|---|---|---|
| 1 | API docs | 11 documented calls, listed in 2.2 | Developer's API | seen in docs |
| 2 | Authentication | OAuth 2.0 bearer token from `client_id`, `client_secret`, login email and password. `expires_in` 432000 seconds (5 days); refresh token supported. Live client ID `<present, 10 characters>`, live client secret `<present, masked>` | Developer's API | seen in docs / UI |
| 3 | Sandbox | Yes. Shared test credentials are shown on the page: client_id `<present, 10 characters>`, client_secret `<present, 40 characters>`, username `test@pathao.com`, password `<present, 10 characters>` | Developer's API | seen in docs |
| 4 | Webhook | Active; 24 events. See 2.3 | Developer's API > Webhook Integration | seen in docs / UI |
| 5 | Bulk order | `{"orders":[...]}`; answers 202 and is processed later. No per-item result. Maximum: not found | Developer's API | seen in docs |
| 6 | Cancel / edit API | not found | - | - |
| 7 | Statuses | No status list. Webhook events in 2.3 are the closest thing. Portal tiles: At sorting, In transit, At delivery hub, Assigned for delivery, Delivery on hold | Developer's API; `/courier/orders/list` | seen in docs / UI |
| 8 | Tracking API | Only the order info call | Developer's API | seen in docs |
| 9 | Returns | Parcels marked Returned are listed. The merchant can request a reattempt within a time limit (length not stated); otherwise they go to return. Fee: 50% of the delivery fee may apply | `/courier/requests/return`; `/courier/plan` | seen in UI |
| 10 | Payments | No payment API. `order.paid` webhook carries `invoice_id`. Invoice page totals: Collected, Receivable, Received, Fee | Developer's API; `/courier/invoices/list` | seen in docs / UI |
| 10 | Timezone | Webhook `updated_at` is 6 hours ahead of `timestamp` (`+00:00`), so it is Dhaka time | Sample payloads | inferred |
| 11 | Charges | See 2.4. `delivery_fee` comes back on create and in some webhooks | `/courier/plan` | seen in UI |
| 12 | Validation | See the field tables. Error response format: not found | Developer's API | seen in docs |
| 13 | Rate limits | not found | - | - |
| 14 | Stores | Managed by API or portal; `store_id` sets the pickup location. New stores wait about an hour for approval | Developer's API | seen in docs |
| 15 | Account limits | No restriction seen. The dashboard asks for a payout method to be added | `/courier/dashboard` | seen in UI |

## 2.2 Endpoints

All calls except the token call need `Authorization: Bearer <access_token>` and `Content-Type: application/json`.

### POST /aladdin/api/v1/issue-token
| Field | Type | Required | Notes |
|---|---|---|---|
| client_id | string | yes | |
| client_secret | string | yes | |
| grant_type | string | yes | `password` or `refresh_token` |
| username | string | for `password` | Login email |
| password | string | for `password` | Login password |
| refresh_token | string | for `refresh_token` | |

```json
{"token_type":"Bearer","expires_in":432000,"access_token":"<access_token>","refresh_token":"<refresh_token>"}
```
Because the login password is part of the token request, changing the Pathao password means updating the integration too (inferred).

### POST /aladdin/api/v1/stores
| Field | Type | Required | Limits |
|---|---|---|---|
| name | string | yes | 3-50 chars |
| contact_name | string | yes | 3-50 chars |
| contact_number | string | yes | 11 chars |
| secondary_contact | string | no | 11 chars |
| otp_number | string | no | OTPs for orders go here |
| address | string | yes | 15-120 chars |
| city_id, zone_id, area_id | integer | yes | From the location calls |

```json
{"message":"Store created successfully, Please wait one hour for approval.","type":"success","code":200,"data":{"store_name":"Demo Store"}}
```

### GET /aladdin/api/v1/stores
```json
{
  "message":"Store list fetched.","type":"success","code":200,
  "data":{
    "data":[{"store_id":"<store_id>","store_name":"<store_name>","store_address":"<redacted>","is_active":1,"city_id":"<city_id>","zone_id":"<zone_id>","hub_id":"<hub_id>","is_default_store":false,"is_default_return_store":false}],
    "total":1,"current_page":1,"per_page":1000,"total_in_page":1,"last_page":1
  }
}
```

### POST /aladdin/api/v1/orders
| Field | Type | Required | Limits |
|---|---|---|---|
| store_id | integer | yes | Sets the pickup location |
| merchant_order_id | string | no | Your order ID |
| recipient_name | string | yes | 3-100 chars |
| recipient_phone | string | yes | 11 chars |
| recipient_secondary_phone | string | no | 11 chars |
| recipient_address | string | yes | 10-220 chars |
| recipient_city, recipient_zone, recipient_area | integer | no | Filled from the address if left out. Do not send null for city or zone |
| delivery_type | integer | yes | 48 normal, 12 on demand |
| item_type | integer | yes | 1 document, 2 parcel |
| special_instruction | string | no | |
| item_quantity | integer | yes | |
| item_weight | float | yes | 0.5-10 kg |
| item_description | string | no | |
| amount_to_collect | integer | yes | COD; 0 if not COD |

```json
{"message":"Order Created Successfully","type":"success","code":200,"data":{"consignment_id":"<consignment_id>","merchant_order_id":"<merchant_order_id>","order_status":"Pending","delivery_fee":80}}
```

### POST /aladdin/api/v1/orders/bulk
Body: `{"orders":[ ... ]}`, each item with the same fields as above. Status **202**.
```json
{"message":"Your bulk order creation request is accepted,<br> please wait some time to complete order creation.","type":"success","code":202,"data":true}
```
No consignment IDs are returned. The `order.created` webhook with `merchant_order_id` looks like the way to match them (inferred).

### GET /aladdin/api/v1/orders/{consignment_id}/info
```json
{"message":"Order info","type":"success","code":200,"data":{"consignment_id":"<consignment_id>","merchant_order_id":"<merchant_order_id>","order_status":"Pending","order_status_slug":"Pending","updated_at":"2024-11-20 15:11:40","invoice_id":null}}
```

### GET /aladdin/api/v1/city-list
```json
{"message":"City successfully fetched.","type":"success","code":200,"data":{"data":[{"city_id":1,"city_name":"Dhaka"}]}}
```

### GET /aladdin/api/v1/cities/{city_id}/zone-list
```json
{"message":"Zone list fetched.","type":"success","code":200,"data":{"data":[{"zone_id":298,"zone_name":"60 feet"}]}}
```

### GET /aladdin/api/v1/zones/{zone_id}/area-list
```json
{"message":"Area list fetched.","type":"success","code":200,"data":{"data":[{"area_id":37,"area_name":" Bonolota","home_delivery_available":true,"pickup_available":true}]}}
```

### POST /aladdin/api/v1/merchant/price-plan
Required: `store_id`, `item_type`, `delivery_type`, `item_weight` (0.5-10), `recipient_city`, `recipient_zone`.
```json
{"message":"price","type":"success","code":200,"data":{"price":80,"discount":0,"promo_discount":0,"plan_id":69,"cod_enabled":1,"cod_percentage":0.01,"additional_charge":0,"final_price":80}}
```

## 2.3 Webhook

Fields: Callback URL, Secret, event checkboxes. Current callback host: `zcommerce-h4ja.onrender.com` (the box cuts off the full path). Secret `<present, masked>`.

- Request headers: `X-PATHAO-Signature` (documented as the secret itself, not an HMAC) and `Content-Type: application/json`.
- The endpoint must be reachable, use at most 3 redirects, have valid SSL if https, and answer within 10 seconds.
- The response must include the header `X-Pathao-Merchant-Webhook-Integration-Secret` with the value shown on the page: `<present, 36 characters>`.
- There is a TEST button for each event (not pressed).
- Retry policy and source IPs: not found.

Common fields: `consignment_id`, `merchant_order_id`, `updated_at`, `timestamp`, `store_id`, `event`.

| Portal name | `event` | Extra fields | Ticked now |
|---|---|---|---|
| Order Created | `order.created` | delivery_fee | yes |
| Order Updated | `order.updated` | delivery_fee | yes |
| Pickup Requested | `order.pickup-requested` | delivery_fee | yes |
| Assigned For Pickup | `order.assigned-for-pickup` | | yes |
| Pickup | `order.picked` | | yes |
| Pickup Failed | `order.pickup-failed` | | yes |
| Pickup Cancelled | `order.pickup-cancelled` | | yes |
| At the Sorting Hub | `order.at-the-sorting-hub` | delivery_fee | yes |
| In Transit | `order.in-transit` | | yes |
| Received at Last Mile Hub | `order.received-at-last-mile-hub` | | yes |
| Assigned for Delivery | `order.assigned-for-delivery` | | yes |
| Delivered | `order.delivered` | collected_amount | yes |
| Partial Delivery | `order.partial-delivery` | collected_amount, reason | yes |
| Return | `order.returned` | reason | yes |
| Delivery Failed | `order.delivery-failed` | reason | yes |
| On Hold | `order.on-hold` | reason | yes |
| Payment Invoice | `order.paid` | invoice_id | yes |
| Paid Return | `order.paid-return` | collected_amount, reason | yes |
| Exchange | `order.exchanged` | collected_amount, reason | yes |
| Store Created | `store.created` | store_name, store_address, is_active (no consignment fields) | yes |
| Store Updated | `store.updated` | same as Store Created | yes |
| Return Id Created | `order.return-id-created` | return_consignment_id, collected_amount, return_type, reason | **no** |
| Return In Transit | `order.return-in-transit` | same as above | **no** |
| Returned To Merchant | `order.returned-to-merchant` | same as above | **no** |

`reason` may be missing. `return_type` is one of `return`, `paid-return`, `exchange`, `partial-delivery`.

```json
{"consignment_id":"DL121224VS8TTJ","merchant_order_id":"TS-123","updated_at":"2024-12-27 23:53:23","timestamp":"2024-12-27T17:53:23+00:00","store_id":130820,"event":"order.delivered","collected_amount":60}
```
```json
{"event":"order.returned-to-merchant","consignment_id":"DL121224VS8TTJ","return_consignment_id":"RL121224VS8TTJ","merchant_order_id":"TS-123","store_id":130820,"collected_amount":60,"return_type":"return|paid-return|exchange|partial-delivery","reason":"This field might not be present in some cases.","updated_at":"2024-12-27 23:55:34","timestamp":"2024-12-27T17:55:34+00:00"}
```

## 2.4 Charges (BDT, standard delivery, `/courier/plan`)

| From | To | 0-0.5 kg | 0.5-1 kg | 1-2 kg |
|---|---|---|---|---|
| Inside Dhaka | Inside Dhaka | 60 | 70 | 90 |
| Inside Dhaka | Suburbs | 80 | 100 | 130 |
| Inside Dhaka | Outside Dhaka | 110 | 130 | 170 |
| Suburbs | Suburbs, same city | 60 | 70 | 90 |
| Suburbs | Inside Dhaka | 80 | 100 | 130 |
| Suburbs | Suburbs, different city | 80 | 100 | 130 |
| Suburbs | Outside Dhaka | 110 | 130 | 170 |
| Outside Dhaka | Same city | 60 | 70 | 90 |
| Outside Dhaka | Inside Dhaka | 110 | 130 | 170 |
| Outside Dhaka | Suburbs | 110 | 130 | 170 |
| Outside Dhaka | Outside Dhaka, different city | 120 | 145 | 180 |

- Same day, Dhaka metro only: 120 up to 0.5 kg, 150 for 0.5-2 kg.
- Above 2 kg, per kg: 15 inside Dhaka, 25 outside Dhaka, 15 same day.
- COD fee 1% may apply. Return fee of 50% of the delivery fee may apply.
- Suburbs: Gazipur, Keraniganj, Narayanganj, Savar.

## 2.5 Not found in the Pathao portal

- API to cancel or edit an order, or to request a return
- Payment, invoice or balance API; payout schedule
- Rate limits, IP allow-list, lock-out rules
- Error response format and codes
- Bulk order maximum and per-item results
- `merchant_order_id` uniqueness rule
- COD minimum and maximum
- Webhook retry policy and source IPs
- Full `order_status` list

Not checked: Stores, Operators, Coverage Area, Payment Info, Help Centers and InstaPay pages.

---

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
