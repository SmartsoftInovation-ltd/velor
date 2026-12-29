# Dependency Analysis (Pathao readers and writers)

> Back to [README](../README.md). The shared `Order.courier` readers (storefront tracking, reports, order list filter) are listed in [../../steadfast/01-project-discovery/dependency-analysis.md](../../steadfast/01-project-discovery/dependency-analysis.md); they keep working because `Order.courier` stays as a summary (ADR-001).

| Reader / writer | What it uses | Effect of the Pathao migration | Handling |
|---|---|---|---|
| `controller/courier.controller.js:17-110` | `PathaoCourier`, `cityZoneService`, `getCourierConfig("pathao")` | Replaced | Thin proxies to the new shipment routes during transition; removed in Pathao Sprint 5 |
| `routes/api/courier.api.js:9-39` | Legacy Pathao routes | Retired | `Deprecation: true` header while proxied |
| `controller/courier.controller.js:145-149` → `hooks.api.js:13` | Webhook URL already registered in sellers' Pathao portals | **URL must not change** | Same path `/hooks/pathao/:webhookKey`, new handler |
| `settings/testers.js:56-64` | `PathaoAuth` | Replaced | Tester calls `pathaoProvider.testConnection` |
| `settings/definitions.js:85-97` | `pathao` section | Extended | Migration fills defaults; `baseUrl` mapped to `environment` |
| `integrations/config.js:124-137` | Legacy Merchant shape | Kept until retirement | New `getPathaoContext()` beside it |
| `controller/order.controller.js:812-816` | Courier name filter `"pathao"` | Unchanged | `Order.courier.name` stays `"pathao"` |
| `dashbaord/src/components/tables/CourierTable/CourierTable.tsx:130-193` | Legacy booking | Replaced | Shared Ready to Ship page |
| `dashbaord/src/pages/Settings/StoreSettings/integrationMeta.tsx:100-115` | Platform Console form | Modified | New fields |
| `dashbaord/src/components/routes/FeatureGate.tsx:4,9` | `couriers.pathao` feature | Unchanged | — |
| `dashbaord/src/platform/endpoints.ts`, `PlatformConsole/SellerDetailPage.tsx` | Platform settings for Pathao | Unchanged API | Form gains fields |
| `backend/tests/unit/pathaoAuth.test.js`, `pathaoWebhook.test.js`, `integration/courier.test.js:38-60` | Legacy classes | Deleted with the classes | Replaced by provider tests |
| Redis `t:<tenantId>:courier:pathao:token` | Legacy token cache | Abandoned | New key; old one expires on its own (30 d TTL) or is deleted by the migration |
