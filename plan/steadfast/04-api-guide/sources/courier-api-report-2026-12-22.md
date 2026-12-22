# Courier Merchant API Report

Date: 2026-12-22 (Asia/Dhaka). Method: read-only look at the logged-in merchant portals. No API call was made, and nothing was created, edited or regenerated.

| Courier | State of this report |
|---|---|
| SteadFast | Done |
| Pathao | Done |
| CarryBee | Done |
| RedX | Done |

Secrets are written as `<present, N characters>`. Names, phones and addresses in the examples are the sample values from the couriers' own docs.

---

# 1. SteadFast

- **Base URL:** `https://portal.packzy.com/api/v1`
- **Portal:** `https://steadfast.com.bd` (docs at Tools > API guide, `/user/api/guide`)

## 1.1 Account state seen (affects integration)

| Item | Seen | Page |
|---|---|---|
| KYC / ownership | **Not submitted. "Parcel booking is on hold"** until the NID is submitted and the hub approves | `/user/kyc` |
| Account state | Payment request page says the account is in **Pending** state and to contact support | `/user/payment-request` |
| Password | Portal says it expired or was reset by an admin and asks for a change | `/user/profile/security/password/change` |
| API key | 1 of 5 keys, unnamed, created 12 Aug 2025, **"Never used"** | `/user/api` |
| Webhook | Callback `https://cyclone-mern2403.onrender.com/api/v1/order/webhook`, "No deliveries yet" | `/user/api` |

The research brief says the keys are in live use. The portal shows this account's only key as never used, so check which account the live system uses.

## 1.2 Findings

| # | Topic | Finding | Source | Confidence |
|---|---|---|---|---|
| 1 | API docs | 21 endpoints, listed in 1.3 | API guide `/user/api/guide` | seen in docs |
| 2 | Authentication | Headers `Api-Key` and `Secret-Key` on every call; no login or token. Up to 5 keys per profile; each business has its own keys. Api-Key `<present, 32 characters>`, Secret-Key `<present, 24 characters>` | API guide; `/user/api` | seen in docs / UI |
| 2 | Lock-out | 10 failures in 5 minutes from one address and key gives `429` for 60 minutes, even with correct keys | API guide | seen in docs |
| 2 | IP allow-list, key expiry | not found (keys can be revoked by hand) | - | - |
| 3 | Sandbox | not found. The guide says its sample calls book a real parcel | API guide | - |
| 4 | Webhook | See 1.5 | `/user/webhook/add` | seen in docs / UI |
| 5 | Bulk order | JSON `{"data": [ ... ]}`; `data` is typed as an array. Max 500 per request | API guide | seen in docs |
| 6 | Cancel / edit API | No endpoint. A return can be requested by API. Webhook events exist for cancel requests and parcel changes | API guide; Webhook | seen in docs |
| 6 | Cancel in portal | Page lists parcels the recipient wants to cancel; the merchant asks to try again or confirms. Tabs: Pending, Confirmed, Resend requested, Cancelled, Resent | `/user/consignment/cancel-requests/show/0` | seen in UI |
| 6 | COD change | Staff or a rider can ask to change the COD; it changes only if the merchant approves | `/user/consignment/cod-change-requests` | seen in UI |
| 7 | Statuses | See 1.4 | API guide | seen in docs |
| 8 | Tracking types | Only two examples: `1` = "Consignment created by Sender(API).", `2` = "Parcel received at ... hub." No full list | API guide | seen in docs (partial) |
| 9 | Returns | Refused (`422`) if delivered, already coming back, or a request is open. Statuses: `pending`, `approved`, `processing`, `completed`, `cancelled`. Fee: not found | API guide | seen in docs |
| 10 | Balance | `current_balance` = delivered COD, less delivery charges, less 1% collection charge | API guide | seen in docs |
| 10 | Payment fields | `amount`, `total`, `charges`, `due_bills`, `paid_bills` appear in the example, but their meaning is not explained | API guide | seen in docs (partial) |
| 10 | Payout methods | Bank, bKash, Rocket, Nagad, cash from a hub. Payout schedule: not found | `/user/payout-accounts` | seen in UI |
| 10 | Timezone | `/ping` returns `+06:00`. Parcel dates end in `Z` (UTC). Payment dates carry no zone | API guide | seen in docs; payment zone not stated |
| 11 | Charges | Into Dhaka from Narayanganj, regular, default weight: home ৳85, point ৳70. COD 1%. Pick and drop minimum ৳80. VAT and tax excluded. Up to 600 kg. Standard rates, no custom rates | `/user/pricing` | seen in UI |
| 11 | Full weight slab table | not found (the page is a calculator) | `/user/pricing` | - |
| 11 | Per-parcel charge | Not in the `create_order` response; `delivery_charge` is in the webhook `delivery_status` payload | API guide; Webhook | seen in docs |
| 12 | Validation | See `create_order` in 1.3 and the error codes in 1.6 | API guide | seen in docs |
| 13 | Rate limits | 1,000 requests a minute; 6,000 a minute for booking. Status answers cached 60 seconds | API guide | seen in docs |
| 14 | Pickup addresses | API needs `address_id`, said to come from the Pickup Addresses page. That page was not opened, so the ID was not confirmed | API guide | seen in docs |
| 15 | Account limits | `403` for an inactive account or KYC that needs resubmitting. This account is on hold | API guide; `/user/kyc` | seen in docs / UI |

