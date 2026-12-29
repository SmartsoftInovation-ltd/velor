# Existing System Analysis (Pathao view)

> Phase 1 · Back to [README](../README.md). The platform-wide analysis (stack, tenancy, settings framework, queues, order lifecycle) is unchanged and lives in the Steadfast plan: [../../steadfast/01-project-discovery/existing-system-analysis.md](../../steadfast/01-project-discovery/existing-system-analysis.md). This page adds only what matters for Pathao.

## 1. What changed since the Steadfast analysis

The Steadfast work shipped two slices (commits `8132438` … `ba14495`):

| Slice | Files | Use for Pathao |
|---|---|---|
| Sprint 0: seller courier settings | `backend/src/controller/courierSettings.controller.js`, `routes/api/courier.api.js:53-62` (`GET/PATCH /courier/settings/:courier`, `POST /courier/settings/:courier/test`), `middleware/rateLimit.middleware.js` (`courierTestLimiter`), `dashbaord/src/components/courier/SteadfastSettings.tsx` | Add `"pathao"` to `COURIERS` (`courierSettings.controller.js:16`) and mark Pathao fields `ownerEditable` |
| Sprint 1: provider foundation | `providers/CourierProvider.js`, `providers/index.js`, `providers/steadfast/*`, `courierLog.js`, `courierPauseStore.js`, `courierRateLimiter.js`, `tests/fixtures/steadfast/*`, `dashbaord/src/components/courier/types.ts`, `shipmentMeta.ts` | Pathao implements the same contract; extensions in [backend-design §1](../05-architecture/backend-design.md#1-interface-extensions) |

Not built yet (Steadfast sprints 2–5): `Shipment`, `ShipmentEvent`, `CourierBatch`, `CourierApiLog`, `CourierWebhookEvent`, `CourierIntegrationState` models; `courier` BullMQ queue and `worker:courier`; polling cron; `/shipments` routes; the Ready to Ship, Shipments and Settings pages. Pathao reuses all of them.

## 2. Order data Pathao needs

| Pathao field | Our source | Note |
|---|---|---|
| `recipient_name` | `order.shippingInfo.fullName` (`order.model.js:38`) | 3–100 chars |
| `recipient_phone` | `order.shippingInfo.phone` (`:39`) | 11 chars |
| `recipient_address` | `order.shippingInfo.address` (`:40`) | 10–220 chars |
| `recipient_city` / `_zone` / `_area` | **none** — only `shippingInfo.city` (district name, `:42`); ids commented out (`:46-57`) | Resolved per shipment ([PTH-008](../11-risk-and-decisions/architecture-decisions.md)) |
| `amount_to_collect` | `order.finalAmount` (`:94`), 0 when prepaid (`paymentMethod`/`paymentStatus`, `:99-104`) | Integer |
| `item_quantity` | `order.totalQuantity` (`:243`) | |
| `item_weight` | none per order; `product.weight` / `variant.weight` exist (`product.model.js:105`, `variant.model.js:100`, default 0, unit undocumented) | 0.5–10 kg; default from settings (PQ4) |
| `merchant_order_id` | `order.invoiceId` (`:162`) | Our idempotency hint ([PTH-004](../11-risk-and-decisions/architecture-decisions.md)) |
| `special_instruction` | `order.shippingInfo.note` (`:45`) | |
| `store_id` | `TenantSettings.pathao.storeId` | Pickup location |

## 3. Tenancy primitives Pathao must use

Same as Steadfast: `tenantPlugin` on every model, `runForTenant` / `resolveWebhookTenant` for hooks, `tenantAwareQueue` + `tenantJob` for jobs, `cache.util` `t:<tenantId>:` keys for tenant data, `p:courier:pathao:*` for platform data (location lists). See [codebase-conventions.md](codebase-conventions.md).
