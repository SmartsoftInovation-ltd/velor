# Existing System Analysis

> Phase 1. Evidence-based. Paths relative to repo root.
> Back to [README](../README.md) · See also: [technology-stack.md](technology-stack.md), [codebase-conventions.md](codebase-conventions.md), [existing-courier-analysis.md](existing-courier-analysis.md)

## 1. Request lifecycle (backend)

`backend/index.js` loads module-alias, dotenv and the Asia/Dhaka timezone, asserts strong token secrets, connects Mongo, starts three cron jobs (`scheduleTempCleanup`, `scheduleAuditLogPurge`, `schedulePaymentReconcile`), starts the settings-invalidation Redis listener, and listens. **It does not start BullMQ workers** — those are separate processes.

`backend/src/app.js` middleware order:

1. `trust proxy`, etag off
2. `helmet()`
3. `cors` (allow-list from `FRONTEND_URL`, `DASHBOARD_URL`, `PLATFORM_URL`, `CORS_ORIGINS`)
4. `cookieParser()`
5. `morgan` (no structured logger anywhere else; code uses `console.*`)
6. `GET /healthz` (Mongo + Redis ping)
7. global rate limiter
8. body parsers, static `public/`
9. `app.use(BASE_URL || "/api/v1", routes)`
10. Socket.IO init
11. `globalErrorHandeler`

`backend/src/routes/index.js`:

```
/platform/*        → platformGuard (operators, unscoped)
/hooks/*           → provider webhooks; tenant from :webhookKey   ← before tenant resolution
── resolveRequestTenant ──   (x-tenant slug for dashboard, x-tenant-host for storefront)
/auth /shop /order /payment /merchant /courier /courier-return /sales /report ... (tenant data)
*                  → 404
```

## 2. Multi-tenancy (the most important constraint)

| Piece | File | What it does |
|---|---|---|
| Context | `src/tenancy/context.js` | `AsyncLocalStorage`; `runForTenant(id, fn)`, `runAsPlatform(fn)`, `getTenantId()` |
| Plugin | `src/tenancy/tenantPlugin.js` | Adds immutable `tenantId`, prefixes every index with it (unique → unique per tenant), scopes all queries incl. aggregate `$lookup`. `TENANCY_MODE=strict` throws when no context |
| Registry | `src/tenancy/registry.js` | Global (non-tenant) models: Permission, Tenant, PlatformUser, PlatformAuditLog, TenantSettings, TenantDomain. A test fails if any other model lacks the plugin |
| Resolver | `src/tenancy/tenantResolver.js` | by id / slug / host, 30 s in-process cache |
| Queues | `src/tenancy/queue.js` | `tenantAwareQueue(q)` stamps `data.tenantId`; `tenantJob(fn)` runs the processor in `runForTenant` |
| Cross-tenant cron | `src/jobs/reconcilePayments.job.js:22-48` | Query raw collection under `runAsPlatform`, then process each doc in `runForTenant(doc.tenantId)` |

**Consequence for the courier module:** every new model must apply `tenantPlugin`; controllers never pass `tenantId`; workers must be wrapped in `tenantJob`; the polling cron must follow the reconcile-payments pattern.

## 3. Per-tenant settings (where courier credentials live)

- Model `TenantSettings` (`src/models/platform/tenantSettings.model.js`): one doc per tenant `{tenantId, data: Mixed, version, updatedBy}`.
- Sections declared in `src/settings/definitions.js`. Existing `steadfast` section (path `couriers/steadfast`): `enabled`, `baseUrl` (uri, required), `apiKey` (secret, required), `secretKey` (secret, required), `webhookToken` (secret).
- `src/settings/settings.service.js`: `getSettings` (plaintext), `getMaskedSettings`, `getFeatures` (→ `couriers.{pathao,steadfast}`), `updateSection` (Joi built from definitions, cannot enable with missing required fields), `getWebhookUrls(tenant)` → `${API_PUBLIC_URL}/api/v1/hooks/steadfast/<webhookKey>`.
- Secrets are stored **in plain text** (`src/settings/secret.js`) as `{value, last4, updatedAt}` and only ever returned masked. Legacy AES-GCM code remains in `src/settings/crypto.js`.
- Cache: in-process Map 60 s + Redis pub/sub channel `tenant-settings:invalidate`.
- Live test: `src/settings/testers.js` → Steadfast calls `GET {baseUrl}/get_balance`.
- Edited **only from the Platform Console** (`PATCH /platform/tenants/:id/settings/couriers/steadfast`, superadmin). No field is `ownerEditable`, so sellers cannot set their own Steadfast keys today.
- Resolver for runtime use: `getCourierConfig("steadfast")` in `src/integrations/config.js:118-152` → `{tenantId, merchantID: apiKey, merchantSecret: secretKey, baseURL, webhookToken}`; throws 422 `COURIER_NOT_CONFIGURED` when disabled/incomplete.

## 4. Orders — the entity couriers act on

There are two "sale" entities. **Only `Order` carries courier data.**