## 1.3 Endpoints

### GET /ping
No credentials. A connectivity check only.
```json
{"status":200,"message":"pong","service":"steadfast-api","version":"v1","time":"2026-09-20T13:45:09+06:00"}
```

### POST /create_order
| Field | Type | Required | Limits |
|---|---|---|---|
| invoice | string | yes | Letters, digits, `-`, `_`. Unique. 100 chars |
| recipient_name | string | yes | 100 chars |
| recipient_phone | string | yes | 11 digits starting `01` |
| recipient_address | string | yes | 490 chars |
| cod_amount | number | yes | BDT, 0 to 1,000,000 |
| note | string | no | 480 chars |
| alternative_phone | string | no | 11 digits starting `01` |
| recipient_email | string | no | Domain is checked |
| item_description | string | no | 255 chars |
| total_lot | number | no | Default 1 |
| delivery_type | number | no | 0 home (default), 1 point |
| exchange | boolean | no | Default false |

Over-long invoice, name, phone (40), address and note values are cut, not refused. The characters `{ } ; < > $` become spaces in an address, name or note.

```json
{
  "status": 200,
  "message": "Consignment has been created successfully.",
  "consignment": {
    "consignment_id": 1424107,
    "invoice": "ORD-10231",
    "tracking_code": "15BAEB8A",
    "tracking_link": "https://steadfast.com.bd/tl/a1b2c3d4",
    "recipient_name": "<redacted>",
    "recipient_phone": "<redacted>",
    "recipient_address": "<redacted>",
    "recipient_email": null,
    "alternative_phone": null,
    "item_description": null,
    "total_lot": 1,
    "cod_amount": 1060,
    "exchange": false,
    "status": "in_review",
    "note": "Call before 3 PM",
    "created_at": "2026-09-20T07:05:31.000000Z",
    "updated_at": "2026-09-20T07:05:31.000000Z"
  }
}
```
- A rejected field returns `{"status":400,"errors":{...}}` and nothing is booked.
- `SERVICE_TEMPORARILY_SUSPENDED`: do not retry until the alert is lifted.
- `SERVICE_AVAILABILITY_UNAVAILABLE` with `retryable: true`: send the same order again shortly.
- A milder disruption adds a `service_alert` object; the parcel is still booked.

