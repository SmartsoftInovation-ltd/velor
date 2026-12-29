# Coding Guidelines (courier module)

> Phase 5 · Project-wide conventions are in [codebase-conventions.md](../01-project-discovery/codebase-conventions.md); this page adds courier-specific rules.

## Must

1. **Never log** axios `response`, `config`, `request`, or an axios error object. Log `[Courier:steadfast] <operation> <httpStatus> <ms>ms shipment=<id>` only.
2. **Never return secrets**. Use `getMaskedSettings`; DTOs are built field by field.
3. **No direct axios** outside `steadfastClient.js`.
4. **No Mongo access** inside `providers/**`. Providers are pure mapping + HTTP.
5. **Every model** applies `tenantPlugin`; indexes use `partialFilterExpression`, not `sparse`.
6. **Every job** goes through `tenantAwareQueue` / `tenantJob`; deterministic `jobId`.
7. **Never retry** a write to Steadfast blindly — use `reconcile`. Never retry 4xx.
8. **Same invoice on every retry** of the same shipment attempt.
9. **Order status changes** only via `orderStatus.service.changeOrderStatus`.
10. **Money**: `Math.round(x * 100) / 100`; never trust client totals; COD computed server-side.
11. **Status strings** from Steadfast go through `steadfastStatus.map()`; unknown strings map to `exception`, never throw.
12. **Timestamps**: store UTC `Date`; parse payments times as Asia/Dhaka explicitly.
13. **Errors**: `throw new customError(message, statusCodes.X, "CODE")`; codes listed in [backend-design.md §9](../05-architecture/backend-design.md#9-error-handling).
14. **Routes**: `authGuard, authorize(slug, action), validate(schema)` — in that order.
15. **Audit** every state-changing staff action with `logAudit`.
16. **Frontend**: `api.ts` functions only; query keys from `queryKeys.ts`; socket handlers removed with the same reference; status visuals from `shipmentMeta.ts`; follow `ui-redesign.md`.

## Must not

- Add dependencies (axios, BullMQ, Joi, node-cron, react-query already cover everything).
- Write to `order.courier.rawResponse` for Steadfast.
- Put business rules in controllers or React components (use server `actions` flags).
- Call Steadfast from a request handler for anything except S3 test, H3/H13 booking, H12 refresh, H15 return, F1 balance.
- Use `Promise.all` over Steadfast calls without the rate limiter.
- Retry a 401, 403 or 429 from Steadfast (429 is a 60-minute lock-out, not a slow-down).
- Rely on Steadfast to truncate or clean fields: validate limits in the mapper.
- Parse the webhook body before verifying `X-Signature` over the raw bytes.
- Change order status or count COD as delivered on an `_approval_pending` status (ADR-016).

## Naming

| Thing | Pattern | Example |
|---|---|---|
| Steadfast field in our code | camelCase | `consignmentId`, `trackingCode` |
| Steadfast payload | snake_case only inside mapper | `recipient_phone` |
| Our statuses | snake_case strings | `unknown_booking` |
| Error codes | SCREAMING_SNAKE | `SHIPMENT_EXISTS` |
| Socket events | `courier:<noun>-<verb>` | `courier:shipment-updated` |
| Job names | kebab | `bulk-chunk` |
| Redis keys | `courier:<purpose>:<id>` (tenant-prefixed via cache util where tenant data) | `courier:rl:<keyhash>` |
