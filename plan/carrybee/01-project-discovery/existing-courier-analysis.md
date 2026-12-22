# Existing Courier Analysis (CarryBee view)

> Phase 1 · Read on 2026-12-22, branch `developement` at `ba14495`. Companion to the [Steadfast audit](../../steadfast/01-project-discovery/existing-courier-analysis.md), which covers the legacy Steadfast and Pathao code in depth. This page answers two questions: is there any CarryBee code today, and what in the shared courier framework must change for CarryBee to plug in.

## 1. Summary

- **No CarryBee code exists** anywhere in `backend/`, `dashbaord/` or `frontend/`. `grep -riE "carry[ _-]?bee"` (excluding `node_modules`, `.git` and `plan/`) matches only `courier-api-report.md` at the repo root. There is no CarryBee model, setting, route, provider, test, fixture, migration, env var, permission or UI string.
- The **shared provider framework** from the Steadfast work is in place as pure code: `CourierProvider` contract, provider registry, Redis pause store, rate-limiter stub, redacting logger, and the seller-facing settings controller. The **Shipment model, queues, workers, webhook processing and shipment routes are not built yet**: they belong to Steadfast Sprints 2-5 ([steadfast sprint overview](../../steadfast/08-sprints/sprint-overview.md)). CarryBee booking therefore depends on those sprints ([sprint-overview](../08-sprints/sprint-overview.md#dependencies-on-the-steadfast-track)).
- Legacy dashboards list other couriers by hard-coded name (RedX, PaperFly, eCourier) but not CarryBee.

## 2. Search evidence

| Search | Result |
|---|---|
| `grep -rniE "carry[ _-]?bee" --exclude-dir={node_modules,.git,plan} .` | `./courier-api-report.md` only |
| `grep -rniE "redx\|carrybee" backend/src dashbaord/src` | 4 dashboard files, RedX only (section 3) |
| `find backend/src -ipath "*shipment*"` | no model, route or service file; the word appears only in comments/JSDoc of `providers/**` and `courierLog.js` |
| `ls backend/src/models` | no `shipment*`, `courierBatch*`, `courierWebhookEvent*`, `courierApiLog*`, `courierIntegrationState*` |
| `ls backend/src/queues backend/src/workers` | audit, email, image, sms only; no courier queue or worker |

## 3. Shared framework inventory (reuse as is)

| Piece | File:line | What CarryBee reuses |
|---|---|---|
| Provider contract | `backend/src/service/couriers/providers/CourierProvider.js:1-97` | Subclass it; `SHIPMENT_STATUSES` (line 5), `SHIPMENT_BUCKETS` (line 11), `DEFAULT_CAPABILITIES` (lines 13-24), `notSupported()` → 422 `ACTION_NOT_SUPPORTED` |
| Registry | `backend/src/service/couriers/providers/index.js:9-11` | Add `carrybee: () => require("./carrybee/carrybeeProvider").carrybeeProvider` to `BUILT_IN` |
| Steadfast provider (pattern) | `providers/steadfast/steadfastProvider.js` (client per call, `rejectedLocally`, `failedResult`, `bookedResult`) | Same structure for `carrybeeProvider.js` |
| Status table (pattern) | `providers/steadfast/steadfastStatus.js:23-56` (table, require-time drift check, never-throw `mapStatus`) | Same structure for `carrybeeStatus.js` |
| Response normaliser (pattern) | `providers/steadfast/steadfastResponse.js` (one envelope, error signals from provider fields only) | Same envelope for `carrybeeResponse.js` |
| HTTP client (pattern) | `providers/steadfast/steadfastClient.js:30-80` (axios instance, `validateStatus: () => true`, pause check, read retries, timeouts from `COURIER_HTTP_*`) | Same, with CarryBee headers and no Steadfast lock-out constant |
| Pause store | `backend/src/service/couriers/courierPauseStore.js:9-87` (`keyFingerprint`, `p:courier:<provider>:pause:<hash>`) | As is, provider `carrybee`, hash of `Client-ID` + env |
| Rate limiter | `backend/src/service/couriers/courierRateLimiter.js:6-8` (stub, always resolves) | As is; the real token bucket (Steadfast later sprint) serves both |
| Call logger | `backend/src/service/couriers/courierLog.js:7-18` (`formatCallLine`, `logCall`) | As is (`[Courier:carrybee] …`); redaction needs keys added (section 4) |
| Seller settings API | `backend/src/controller/courierSettings.controller.js:16-80`; routes `backend/src/routes/api/courier.api.js:54-61` (`GET/PATCH /courier/settings/:courier`, `POST …/test`, `courier-merchant` permission, `courierTestLimiter`) | Generic by `:courier`; CarryBee is added to `COURIERS` |
| Settings framework | `backend/src/settings/definitions.js:99-110` (steadfast section), field types `enum`/`integer`/`secret`/`uri`, `ownerEditable`, `readOnly` | New `carrybee` section |
| Connection testers | `backend/src/settings/testers.js:19-80` | New `carrybee` tester |
| Webhook routing | `backend/src/routes/api/hooks.api.js:6-14`, `backend/src/middleware/webhookTenant.middleware.js:8-17`, `Tenant.webhookKey` (`models/platform/tenant.model.js:60-64`, unique, immutable) | New route `/hooks/carrybee/:webhookKey` |
| Webhook URL builder | `backend/src/settings/settings.service.js:266-277` (`getWebhookUrls`) | Add `carrybee` |
| Features flag | `backend/src/settings/settings.service.js:182` (`couriers: {pathao, steadfast}`) | Add `carrybee` |
| Dashboard settings card | `dashbaord/src/components/courier/SteadfastSettings.tsx` (reuses `IntegrationForm`), mounted at `dashbaord/src/pages/Courier/Courier.tsx:31` | Pattern for `CarryBeeSettings.tsx`, plus store and webhook panels |
| Dashboard shipment meta | `dashbaord/src/components/courier/shipmentMeta.ts`, `types.ts` | Shared status/bucket labels and tones |

## 4. Gaps in the shared framework for CarryBee

These are the places where today's shared code is Steadfast-shaped. Each is a small, additive change in the CarryBee plan ([backend-design](../05-architecture/backend-design.md), [sprint-01](../08-sprints/sprint-01.md)).

| # | Gap | File:line | Change |
|---|---|---|---|
| G1 | **Redaction misses CarryBee secrets.** `SECRET_KEY` matches `api-key`, `secret-key`, `authorization`, `x-signature`, `password`, `token`, `webhook-token`, `secret`, but **not** `client-id`, `client-secret`, `client-context`, `x-carrybee-webhook-signature`, `x-cb-webhook-integration-header`, `webhook_secret` | `backend/src/service/couriers/courierLog.js:4` | Extend the regex; add tests. **Must land before any CarryBee call is logged** |
| G2 | Phone masking misses CarryBee keys: `customer_phone`, `customer_secondary_phone`, `recipient_secendary_phone`, `recipient_secondary_phone`, `contact_person_number`, `contact_person_secondary_number`, `agent_phone` | `courierLog.js:5` | Add to `PHONE_KEYS` |
| G3 | `CourierContext.credentials` is typed `{apiKey, secretKey}` | `CourierProvider.js:45` | Make it an opaque per-provider object (`{clientId, clientSecret, clientContext}` for CarryBee); add `ctx.environment` |
| G4 | `BookingInput` has no weight, quantity, location, store, product type or speed | `CourierProvider.js:27-36` | Add optional `weightGrams`, `itemQuantity`, `location {cityId, zoneId, areaId}`, `storeId`, `options` (provider-specific). Steadfast ignores them |
| G5 | No contract methods for cancel, reverse pickup, exchange, stores, locations, webhook handshake | `CourierProvider.js:62-80` | Add default-unsupported methods ([CRB-002](../11-risk-and-decisions/architecture-decisions.md)) |
| G6 | Capabilities lack `reversePickup`, `exchange`, `stores`, `locations`, `webhookHandshake`; `bulk: "async"` exists only as a value | `CourierProvider.js:13-24` | Add flags with safe defaults (`false`) |
| G7 | `verifyWebhook` / `parseWebhook` are synchronous and assume a known scheme | `CourierProvider.js:77-79` | Allow a three-way result `verified | unverified | failed` ([signature-verification](../04-api-guide/webhooks/signature-verification.md)) |
| G8 | No raw body on webhook routes: `express.json()` is global | `backend/src/app.js:85` | Raw body for `/hooks/carrybee/*` (shared with Steadfast ADR-017 work) |
| G9 | Settings controller allows only Steadfast | `courierSettings.controller.js:16` (`COURIERS = ["steadfast"]`) | Add `"carrybee"`; the CarryBee tester explains 401/403 like `STEADFAST_REJECTIONS` |
| G10 | Dashboard types are Steadfast-only: `provider: "steadfast"`, `SteadfastStatus`, labels "Checking with Steadfast", error text naming Steadfast | `dashbaord/src/components/courier/types.ts:22`, `shipmentMeta.ts:28`, `shipmentMeta.ts:101-113` | `provider: CourierName`; provider-aware labels via a `providerLabel(provider)` helper |
| G11 | Steadfast's planned Shipment design (not yet built) has a unique active shipment per order and no `kind`, `parentShipment`, `location`, `weightGrams`, `storeId` | [steadfast database-design §4.1](../../steadfast/05-architecture/database-design.md#41-shipment-) | Add these before the Shipment model is first migrated, so no second migration is needed ([database-design](../05-architecture/database-design.md)) |
| G12 | Orders have no structured address | `backend/src/models/order.model.js:36-68` (ids only in comments at 46-57) | Resolve per booking; store ids on the Shipment, not the Order ([location](../04-api-guide/endpoints/location.md)) |
| G13 | Product and variant `weight` have no unit; only `Order.productWeight` says grams | `product.model.js:105`, `variant.model.js:100`, `order.model.js:69` | Weight rule with a tenant default ([field-validation](../04-api-guide/business-rules/field-validation.md#weight-app)) |

## 5. Legacy UI that names couriers

| File:line | What | Plan |
|---|---|---|
| `dashbaord/src/components/courier/CourierForm.tsx:17` | `["Pathao", "RedX", "PaperFly", "eCourier"]` for the legacy `Merchant` form | Do **not** add CarryBee there; CarryBee is connected only through Courier Settings |
| `dashbaord/src/components/courier/CourierUpdate.tsx:14` | same list plus "SteadFast" | unchanged |
| `dashbaord/src/components/tables/CourierTable/CourierTable.tsx:194` | `<option value="redx">` filter | unchanged; the new Shipments list filters by provider |
| `dashbaord/src/components/tables/OrderTable/FraudCheckModal.tsx:9` | sample RedX row | unchanged |

## 6. Known defects relevant to CarryBee

From `backend/BUGS_FOUND.md`: BUG-073 (Steadfast booking loses the tracking code; the reason the Shipment entity exists) and BUG-P2-012 (courier-return list returns every product; matters when CarryBee returns write `CourierReturn`). No CarryBee bug exists because there is no CarryBee code.