### POST /create_order/bulk-order
Body: `data` (array, required, max 500), each item shaped like `create_order`.
```json
{
  "status": 200,
  "message": "We have a response for you.",
  "data": [
    {"invoice":"ORD-10231","consignment_id":1424107,"tracking_code":"15BAEB8A","status":"success","tracking_link":"https://steadfast.com.bd/tl/a1b2c3d4"},
    {"invoice":"ORD-10232","consignment_id":null,"tracking_code":null,"status":null,"error":"[\"THIS_INVOICE_ALREADY_EXISTS\"]"}
  ]
}
```
The request answers 200 even when items fail, so read every item. Order is preserved. `error` is a JSON-encoded string. This endpoint reads `recipient_email`, `alternative_phone`, `item_description` and `total_lot` from the top level of the request, not per order.

### POST /create_order/bulk-order/extended
Same body. The guide recommends it for new integrations. Errors are sentences, and the four fields above are read per order.
```json
{
  "status": 200,
  "message": "Processed bulk order entries.",
  "data": [
    {"invoice":"ORD-10232","status":"error","error":["The recipient phone format is invalid."],"consignment_id":null,"tracking_code":null}
  ]
}
```

### Status endpoints
| Method and path | Use |
|---|---|
| GET `/status_by_cid/{consignment_id}` | By consignment ID |
| GET `/status_by_invoice/{invoice}` | By invoice (latest one if duplicated) |
| GET `/status_by_trackingcode/{tracking_code}` | By tracking code |
| GET `/status_with_return_status_by_cid/{consignment_id}` | Also shows return progress |

```json
{"status":200,"delivery_status":"delivered"}
```

### GET /trackings_by_invoice/{invoice}
```json
{"status":200,"tracking":[{"consignment_id":1424107,"tracking_type":1,"text":"Consignment created by Sender(API).","created_at":"2026-09-20T07:05:31.000000Z"}]}
```

### GET /parcel_states
```json
{"status":200,"states":{"in_review":{"count":12,"cod_amount":18450},"delivery_processing":{"count":87,"cod_amount":142300},"cod_processing":{"count":9,"cod_amount":11200},"return_requests":{"count":2}}}
```
Here `return_requests` means a hub is asking the merchant to agree to a cancellation. It is not the merchant's own return requests.

### GET /parcel_states/{state}
`state` (path, required): `in_review`, `delivery_processing`, `cod_processing`, `return_requests`; anything else is 404. Query: `sort` (`desc` default, `asc`), `per_page` (1-100, default 20), `page` (default 1).

Returns `status`, `state`, `data[]` (same parcel fields as `create_order`) and:
```json
{"meta":{"total":87,"per_page":20,"current_page":1,"last_page":5,"sort":"desc"}}
```
For `return_requests`, items are `request_id`, `reason_id`, `reason`, `note`, `requested_at`, `consignment`.

### GET /stats
Query: `from` (`YYYY-MM-DD`, default 30 days ago), `to` (default today).
```json
{
  "status":200,"from":"2026-10-01","to":"2026-10-31",
  "total":{"count":412,"cod_amount":628450},
  "success_rate":84,"cancel_rate":9,
  "delivered":{"count":331,"cod_amount":512300,"share":80},
  "partial":{"count":16,"cod_amount":21400,"share":4},
  "cancelled":{"count":37,"cod_amount":52650,"share":9},
  "pending":{"count":21,"cod_amount":33900,"share":5},
  "approval":{"count":7,"cod_amount":8200,"share":2}
}
```
Counted by booking day. Parcels in review or on hold are left out.

### POST /create_pickup_request
| Field | Type | Required | Limits |
|---|---|---|---|
| address_id | number | yes | A saved pickup address |
| police_station_id | number | yes | From `/police_stations` |
| address | string | yes | 255 chars |
| contact_number | string | yes | 11 digits, 013-019 |
| note | string | no | 500 chars |
| estim_qty | number | no | Rough parcel count |

