# Existing Pathao Implementation Audit

> Phase 1. Read-only audit, 2026-12-22, branch `developement` at `ba14495`. Every claim cites a repo-relative `file:line`. Back to [README](../README.md) · Related: [dependency-analysis.md](dependency-analysis.md) · Steadfast audit (shared parts such as `Merchant`, `CourierTable`, courier return): [../../steadfast/01-project-discovery/existing-courier-analysis.md](../../steadfast/01-project-discovery/existing-courier-analysis.md)

## 1. Summary

- Pathao is the only courier whose legacy code is still the live path. Steadfast now has a new provider (not yet wired to routes); Pathao has none.
- Credentials: `TenantSettings.data.pathao` (Platform Console only, superadmin). Sellers cannot edit them (`backend/src/controller/courierSettings.controller.js:16` lists only `steadfast`).
- Booking is synchronous: controller → `PathaoCourier` → axios. No timeout, no idempotency key, no queue, no reconcile.
- Status sync: the per-tenant webhook is accepted but **updates nothing** (D2). No polling.
- The bearer token is written to the log on every order-info call (D1).
- A successful booking is lost on save, the same failure class as Steadfast BUG-073 (D3).

## 2. Component inventory

| # | Component | What it does today | Recommendation |
|---|---|---|---|
| 1 | `backend/src/service/couriers/PathaoCourier.js:1-248` | `createOrder` (single), `bulkOrderByIds` (sequential loop of singles), `getOrderInfo`, `handlePathaoWebhook`, `processWebhook` | **Replace** with `providers/pathao/*` ([backend-design](../05-architecture/backend-design.md)). Keep the constant-time secret check idea |
| 2 | `backend/src/service/couriers/PathaoAuth.js:1-117` | OAuth password grant, refresh grant, `getValidToken` | **Replace** with `pathaoTokenManager.js` (early refresh, single-flight, fallback to password grant, credential-bound cache key) |
| 3 | `backend/src/service/couriers/pathaoTokenStore.js:1-48` | `MerchantTokenStore` (tokens on the legacy `Merchant` doc) and `RedisTokenStore` (`t:<tenantId>:courier:pathao:token`, 30-day TTL) | **Replace**; Redis store idea kept, key changed ([PTH-003](../11-risk-and-decisions/architecture-decisions.md)) |
| 4 | `backend/src/service/couriers/courierCityZone.js:1-60` | City / zone / area lists with the tenant's own account (BUG-004 fix) | **Replace** with cached `pathaoLocations.js`; keep the 4xx-passthrough / 502 rule |
| 5 | `backend/src/service/couriers/BaseCourier.js:1-24` | Abstract class, never implemented beyond `createOrder` | **Retire** with the legacy classes |
| 6 | `backend/src/controller/courier.controller.js:17-110,145-149` | Pathao booking, bulk, short info, lookups, webhook entry | **Modify** → new handlers on the shared shipment routes; legacy routes become thin proxies, then go |
| 7 | `backend/src/routes/api/courier.api.js:9-39` | `/courier/pathao-create-order`, `/pathao-bulk-create-orders`, `/order-shortinfo/:id`, `/cities`, `/zone/:cityId`, `/areas/:zoneId` | **Retire** after the new routes ship (proxies during transition) |
| 8 | `backend/src/routes/api/hooks.api.js:13` + `backend/src/middleware/webhookTenant.middleware.js:8-15` | `POST /hooks/pathao/:webhookKey` → tenant from key | **Reuse** routing and middleware; replace the handler body |
| 9 | `backend/src/settings/definitions.js:85-97` (`pathao` section) | `enabled, baseUrl, clientId, clientSecret*, username, password*, storeId, webhookSecret*` | **Modify**: `environment` enum instead of free-form `baseUrl`, `ownerEditable`, integration secret, booking defaults ([database-design §2](../05-architecture/database-design.md#2-tenantsettings-pathao-section)) |
| 10 | `backend/src/settings/testers.js:56-64` | Test button issues a token only | **Modify**: issue token **and** `GET /stores`, report whether the saved `storeId` is in the list and active |
| 11 | `backend/src/integrations/config.js:115-139` `getCourierConfig("pathao")` | Maps settings to the legacy "Merchant" shape (`merchantID`, `merchantSecret`, `baseURL`, `store_id`) | **Modify**: add a provider-native context builder; keep the legacy shape until retirement |
| 12 | `backend/src/settings/settings.service.js:274` | Builds `/api/v1/hooks/pathao/<webhookKey>` | **Reuse** (shown on the seller settings card) |
| 13 | `backend/src/models/order.model.js:37-62` `shippingInfo` | `city` (district name) and free `address`; Pathao `city/zone/area` ids are commented out (`:46-57`) | **Keep**; Pathao ids live on the Shipment, not the Order ([PTH-008](../11-risk-and-decisions/architecture-decisions.md)) |
| 14 | `frontend/src/components/checkout/billing-form.tsx:7` | Checkout "District" is one of 5 fixed names (Dhaka, Chattogram, Sylhet, Khulna, Rajshahi) | **Keep** in v1; city auto-match uses it (open question PQ6) |
| 15 | `dashbaord/src/pages/Settings/StoreSettings/integrationMeta.tsx:100-115` | Platform Console Pathao form (base URL placeholder is the live URL) | **Modify**: environment select, new fields |
| 16 | `dashbaord/src/components/tables/CourierTable/CourierTable.tsx:130-143,193` | Reads `merchantId_pathao` from localStorage, posts to `/courier/pathao-create-order` | **Replace** by the shared Ready-to-Ship page |
| 17 | `dashbaord/src/components/courier/CourierForm.tsx:17` | Legacy "Create Courier Merchant" still lists Pathao | **Retire** (shared with Steadfast plan) |
| 18 | `dashbaord/src/components/tables/OrderTable/FraudCheckModal.tsx:10` | Hard-coded Pathao sample ratio | Out of scope (no Pathao fraud API in S4) |
| 19 | `backend/src/migrations/001-import-env-settings.js:42-49` | Imported a legacy Pathao `Merchant` disabled (no login) | Nothing to do; new migration only adds fields |
| 20 | Tests: `backend/tests/unit/pathaoAuth.test.js`, `backend/tests/unit/pathaoWebhook.test.js`, `backend/tests/integration/courier.test.js:38-60` | Token store choice, refresh, webhook secret check, BUG-004 | **Keep** until the legacy code is removed; new tests sit beside the provider |

## 3. How a Pathao booking runs today

```mermaid
sequenceDiagram
  participant UI as CourierTable.tsx
  participant API as POST /courier/pathao-create-order
  participant C as courier.controller.createPathaoOrder
  participant P as PathaoCourier.createOrder
  participant A as PathaoAuth.getValidToken
  participant PA as Pathao API
  participant DB as Order
  UI->>UI: merchantId from localStorage (blocks if missing)
  UI->>API: {merchantId, orderId}
  API->>C: authGuard + authorize(courier-delivery, add)
  C->>C: getCourierConfig("pathao") (merchantId ignored inside a tenant)
  C->>P: new PathaoCourier(config).createOrder(orderId)
  P->>DB: Order.findById
  P->>A: token from Redis, else password grant
  P->>PA: POST /aladdin/api/v1/orders (no merchant_order_id, weight 0.5, COD = finalAmount)
  PA-->>P: 200 {consignment_id, order_status:"Pending", delivery_fee}
  P->>DB: orderStatus = "COURIER_Pending" → save() fails enum validation
  P->>P: catch: console.log(err.response.data) → TypeError (err.response undefined)
  P-->>UI: 500 — parcel exists at Pathao, consignment id lost
```

Fields sent (`PathaoCourier.js:31-39`): `store_id`, `recipient_name`, `recipient_phone`, `recipient_address`, `delivery_type: 48`, `item_type: 2`, `item_quantity`, `item_weight: 0.5`, `amount_to_collect`. Not sent: `merchant_order_id`, `recipient_secondary_phone`, `recipient_city/zone/area`, `special_instruction`, `item_description`.

## 4. Status sync today

- `POST /hooks/pathao/:webhookKey` (`hooks.api.js:13`) → `resolveWebhookTenant` → `handlePathaoHook` (`courier.controller.js:145-149`) → `PathaoCourier.handlePathaoWebhook` (`PathaoCourier.js:205-221`).
- Auth: `X-PATHAO-Signature` compared with `settings.pathao.webhookSecret` using `secretEquals` (constant time); an unset secret or a disabled integration rejects with 401 (`courier.controller.js:148`, `PathaoCourier.js:209`). This part is correct.
- The response sets `X-Pathao-Merchant-Webhook-Integration-Secret` to the **same** `webhookSecret` (`PathaoCourier.js:213`). The portal shows a separate 36-character integration value; whether the two are equal is not known (U9).
- It answers `202` first, then processes in the same request (`PathaoCourier.js:214-216`). Processing errors are swallowed (`:242-244`); the event is never stored, so nothing can be replayed.
- `processWebhook` reads `body.order_status` (`PathaoCourier.js:227`). Pathao's payload has `event`, not `order_status` (S4 §2.3), so the `if` at `:231` is always false: **no webhook has ever updated an order**.
- No polling job exists. Store events (`store.created`, `store.updated`) are ignored.

## 5. Credentials and tokens today

| Store | Holds | Written by | Read by |
|---|---|---|---|
| `TenantSettings.data.pathao` | `baseUrl`, `clientId`, `clientSecret`, `username`, `password`, `storeId`, `webhookSecret` (`definitions.js:85-97`) | Platform Console (superadmin) | Booking, lookups, webhook, tester |
| Redis `t:<tenantId>:courier:pathao:token` | `{access_token, refresh_token, token_expiry}` JSON, TTL 30 days (`pathaoTokenStore.js:27-31,45`) | `PathaoAuth.saveTokens` | `PathaoAuth.getValidToken` |
| `Merchant` document | `access_token`, `refresh_token`, `token_expiry` (`pathaoTokenStore.js:5-24`) | Legacy path only (no tenant) | Legacy path only |
| Source code | Sandbox login `test@pathao.com` and its 10-character password as literals (`PathaoAuth.js:40-42`) | — | Non-tenant, non-production fallback |

## 6. Defects found

Suggested `BUGS_FOUND.md` ids start at BUG-076 (last used: BUG-075). This plan does not edit `BUGS_FOUND.md`.

| # | Severity | Defect | Evidence |
|---|---|---|---|
| D1 | **High** | **Bearer token written to logs**: `console.log("Access Token:", accessToken)` on every order-info call. Anyone with log access can act on the seller's Pathao account for up to 5 days | `PathaoCourier.js:177` |
| D2 | **High** | **Webhooks never update anything**: handler reads `body.order_status`; Pathao sends `event`. Status, delivery fee and COD collected are all dropped | `PathaoCourier.js:226-238`; S4 §2.3 |
| D3 | **High** | **Consignment lost after Pathao accepts the parcel** (BUG-073 class): `orderStatus = "COURIER_" + order_status` is outside the enum, so `save()` fails after the parcel exists; a retry books a second parcel | `PathaoCourier.js:63`; enum `order.model.js:147-157` |
| D4 | **High** | **Cached token is not tied to the credentials**: the key is per tenant only. After a seller switches Pathao account or sandbox → live, the old account's token keeps being used (up to 5 days, then its refresh token, for up to 30 days of Redis TTL) — parcels land in the wrong account | `pathaoTokenStore.js:31`, `:27,45` |
| D5 | High | **No idempotency**: no `merchant_order_id`, no unique guard, no reconcile. A double click or a retry after a timeout books twice | `PathaoCourier.js:31-39`; `CourierTable.tsx:139-143` |
| D6 | High | **Refresh failure is permanent**: when the refresh grant fails, `getValidToken` throws and never falls back to the password grant; every later call repeats the failing refresh until the Redis key expires | `PathaoAuth.js:72-96,108-110` |
| D7 | Medium | Error handler crashes: `console.log(err.response.data)` throws `TypeError` when `err.response` is undefined (network error, D3's validation error), masking the real cause; `getOrderInfo` has the same bug | `PathaoCourier.js:67`, `:193` |
| D8 | Medium | Every failure becomes HTTP 500 ("Failed to create Pathao order: …"), including Pathao 4xx validation errors and our own 404 | `PathaoCourier.js:68`, `:195-198`; `PathaoAuth.js:64-67,91-94` |
| D9 | Medium | Hard-coded sandbox login (email + 10-char password) in source; the non-production fallback sends it with a non-API `base_url` field, and the production fallback sends no `grant_type` at all | `PathaoAuth.js:34-43` (BUG-004 removed this from `courierCityZone.js` only) |
| D10 | Medium | Free-form `baseUrl`: a superadmin typo sends the seller's **password** to any host; an empty value silently falls back to the sandbox | `definitions.js:89`; `PathaoAuth.js:12`; `PathaoCourier.js:13`; `courierCityZone.js:16` |
| D11 | Medium | Field limits not enforced: phone not normalised to 11 digits, name 3–100 and address 10–220 not checked, COD not an integer, weight fixed at 0.5 kg | `PathaoCourier.js:32-39`; limits in S4 §2.2 |
| D12 | Medium | Prepaid orders are sent with COD = `finalAmount` (same as Steadfast D13) | `PathaoCourier.js:39` |
| D13 | Medium | Webhook processing runs after the 202 inside the request, errors swallowed, nothing stored, no dedupe | `PathaoCourier.js:214-216,242-244` |
| D14 | Medium | Response header echoes the signature secret as the integration secret; if the portal's 36-char value differs, Pathao may mark the webhook as failing (unverified, U9) | `PathaoCourier.js:213` |
| D15 | Low | Dead fallback `store_id: … \|\| 148890` (somebody's real store id) | `PathaoCourier.js:31` |
| D16 | Low | Full webhook body logged (`console.log("Pathao webhook received:", req.body)`) | `PathaoCourier.js:212` |
| D17 | Low | No HTTP timeouts on any Pathao call | `PathaoAuth.js:58,76`; `PathaoCourier.js:28,180`; `courierCityZone.js:23` |
| D18 | Low | City/zone/area lists fetched live on every dropdown open (no cache); `getAreas` returns `body.data` while the other two return the whole body | `courierCityZone.js:20-57` |
| D19 | Low | `GET /courier/order-shortinfo/:id` reads `req.body.merchantId` on a GET; the param is a consignment id though the comment says internal order id; the raw Pathao body is returned | `courier.controller.js:61-71`; `courier.api.js:20-24` |
| D20 | Low | Token expiry used to the last millisecond (no margin) and no lock, so parallel requests near expiry each refresh | `PathaoAuth.js:50,99-114` |
| D21 | Low | Bulk returns `err.response?.data` per order to the client, unfiltered | `PathaoCourier.js:148-156` |
| D22 | Low | Test button proves only that a token is issued, not that `storeId` belongs to the account | `testers.js:56-64` |

D1 is a one-line hotfix ([sprint-00 tasks](../12-development/sprint-00-tasks.md)). D2–D22 are fixed by design in the new provider; they are listed so the migration does not reintroduce them.

## 7. Reuse / Replace / Retire

```mermaid
flowchart LR
  subgraph Reuse
    A[TenantSettings pathao section, extended]
    B[hooks route + resolveWebhookTenant]
    C[getWebhookUrls pathao]
    D[secretEquals]
    E[courierSettings controller and IntegrationForm]
    F[CourierProvider, registry, courierLog, courierPauseStore]
  end
  subgraph Replace
    G[PathaoCourier]
    H[PathaoAuth + pathaoTokenStore]
    I[courierCityZone]
    J[Pathao webhook handler body]
    K[settings tester pathao]
  end
  subgraph Retire
    L[/courier/pathao-* and lookup routes/]
    M[BaseCourier]
    N[MerchantTokenStore]
  end
```

Order of removal: [migration-strategy.md](../07-implementation-plan/migration-strategy.md).
