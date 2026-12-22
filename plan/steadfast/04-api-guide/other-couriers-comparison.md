# Other Couriers: Pathao, CarryBee, RedX

> [API guide](README.md) · Read 2026-12-22 in the same portal session as S4 ([full report](sources/courier-api-report-2026-12-22.md), sections 2–5). **Not in scope to build.** Pathao's existing integration stays untouched in this project. This page exists to test that the CourierProvider interface ([backend-design.md](../05-architecture/backend-design.md), [proposed-architecture.md](../05-architecture/proposed-architecture.md)) will fit the next couriers without a redesign.

## Side by side

| | SteadFast | Pathao | CarryBee | RedX |
|---|---|---|---|---|
| Live base URL | `portal.packzy.com/api/v1` | `api-hermes.pathao.com` | `developers.carrybee.com` | `openapi.redx.com.bd/v1.0.0-beta` |
| Auth | 2 static headers (`Api-Key`, `Secret-Key`) | OAuth password grant → bearer token, 5 days, refresh token; needs the **login password** | 3 static headers (`Client-ID`, `Client-Secret`, `Client-Context`) | Static JWT in `API-ACCESS-TOKEN: Bearer …` |
| Sandbox | none | yes (shared test credentials) | yes (own credentials) | yes (own token) |
| Location ids on create | none (free-text address) | city/zone/area (optional, inferred from address) | city/zone/area (optional) | `delivery_area_id` |
| Weight on create | not sent | kg, 0.5–10 | **grams**, 1–25,000 | unit unclear (grams elsewhere) |
| Store / pickup id | none (pickup separate) | `store_id` required | `store_id` (string) required | `pickup_store_id` optional |
| Bulk | ≤ 500, results in the response | `{"orders":[...]}`, 202, **no per-item result** | bare array, 202, results **by webhook** (`order.create-failed` by position) | none |
| Cancel API | none | none | yes | yes (`PATCH /parcels`) |
| Return / reverse API | return request (undelivered only) | none | reverse pickup, exchange | reverse `type` (details unclear) |
| Charge quote API | none | `price-plan` | none (fees returned on create) | `charge_calculator` |
| Balance / payment API | yes | none | none | none |
| Webhook auth | Bearer + HMAC-SHA256 `X-Signature` | shared secret in `X-PATHAO-Signature` (not an HMAC) | `X-Carrybee-Webhook-Signature`, method unknown | token in the callback **URL** |
| Webhook setup handshake | none | response must echo header `X-Pathao-Merchant-Webhook-Integration-Secret` | answer `{"event":"webhook.integration"}` with **202** + header `X-CB-Webhook-Integration-Header` | none |
| Webhook events | 9 | 24 (per-event checkboxes) | 25 | one URL, status in body |
| Not ready to go live because | KYC not submitted | 3 return events not ticked; callback points to `zcommerce-h4ja.onrender.com` | no store; no webhook saved | live token not issued; no callback saved |

## What the provider interface must allow

| Need | Why | Interface consequence |
|---|---|---|
| Capability flags | Cancel, sandbox, charge quote, balance, return request differ per courier | `provider.capabilities = { cancel, sandbox, chargeQuote, balance, returnRequest, bulk: 'sync'|'async'|'none', webhookAuth: 'hmac'|'sharedSecret'|'urlToken'|'signatureUnknown' }`. The UI hides actions a provider cannot do |
| Async bulk | Pathao and CarryBee accept the batch and report later | `CourierBatch` items must stay `submitted` until a webhook or poll completes them; matching by `merchant_order_id` (Pathao) or array position (CarryBee). Steadfast completes them synchronously |
| Token lifecycle | Pathao's token expires in 5 days and is issued from the login password | A per-provider auth adapter with cached token + refresh; changing the Pathao password breaks the integration (credential note for 03-credentials) |
| Units and location | kg vs grams; location ids required by some | Mapper per provider; Shipment stores weight in grams and optional `{cityId, zoneId, areaId}` |
| Store / pickup ids | Required by Pathao and CarryBee | Per-tenant provider settings hold a default store id |
| Webhook verification | Four different schemes | `parseWebhook(req)` per provider receives the raw body and headers; the generic hooks route stays `/hooks/:provider/:webhookKey` |
| Webhook handshake | Pathao and CarryBee require a specific response header / status during setup | `provider.webhookHandshake(req)` hook that may answer before normal processing |
| Status vocabularies | Steadfast statuses vs Pathao/CarryBee event names vs RedX statuses | Each provider maps to the shared Shipment buckets ([status-lifecycle.md](business-rules/status-lifecycle.md#buckets-app)) |

None of these needs a change to the v1 Steadfast scope; they only constrain how the interface is shaped.

## Security notes seen in the same session

- Pathao's webhook callback points to `zcommerce-h4ja.onrender.com`, and Steadfast's to `cyclone-mern2403.onrender.com`. Neither is Velor. See R19 / Q13 in [technical-risks.md](../11-risk-and-decisions/technical-risks.md).
- Pathao's sandbox credentials are shared and public on its developer page; they are not secrets, but never mix them with live ones in settings.
- RedX puts its webhook credential in the URL: the whole callback URL must be stored and shown as a secret.