Answers **201**. A repeat while one is pending gives `409 PICKUP_REQUEST_EXISTS`.
```json
{"message":"Pickup request created successfully.","data":{"id":9081,"user_id":12345,"user_address_id":42,"police_station_id":17,"pickup_location":"<redacted>","contact_number":"<redacted>","note":null,"estim_qty":25,"req_status":0,"created_at":"2026-09-20T07:05:31.000000Z"}}
```

### POST /create_return_request
Send one of `consignment_id` (number), `invoice` or `tracking_code` (strings). `reason` is optional, 500 chars. Answers **201**.
```json
{"id":1,"user_id":12345,"consignment_id":1424107,"reason":"Customer changed their mind","status":"pending","created_at":"2026-09-20T23:11:45.000000Z","updated_at":"2026-09-20T23:11:45.000000Z"}
```

### GET /get_return_requests
Newest first, 10 per page, `?page=2`. Response example: not found in the guide.

### GET /get_return_request/{id}
One request with its parcel. Response example: not found in the guide.

### GET /get_balance
The guide suggests this call to test keys.
```json
{"status":200,"current_balance":12450}
```

### GET /payments
Query: `sort` (`asc` default, `desc`; anything else 422), `page` (10 per page).
```json
{"status":1,"alertClass":"success","message":"Fetched successfully!","payments":[{"payment_id":"SFC-88213","amount":12450,"method":"bKash","due_bills":0,"paid_bills":3200,"charges":124,"total":12450,"status_label":"Paid","created_at":"2026-09-18 11:04:22","ready_at":"2026-09-18 12:00:00","paid_at":"2026-09-19 10:31:07"}]}
```
`status` is `1` here, not `200`.

### GET /payments/{payment_id}
One payout with every parcel it settled, including `invoice`. Non-digits are ignored (`SFC-88213` = `88213`). Response example: not found in the guide.

### GET /police_stations
Every thana served, with its district. Cache it. Response example: not found in the guide.

### GET /fraud_check/score/{phone}
```json
{"status":200,"phone":"<redacted>","delivery_ratio":92,"cancellation_ratio":7,"volume_band":"high","volume_range":"50+","delivered_count":58,"cancelled_count":5,"total_reports":0,"fraud_categories":[],"score":null,"level":null,"reasons":[],"scoring_disabled":true,"doubtful_reports":false}
```
- `score` and `level` are always null now. Use the ratios and band.
- Null ratios mean "unknown", not a clean record.
- `volume_band`: none, low (1-5), medium (6-20), high (21-200), very_high (200+).
- Exact counts show only while the merchant books regularly; otherwise null.
- Limit: about 4 checks per parcel booked on the busiest day of the last week, plus 10. Then 429.
- The older `GET /fraud_check/{phone}` was due to stop returning counts on 27 September 2026.

## 1.4 Statuses

| Status | Meaning |
|---|---|
| in_review | Just created, awaiting approval. Every parcel starts here |
| pending | Booked, not yet attempted |
| hold | Held, usually an address or payment question |
| delivered_approval_pending | Rider says delivered; not confirmed |
| partial_delivered_approval_pending | Rider says partly delivered; not confirmed |
| cancelled_approval_pending | Rider says cancelled; not confirmed |
| unknown_approval_pending | Awaiting confirmation, other outcome |
| delivered | Confirmed; COD is owed to the merchant |
| partial_delivered | Part delivered, confirmed |
| cancelled | Not delivered, confirmed; parcel comes back |
| exceptional | Lost, damaged or abnormal |
| unknown | Not recognised; ask support |

Do not settle accounts on any `_approval_pending` status.

Return statuses, only from `/status_with_return_status_by_cid/{id}` (spelling as in the docs):
`partial_delivered_return_proccessing`, `partial_delivered_return_rider_assigned`, `partial_delivered_return_received`, `cancelled_return_proccessing`, `cancelled_return_rider_assigned`, `cancelled_return_received`.

Likely order (inferred): `in_review` > `pending` > an `_approval_pending` status > final status > return statuses.

## 1.5 Webhook

