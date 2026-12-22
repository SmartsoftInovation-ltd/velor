# Existing System — What RedX Plugs Into

> Phase 1 · Full system analysis: [Steadfast plan](../../steadfast/01-project-discovery/existing-system-analysis.md). This page lists only the pieces the RedX provider uses, with their state on 2026-12-22.

## Shared courier framework (built)

| Piece | File | What RedX uses |
|---|---|---|
| Provider contract | `backend/src/service/couriers/providers/CourierProvider.js` | Base class with not-supported defaults; `SHIPMENT_STATUSES` (11 values), `SHIPMENT_BUCKETS` (7); `DEFAULT_CAPABILITIES` already has `cancel`, `sandbox`, `bulk`, `chargeQuote`, `webhookAuth`, `weightUnit`. RedX needs a few more methods and flags ([RDX-002](../11-risk-and-decisions/architecture-decisions.md)) |
| Registry | `providers/index.js` | Add `redx: () => require("./redx/redxProvider").redxProvider` to `BUILT_IN` |
| Steadfast provider | `providers/steadfast/*` | The **pattern** to copy: client (only HTTP module) → response normaliser (envelope) → mapper (refuse, never truncate) → status table (never throws) → provider |
| Call log + redaction | `courierLog.js` | `logCall({provider:"redx", …})`. `SECRET_KEY` regex already matches `token`, `authorization`; RedX's header name `API-ACCESS-TOKEN` does **not** match (see [coding-guidelines](../07-implementation-plan/coding-guidelines.md)) and its phone field `customer_phone` is not in `PHONE_KEYS` |
| Pause store | `courierPauseStore.js` | `keyFingerprint(token)`, `setKeyPause("redx", hash, …)` for auth failures and 429 |
| Rate limiter | `courierRateLimiter.js` | Stub that always resolves; RedX passes its own `rpm` |
| Seller settings API | `controller/courierSettings.controller.js` (`COURIERS = ["steadfast"]`), routes `GET|PATCH /courier/settings/:courier`, `POST /courier/settings/:courier/test` in `routes/api/courier.api.js:54-62` | Add `"redx"`; owner-editable fields drive what the seller sees |
| Settings framework | `settings/definitions.js`, `settings.service.js`, `testers.js` | New `redx` section, feature flag, webhook URL, tester |
| Per-tenant webhooks | `routes/api/hooks.api.js`, `middleware/webhookTenant.middleware.js`, `Tenant.webhookKey` (32 random bytes, base64url, immutable) | New `/hooks/redx/:webhookKey` route |
| Dashboard | `components/courier/SteadfastSettings.tsx` (reuses `IntegrationForm`), `components/courier/shipmentMeta.ts`, `pages/Courier/Courier.tsx` | `RedxSettings.tsx` card next to Steadfast; status labels say "Checking with Steadfast" for `unknown_booking`, which must become provider-neutral |

## Shared framework (planned, not built)

Designed in the Steadfast plan; RedX sprints 02–04 depend on them.

| Piece | Steadfast design | Steadfast sprint |
|---|---|---|
| `Shipment`, `ShipmentEvent`, `CourierBatch`, `CourierApiLog`, `CourierWebhookEvent`, `CourierIntegrationState` | [database-design §4](../../steadfast/05-architecture/database-design.md) | 02 |
| `ShipmentService` (book, retry, reconcile), `/shipments` API | [backend-design §3–4](../../steadfast/05-architecture/backend-design.md) | 02 |
| Courier queue + worker, socket bridge | [backend-design §6](../../steadfast/05-architecture/backend-design.md) | 03 |
| Shipments list/detail, Book modal | [wireframes](../../steadfast/06-ui-ux/wireframes.md) | 03–04 |
| Bulk batches | [data-flow §2](../../steadfast/05-architecture/data-flow.md) | 04 |
| Polling scheduler, webhook pipeline | [data-flow §3–4](../../steadfast/05-architecture/data-flow.md) | 05 |

## Order data available for a RedX booking

| RedX field | Velor source | Gap |
|---|---|---|
| `customer_name` | `order.shippingInfo.fullName` | — |
| `customer_phone` | `order.shippingInfo.phone` | Format rule unknown at RedX (RU14); we normalise to `01XXXXXXXXX` like Steadfast |
| `customer_address` | `order.shippingInfo.address` (+ `city`, `postalCode`) | — |
| `delivery_area_id` | **none stored** | Picked by staff from `GET /areas`, prefilled from `postalCode` ([RDX-010](../11-risk-and-decisions/architecture-decisions.md)) |
| `cash_collection_amount` | Order due (same rule as Steadfast COD) | — |
| `parcel_weight` | `order.productWeight` (grams) or product/variant `weight` (unit not documented) | Unit on create unclear (RU1); default weight when 0 |
| `value` | Product subtotal | Owner decision RQ3 |
| `merchant_invoice_id` | `order.invoiceId` (`-R<n>` on rebook) | Uniqueness unknown (RU3) |
| `pickup_store_id` | Settings default or per-booking choice | From `GET /pickup/stores` |
| `parcel_details_json` | Order lines (name, category, line value) | Limits unknown |
