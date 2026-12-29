# Existing System Analysis

> Phase 1 · The platform is described in full in the [Steadfast system analysis](../../steadfast/01-project-discovery/existing-system-analysis.md) (request lifecycle, multi-tenancy, settings, orders, background jobs, realtime, RBAC, audit). This page adds only what CarryBee touches differently.

## CarryBee-specific facts about the system

| Topic | What exists | Why it matters for CarryBee |
|---|---|---|
| Order address | `Order.shippingInfo` = `fullName`, `phone`, `address`, `email`, `city`, `postalCode`, `note`, `country`, `deliveryZone` (`backend/src/models/order.model.js:36-68`). City/zone/area id fields are commented out (lines 46-57) | CarryBee works with integer city/zone/area ids; we resolve them per booking |
| Order weight | `Order.productWeight`, "in grams" (`order.model.js:69`), often 0 (`order.controller.js:254` sets 0 for some flows) | `item_weight` is required, 1-25,000 g |
| Product weight | `Product.weight`, `Variant.weight`, numbers with no unit (`product.model.js:105`, `variant.model.js:100`) | Not usable until the unit is confirmed (CQ4) |
| Invoice id | `Order.invoiceId` (`order.model.js:162`), string, may be null | Becomes `merchant_order_id` (< 50 chars); orders without one cannot be booked |
| Pickup points | `OutletInformation` (tenant-scoped, `outletInformationModel.js:7-106`): `locationName`, `address`, `managerName`, `managerMobile`, `email` | Prefills the CarryBee store form |
| Webhook key | `Tenant.webhookKey`, unique and immutable (`models/platform/tenant.model.js:60-64`) | One URL per tenant per provider, as for Steadfast |
| Settings | `TenantSettings` sections with `enum`, `integer`, `secret`, `uri`, `ownerEditable`, `readOnly` (`backend/src/settings/definitions.js`, `settings.service.js:127-143`) | The `carrybee` section needs no framework change |
| Rate limiting | `express-rate-limit` with Redis stores (`middleware/rateLimit.middleware.js:201-210` for courier tests) | Reused for the CarryBee test and webhook limits |

## Multi-tenancy reminders

Every new field lives on tenant-scoped models (`tenantPlugin`). Platform-wide caches (CarryBee city/zone/area lists) use the `p:` prefix; tenant data uses `t:<tenantId>:`. Workers run through `tenantJob`. See the [Steadfast analysis §2](../../steadfast/01-project-discovery/existing-system-analysis.md#2-multi-tenancy-the-most-important-constraint).