Set at Tools > Webhook (`/user/webhook/add`). Fields: Callback URL (https) and an optional auth token. No event picker and no "send test" button were seen.

| Header | Value |
|---|---|
| Authorization | `Bearer <auth token>` |
| X-Signature | HMAC-SHA256 of the raw body, hex, keyed with the auth token |
| Idempotency-Key | Same value on retries |
| User-Agent | `Steadfast-Webhook/1.0` |

- Timeout 5 seconds; answer any 2xx.
- 5xx or unreachable: retried after 30 seconds and 2 minutes (3 attempts in all). 4xx is not retried.
- Source IPs: not found.

| Event (`notification_type`) | When | Fields |
|---|---|---|
| `delivery_status` | Delivery status changed | See example |
| `tracking_update` | New tracking step | See example |
| `consignment_update` | The merchant changed a parcel, such as address or COD | See example |
| `return_list_accepted` | The merchant confirmed a return list | return_list_id, status, item_count, the consignments in it |
| `payment_request` | A payout was requested | payment_request_id, amount, method, status, note |
| `cancel_request` | A cancellation was raised or decided | parcel keys, cancel_request_id, reason_id, note, verify_status |
| `return_request` | A return was raised | parcel keys, return_request_id, reason, status |
| `pickup_request` | A pickup was requested | pickup_request_id, address_id, pickup_location, service_type, estimated_qty |
| `user_update` | Account details changed | not found |

The portal shows a full JSON example only for the first three events. The others are described in words only.
```json
{"notification_type":"delivery_status","consignment_id":12345,"invoice":"INV-67890","cod_amount":1500.0,"status":"delivered","delivery_charge":100.0,"tracking_message":"Your package has been delivered successfully.","updated_at":"2025-03-02 12:45:30"}
```
```json
{"notification_type":"tracking_update","consignment_id":12345,"invoice":"INV-67890","tracking_message":"Package arrived at the sorting center.","updated_at":"2025-03-02 13:15:00"}
```
```json
{"notification_type":"consignment_update","event_id":"0b8f...","consignment_id":12345,"invoice":"INV-67890","tracking_id":"SFR...","changed":["cus_address"],"values":{"cus_address":"<redacted>"},"updated_at":"2025-03-02 13:20:00"}
```
Webhook `status` values: pending, delivered, partial_delivered, cancelled, unknown.

## 1.6 Errors

| HTTP | Meaning |
|---|---|
| 400 | Request not understood, or a field rejected on `create_order` |
| 401 | Bad or revoked keys, or another profile's parcel |
| 403 | Inactive account or KYC needs resubmitting |
| 422 | Field rejected |
| 429 | Too many requests or failures |
| 500 | Their fault. Retry with the same invoice; duplicates are refused |

Bulk item codes: `INVOICE_IS_REQUIRED`, `INVOICE_MUST_BE_ALPHA_NUM_DASH_UNDERSCORE`, `INVOICE_LENGTH_SHOULD_BE_LESS_THAN_100_CHARS`, `THIS_INVOICE_ALREADY_EXISTS`, `RECEIVER_NAME_IS_REQUIRED`, `RECEIVER_NAME_LENGTH_SHOULD_BE_LESS_THAN_100_CHARS`, `RECEIVER_PHONE_IS_REQUIRED`, `RECEIVER_PHONE_LENGTH_SHOULD_BE_LESS_THAN_40_CHARS`, `RECEIVER_ADDRESS_IS_REQUIRED`, `RECEIVER_ADDRESS_LENGTH_SHOULD_BE_LESS_THAN_500_CHARS`, `RECEIVER_NOTE_LENGTH_SHOULD_BE_LESS_THAN_500_CHARS`, `COD_AMOUNT_ERROR` (missing), `ERROR` (COD not a number), `EXCHANGE_MUST_BE_TRUE_OR_FALSE`, `SERVICE_TEMPORARILY_SUSPENDED`, `SERVICE_AVAILABILITY_UNAVAILABLE`.