| Entity | File | Used for | Courier fields |
|---|---|---|---|
| `Order` | `src/models/order.model.js` | Storefront (web) orders and dashboard POS orders (`channel: web\|pos`) | `courier{name, trackingId, rawResponse, status}` |
| `Sales` | `src/models/sales.model.js` | Retail/wholesale ledger (invoice `INV-<prefix>-NN`) | none (`deliveryCost`, `deliveryDate` only) |

Order fields relevant to shipping:

| Field | Type | Notes |
|---|---|---|
| `invoiceId` | String, default null | `${invoicePrefix}-${uuid8}`; **no index** |
| `shippingInfo` | `{fullName, phone, address, email, city, postalCode, note, country, deliveryZone}` | `deliveryZone` enum `inside_dhaka\|outside_dhaka\|sub_area` |
| `productWeight` | Number | never sent to any courier |
| `deliveryCharge` | ObjectId → `Delivery` | the customer-facing charge option |
| `totalQuantity`, `totalAmount`, `discountAmount`, `finalAmount` | Number | `finalAmount` is sent as COD |
| `paymentMethod` | `cod\|sslcommerz` | prepaid orders should ship with COD 0 (not done today) |
| `paymentStatus` | `Pending\|success\|failed\|cancelled` | |
| `orderStatus` | enum `Pending, Hold, Confirmed, Packaging, CourierPending, Courier, Shipped, Delivered, Cancelled` | changed manually via `PUT /order/order-update/:id`; **no transition validation**; Cancelled restores stock |
| `courier` | `{name, trackingId, rawResponse(Mixed), status(default "pending")}` | no consignment id, no history, no index |

The order list page shows a status pipeline (`OrderHistory` tiles) and labels `CourierPending` as "Courier Pending" and `Courier` as "With Courier" (`dashbaord/src/components/tables/OrderTable/orderMeta.ts`).

## 5. Background processing

- BullMQ queues: `due-sms`, `audit-log`, `image-upload`, email. Defaults: attempts 3–5, exponential backoff, `removeOnComplete/Fail` caps. Prefix `bull-${NODE_ENV}`.
- Worker template: `src/workers/sms.worker.js` — `require.main === module` guard, `dbConnect`, settings listener, `new Worker(NAME, tenantJob(processJob), {concurrency})`, exported processor for tests, idempotent on retry.
- Cron: `reconcilePayments` every 10 min is the closest analogue to courier status polling.
- **No courier queue, worker or cron exists.**

## 6. Realtime

`src/socket/socket.js`: rooms `tenant:<id>` (staff), helpers `emitToTenant`, `emitToUserOrGuest`. Events today: `orderPlaced`, `webOrderSeen`, `sms:bulk:done`, wishlist, chat. **No Redis adapter**, so a worker process cannot emit. No courier events.

## 7. RBAC

- Global `Permission` catalog `{slug, permissionName}`; slug = `slugify(permissionName)`.
- Roles and users hold `permissions: [{permission, actions[]}]`; actions `view|add|edit|delete`.
- Route guard: `authGuard, authorize("<slug>", "<action>")`. Owner/superadmin role slugs bypass inside their tenant.
- Seed list `src/seeder/permissionSeeder.js`; existing courier slugs: `courier-merchant`, `courier-delivery`, `courier-return`, `delivery-charge`.
- New permission for existing roles needs a per-tenant migration modelled on `src/migrations/017-split-module-permissions.js`.

## 8. Audit

`logAudit({req, action, entityType, entityId, entityLabel, before, after})` → audit queue → audit worker → immutable `AuditLog` (actions include `STATUS_CHANGE`; 30-day purge). Courier operations do not audit today.

## 9. Dashboard shell

- Routes in `dashbaord/src/App.tsx`, all lazy, guarded by `ProtectedRoute module action` and optionally `FeatureGate feature="couriers.steadfast"`.
- Sidebar data in `dashbaord/src/layout/sidebarNav.tsx`; groups filtered by `can(module, action)`. The "Courier & Merchant" group sits under "Website Management".
- API: module-level axios `axiosSecure` (`src/hooks/useAxiosSecure.tsx`) adds Bearer + `x-tenant`, single-flight refresh. Query keys are auto-namespaced by workspace (`src/lib/queryClient.ts`).
- Reference implementation for new list pages: `OrderList` + `OrderTable`. Reference for settings forms: `pages/Settings/StoreSettings/IntegrationForm.tsx` (schema-driven, masked secrets, Test button) — currently mounted only in the Platform Console.

## 10. Storefront

`POST /shop/track` returns `courier: order.courier?.name` and `trackingNumber: order.courier?.trackingId`; `frontend/src/lib/track-order.ts` maps `CourierPending→packed`, `Courier|Shipped→shipped`. Any courier redesign must keep these two response fields (or version them).

## 11. Known defects relevant to this project

Full list in [existing-courier-analysis.md §6](existing-courier-analysis.md#6-defects-found). Headline: **BUG-073** (`backend/BUGS_FOUND.md:964`) — every Steadfast booking succeeds at Steadfast and then fails to save locally, losing the tracking code.
