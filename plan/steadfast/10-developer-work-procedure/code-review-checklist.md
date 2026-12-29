# Code Review Checklist (courier module)

> Phase 5 · Reviewer ticks every applicable line.

## Security
- [ ] No axios response/config/error object logged; no header values anywhere in logs
- [ ] No secret value in any API response, audit entry, error message, test snapshot
- [ ] Every new route has `authGuard` + `authorize(slug, action)` with the slug/action from [security-design.md](../05-architecture/security-design.md#rbac)
- [ ] Joi validation on body/query/params
- [ ] Webhook auth uses `secretEquals` for the Bearer token **and** verifies `X-Signature` (HMAC-SHA256 of the raw body, key = token) in constant time; route uses `express.raw`; unauthorised requests store no body and get `401` (ADR-017)
- [ ] Webhook handler stores + enqueues and answers within 5 s; dedupes on `Idempotency-Key`
- [ ] Courier errors use the contract codes (`COURIER_ACCOUNT_RESTRICTED` for 403/KYC, `COURIER_SUSPENDED` for `SERVICE_TEMPORARILY_SUSPENDED`, `RECALL_NOT_ALLOWED` for a refused return request) from [internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md)
- [ ] No `dangerouslySetInnerHTML` with courier data

## Tenancy
- [ ] New models apply `tenantPlugin`; registry test passes
- [ ] Jobs enqueued via `tenantAwareQueue`, processed via `tenantJob`
- [ ] Cron uses `runAsPlatform` only for tenant discovery
- [ ] Redis keys tenant-prefixed where they hold tenant data
- [ ] Isolation test added for new routes

## Correctness
- [ ] One active shipment per order guaranteed by the DB index, not just code
- [ ] Writes to Steadfast never blindly retried; same invoice on retry; reconcile path covered by a test
- [ ] 4xx never retried; 401/403 pause the tenant; `429` pauses the key for 60 min; `SERVICE_TEMPORARILY_SUSPENDED` pauses the provider, `SERVICE_AVAILABILITY_UNAVAILABLE` retries the same invoice
- [ ] `_approval_pending` statuses never treated as final (no order-status change, no settlement, polling continues) — ADR-016
- [ ] Return request offered only for undelivered, not-returning shipments without an open request — ADR-015
- [ ] Mapper refuses values over Steadfast limits instead of letting Steadfast truncate (invoice ≤ 100 `[A-Za-z0-9_-]`, address ≤ 490, note ≤ 480)
- [ ] Bulk uses `/create_order/bulk-order/extended`; results matched by `invoice` — ADR-014
- [ ] Status regression and stale updates ignored
- [ ] Order status changed only via `orderStatus.service`
- [ ] Money rounded to 2 decimals; COD computed server-side
- [ ] Unknown Steadfast values handled (no throw)
- [ ] Indexes use `partialFilterExpression` not `sparse`; new indexes in a migration

## Conventions
- [ ] `asynchandeler`, `customError(msg, status, CODE)`, `apiResponse.sendSuccess`
- [ ] OpenAPI updated; contract tests green
- [ ] Dashboard: `api.ts` + `queryKeys.ts`; ui-redesign rules; mobile layout checked; date columns stacked with seconds
- [ ] Socket handlers removed with the same function reference

## Tests
- [ ] Test written first and failing before the fix/feature
- [ ] nock with `disableNetConnect`; no real network
- [ ] Edge cases from [testing-strategy.md §2](../07-implementation-plan/testing-strategy.md#2-required-scenarios) relevant to this change

## Compatibility
- [ ] Pathao tests unchanged and green
- [ ] `order.courier.name` / `trackingId` still written for storefront and reports
- [ ] Rollback notes in PR for migrations / flags