## 1.7 Not found in the SteadFast portal

- Sandbox or test keys
- IP allow-list and key expiry
- Webhook source IPs
- API to cancel or edit a parcel, or to list pickup addresses
- API for the delivery charge
- Full list of `tracking_type` values
- Return fee
- Meaning of the payment fields, the payout schedule, and the payment date timezone
- Full weight slab table

Not checked: the Add parcel and Bulk import pages (both redirect to KYC), profile (redirects to the password page), support tickets, international, moderators and news.

---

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

# 3. CarryBee

- **Live base URL:** `https://developers.carrybee.com`
- **Sandbox base URL:** `https://sandbox.carrybee.com`
- **Portal:** `https://merchant.carrybee.com` (docs at account menu > API Integration, `/webhook/documentation`; API v2.0)

## 3.1 Findings

| # | Topic | Finding | Source | Confidence |
|---|---|---|---|---|
| 1 | API docs | 14 endpoints, listed in 3.2 | API Documentation | seen in docs |
| 2 | Authentication | Headers `Client-ID`, `Client-Secret`, `Client-Context`, plus `Content-Type: application/json` on POST/PUT. No token call. Separate set per business and environment. ID `<present, 36 characters>`, secret `<present, 36 characters>`, context `<present, 30 characters>` | API Documentation; `/webhook/credentials` | seen in docs / UI |
| 3 | Sandbox | Yes, with its own credentials (same lengths as above) | `/webhook/credentials` | seen in UI |
| 4 | Webhook | 25 events. Only an "Add Webhook" form was seen, no saved webhook. See 3.3 | `/webhook/integration`, `/webhook/events` | seen in docs / UI |
| 5 | Bulk order | Bare JSON array. Answers 202; each result comes by webhook. Maximum: not found | API Documentation | seen in docs |
| 6 | Cancel / edit API | Cancel: yes. Edit: not found. Statuses in which cancel is allowed: not found | API Documentation | seen in docs |
| 7 | Statuses | Order details returns `transfer_status`, but its values are not listed. Webhook events are the closest list | API Documentation | seen in docs (partial) |
| 8 | Tracking API | Only the order details call | API Documentation | seen in docs |
| 9 | Returns | Reverse pickup and exchange APIs exist. The profile has a "Reprocess" switch; if off, undeliverable parcels are returned. Return fee: not found | API Documentation; Business Profile | seen in docs / UI |
| 10 | Payments | No payment API. `order.paid` carries `invoice_id`. Invoice columns: Amount to Collect, Collected Amount, Delivery Fee, COD Fee, Total Fee, Receivable. Payout schedule: not found | `/businesses/{id}/invoices` | seen in UI |
| 10 | Timezone | ISO 8601 with timezone; examples use `+00:00` | API Documentation | seen in docs |
| 11 | Charges | `cod_fee` and `delivery_fee` come back on create. Charge plan: not found (the dashboard has a Calculator, not opened) | API Documentation; dashboard | seen in docs |
| 12 | Validation | See the field tables. 422 returns `causes` per field | API Documentation | seen in docs |
| 13 | Rate limits | not found | - | - |
| 14 | Stores | `store_id` is a string. Managed by API or portal. **This business has no store yet**, and an order needs one | `/businesses/{id}/stores` | seen in UI |
| 15 | Account limits | No block seen. Dashboard lists store, first parcel and payment method as still to do | `/businesses/{id}/dashboard` | seen in UI |

## 3.2 Endpoints

Values: `delivery_type` 1 normal, 2 express. `product_type` 1 parcel, 2 book, 3 document. Weight is in **grams**.

