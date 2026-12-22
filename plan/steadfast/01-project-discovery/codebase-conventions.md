# Codebase Conventions

> Phase 1. What new courier code must look like to fit in. Evidence from the repo.
> Back to [README](../README.md) · Used by: [coding-guidelines.md](../07-implementation-plan/coding-guidelines.md)

## Backend

### Files and naming

| Kind | Location | Name pattern | Example |
|---|---|---|---|
| Model | `src/models/` | `<name>.model.js` | `order.model.js` (legacy typos kept: `marchant.model.js`) |
| Controller | `src/controller/` | `<name>.controller.js` | `courier.controller.js` |
| Route | `src/routes/api/` | `<name>.api.js`, mounted in `src/routes/index.js` | `courier.api.js` → `/courier` |
| Validation | `src/validation/` | `<name>.validation.js` (Joi) | `sales.validation.js` |
| Service | `src/service/` (and `src/service/couriers/`) | `<name>.service.js` or class file | `onlinePayment.service.js` |
| Integration client | `src/integrations/` | `<provider>.js` | `sslcommerz.js` |
| Queue | `src/queues/` | `<name>.queue.js` | `sms.queue.js` |
| Worker | `src/workers/` | `<name>.worker.js` + `npm run worker:<name>` | `sms.worker.js` |
| Cron job | `src/jobs/` | `<name>.job.js`, scheduled from `index.js` | `reconcilePayments.job.js` |
| Migration | `src/migrations/` | `NNN-kebab-description.js`, appended to `MIGRATIONS` in `runner.js` | `020-dashboard-sale-profit-option.js` |

Identifiers are camelCase; model names PascalCase singular; route paths kebab-case.

### Controllers

```js
exports.thing = asynchandeler(async (req, res) => {
  // throw new customError(message, statusCodes.X, "MACHINE_CODE") on failure
  apiResponse.sendSuccess(res, statusCodes.OK, "Human message", data);
});
```

- `asynchandeler` — `src/lib/asyncHandeler.js`.
- `customError(message, statusCode, code?)` — `src/lib/CustomError.js`. Machine codes in use: `COURIER_NOT_CONFIGURED`, `SMS_NOT_CONFIGURED`, `TENANT_SUSPENDED`.
- Success envelope: `{status:"OK", statusCode, message, data}` (`src/utils/apiResponse.js`).
- Error envelope (prod): `{statusCode, message, code?}` (`src/lib/GlobalErrorHandeler.js`). Joi, Mongoose validation, E11000 and CastError are mapped to 400.
- Controllers never pass `tenantId`; the plugin scopes queries.
- Business logic is mostly in fat controllers; new code should put logic in services (as `onlinePayment.service.js` does) and keep controllers thin.

### Routes and permissions

```js
_.route("/create-sales").post(authGuard, authorize("retail-sales", "add"), validate(schema), controller.createSales);
```

- `authGuard` (`src/middleware/authMiddleware.js`), `authorize(slug, action)` / `authorizeAny(...)` (`src/middleware/checkPermission.middleware.js`), `validate(joiSchema, property)` (`src/middleware/validate.js`).
- Webhooks live under `/hooks/<provider>/:webhookKey` with `resolveWebhookTenant`; secret verified inside the handler with `secretEquals`.

### Validation

Joi. Preferred style for new routes: `validate(schema)` middleware (used by `sales.api.js`). Query validation: `validate(schema, "query")`.

### Database

- `new Schema({...}, {timestamps: true})` → `schema.plugin(tenantPlugin)` → `mongoose.models.X || mongoose.model("X", schema)`.
- Indexes via `schema.index(...)`; the plugin prefixes `tenantId`. **`autoIndex` is off in production** — new indexes must be created by a migration (see 003, 014).
- Soft delete is not uniform (only Customer, Supplier, Employee, AdvancePayment). Orders are hard-deleted.
- Sequences: `Counter` model.
- Money is stored as plain `Number` (taka, 2 decimals).

### Async work

- Queue: `tenantAwareQueue(new Queue(NAME, {prefix: queuePrefix(), connection, defaultJobOptions:{attempts, backoff:{type:"exponential", delay}, removeOnComplete, removeOnFail}}))`.
- Worker: `new Worker(NAME, tenantJob(processJob), {connection, prefix: queuePrefix(), concurrency})`; export `processJob` for tests; make retries idempotent.
- Cron: node-cron with `timezone: "Asia/Dhaka"`; iterate tenants under `runAsPlatform`, process each in `runForTenant`.

### Caching

`src/utils/cache.util.js`: tenant-prefixed keys `t:<tenantId>:<key>`, namespace versioning with `buildCacheKey` / `bumpNsVersion`.

### Logging and audit

- No logger library. `console.*` with `[Tag]` prefixes. **Never log axios responses/configs** (they carry headers).
- Business audit: `logAudit({req, action, entityType, entityId, entityLabel, before, after})`.

### Testing

- Jest; `tests/unit`, `tests/integration`, `tests/worker`, `tests/contract`.
- Integration: `useIntegrationApp({strict:true})` spins the real app on a replica-set in-memory Mongo + private Redis; collections emptied after each test.
- HTTP mocking: **nock** with `nock.disableNetConnect()`; configure the tenant with `settings.updateSection(tenant._id, "steadfast", {...})` (see `tests/integration/courier.test.js`).
- Factories: fishery + faker in `tests/factories`.
- Known bugs are pinned with `test.failing("... [BUG-xxx]")` and listed in `backend/BUGS_FOUND.md`.
- OpenAPI contract test: `backend/docs/openapi.yaml` + `tests/contract/openapi.test.js` — new routes must be added there.

## Dashboard

- Pages are thin wrappers in `src/pages/<Domain>/`; logic in `src/components/<domain>/`; tables in `src/components/tables/<Domain>Table/`.
- Data: `useQuery({queryKey, queryFn: async () => (await axiosSecure.get(url)).data.data})`; mutations invalidate keys. No service folder; for a module this size, a typed endpoint file like `src/platform/endpoints.ts` is the precedent.
- Errors: `showApiError(err, fallback)` / `getApiErrorMessage` (`src/utils/apiError.ts`); toasts via react-hot-toast.
- Routes: `ProtectedRoute module action` + `FeatureGate`. Sidebar entries carry `module` / `action` and are filtered by `can()`.
- Styling: accent green (`accent-*`, `#0F9D63`) per `dashbaord/.claude/rules/ui-redesign.md`; status pills (not solid `Badge`); row action buttons `size-10 !rounded`; date columns stacked date + time with seconds (`date-time-columns` skill).
- Mobile: `useIsMobile()` (<768 px) switches tables to `MobileCardList`, modals to bottom sheets, forms to `MobileActionBar`.
- Tests: vitest next to the component (`*.test.tsx`), mock the socket module.

## Storefront

Server-side `apiFetch(tenantHost, path)`; no client fetches to the API. Courier data reaches it only through `/shop/track`.