### Location
| Method and path | Input | Returns in `data` |
|---|---|---|
| GET `/api/v2/cities` | - | `cities[]`: id, name |
| GET `/api/v2/cities/{city_id}/zones` | city_id | `zones[]`: id, name, city_id |
| GET `/api/v2/cities/{city_id}/zones/{zone_id}/areas` | city_id, zone_id | `areas[]`: id, name, zone_id |
| GET `/api/v2/area-suggestion` | `search`, min 3 chars | `items[]`: city_id, city_name, zone_id, zone_name, area_id, area_name |
| POST `/api/v2/address-details` | `query`, min 10 chars | city_id, zone_id |

### POST /api/v2/stores
| Field | Type | Required | Limits |
|---|---|---|---|
| name | string | yes | 3-30 chars |
| contact_person_name | string | yes | 3-30 chars |
| contact_person_number | string | yes | valid phone |
| contact_person_secondary_number | string | no | phone |
| address | string | yes | 3-100 chars |
| city_id, zone_id, area_id | integer | yes | |
| lat, lng | number | no | |

Answers **201**. It does not return the store ID, so list the stores afterwards.
```json
{"error":false,"message":"Store created successfully","data":null}
```

### GET /api/v2/stores
`data.stores[]` fields: `id`, `name`, `contact_person_name`, `contact_person_number`, `address`, `city_id`, `zone_id`, `area_id`, `is_active`, `is_approved`, `is_default_pickup_store`, `is_default_return_store`, `pending_count`.

### POST /api/v2/orders
| Field | Type | Required | Limits |
|---|---|---|---|
| store_id | string | yes | |
| merchant_order_id | string | no | < 50 chars |
| delivery_type | integer | yes | 1, 2 |
| product_type | integer | yes | 1, 2, 3 |
| recipient_phone | string | yes | valid phone |
| recipient_secendary_phone | string | no | Spelled this way in the docs |
| recipient_name | string | yes | 2-99 chars |
| recipient_address | string | yes | 10-200 chars |
| city_id, zone_id, area_id | integer | no | |
| special_instruction | string | no | < 255 chars |
| product_description | string | no | < 255 chars |
| item_weight | integer | yes | grams, 1-25,000 |
| item_quantity | integer | no | 1-200 |
| collectable_amount | integer | no | Taka, 0-100,000 |
| is_closed_box | boolean | no | default false |
| is_exchange | boolean | no | default false |

The docs spell the secondary phone field `recipient_secendary_phone` here but `recipient_secondary_phone` in order details and in the webhook. Test which one works in the sandbox.

Answers **201**.
```json
{"error":false,"message":"Order created successfully","data":{"order":{"consignment_id":"string","store_id":"string","merchant_order_id":"string","collectable_amount":"string","cod_fee":15,"delivery_fee":"string"}}}
```

### POST /api/v2/orders-bulk
Body is an array, not an object: `[ {order}, {order} ]`. Validation errors are keyed by position, such as `0.city_id`. Answers **202**.
```json
{"error":false,"message":"Accepted for processing","data":null}
```

### GET /api/v2/orders/{consignment_id}/details
Accepts the consignment ID or the merchant tracking ID (min 3 chars).
```json
{
  "error": false,
  "message": "Order details",
  "data": {
    "transfer_status": "string",
    "store_id": "string",
    "consignment_id": "string",
    "merchant_order_id": "string",
    "recipient_name": "<redacted>",
    "recipient_phone": "<redacted>",
    "recipient_secondary_phone": "<redacted>",
    "recipient_address": "<redacted>",
    "collectable_amount": "string",
    "collected_amount": "string",
    "cod_fee": 15,
    "delivery_fee": "string",
    "attempt": "<number>",
    "reason": "string",
    "invoice_id": "string",
    "payment_status": "string",
    "updated_at": "2025-07-30T10:11:12+00:00"
  }
}
```

### POST /api/v2/orders/{consignment_id}/cancel
`cancellation_reason` (string, required, < 200 chars). Answers **202**.
```json
{"error":false,"message":"Cancellation confirmed","data":null}
```

### POST /api/v2/orders/reverse-pickup
Required: `store_id`, `product_type`, `customer_phone`, `customer_name` (2-99), `customer_address` (10-200), `city_id`, `zone_id`, `item_weight` (1-25,000 g).
Optional: `merchant_order_id`, `customer_secondary_phone`, `area_id`, `item_quantity` (1-200), `product_value` (1-100,000), `product_description` and `special_instruction` (< 255).

Answers **201**.
```json
{"error":false,"message":"Reverse pickup created","data":{"consignment_id":"string","store_id":"string","merchant_order_id":"string","delivery_fee":"string"}}
```

### POST /api/v2/orders/{consignment_id}/reverse-pickup
The original order must be delivered or partially delivered. Every body field is optional and falls back to that order: the fields above except `product_type`. Same response.

### POST /api/v2/orders/{consignment_id}/exchange
From a delivered order. Optional: `merchant_order_id` (< 50), `collectable_amount` (0-100,000), `item_quantity` (default 1), `item_weight` (1-25,000 g), `product_description` and `special_instruction` (< 255). The new consignment ID starts with `EX`. Answers **201** with `data.order`, the same fields as order create.

### Errors
```json
{"error":true,"message":"Validation error","causes":{"field_name":[{"type":"validation_type","attribute":{}}]}}
```
200 success, 201 created, 202 queued, 404 not found, 422 validation error. The type of `attribute` was not readable; `{}` is a placeholder.

## 3.3 Webhook

Fields: URL, secret, event checkboxes, and a sandbox switch.

- **Setup check:** CarryBee sends `{"event":"webhook.integration"}`. Answer with status **202** and the header `X-CB-Webhook-Integration-Header` set to the exact value shown on the page, `<present, 36 characters>`.
- **Each event:** the `X-Carrybee-Webhook-Signature` header carries your webhook signature. How it is computed: not found.
- At most 3 redirects; valid SSL if https; must answer "within a timeout" (length not stated).
- Retry policy, source IPs and a test button: not found.

Common fields: `event`, `store_id`, `consignment_id`, `merchant_order_id`, `timestamptz`.

| Event | Extra fields |
|---|---|
| `order.created`, `order.updated` | collectable_amount, cod_fee, delivery_fee |
| `order.create-failed` | position, reason, causes (no consignment_id) |
| `order.pickup-requested`, `order.assigned-for-pickup`, `order.picked`, `order.pickup-failed`, `order.pickup-cancelled` | - |
| `order.at-the-sorting-hub`, `order.on-the-way-to-central-warehouse`, `order.at-central-warehouse`, `order.in-transit`, `order.received-at-last-mile-hub` | - |
| `order.assigned-for-delivery` | attempt, agent_name, agent_phone |
| `order.delivery-on-hold`, `order.delivery-failed` | attempt, reason, remarks |
| `order.delivered` | collected_amount, attempt, remarks |
| `order.partial-delivery`, `order.paid-return` | collected_amount, attempt, reason, remarks |
| `order.returned` | reason, remarks |
| `order.exchange` | collected_amount, reason, remarks |
| `order.paid` | invoice_id |
| `order.returned-at-sorting`, `order.returned-in-transit`, `order.returned-to-merchant` | - |

```json
{"event":"order.delivered","store_id":"a1b2c3d4","consignment_id":"FX1212124433","merchant_order_id":"order-1234","timestamptz":"2025-07-30T10:11:12+00:00","collected_amount":60,"attempt":1,"remarks":"This field may or may not contain data"}
```

## 3.4 Not found in the CarryBee portal

- API to edit an order; statuses in which cancel is allowed
- Payment, balance or price API; charge plan; payout schedule; return fee
- `transfer_status` and `payment_status` values
- Rate limits, IP allow-list, lock-out rules, key expiry
- Bulk maximum
- `merchant_order_id` uniqueness rule
- Webhook signature method, retry policy, timeout and source IPs

Not checked: FAQ answers (only the questions were read), Calculator, Operators, Payment Settings, Pickup Requests and Analytics.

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
