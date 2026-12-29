# Implementation Readiness Report (Pathao)

> Phase 6 · Review of every document under `plan/pathao/`, 2026-12-22. Companion to the [Steadfast readiness report](../steadfast/IMPLEMENTATION-READINESS.md).

## 1. Overall assessment

**Ready to start Pathao Sprint 00 (hotfix) and Sprint 1 (pure provider) now.** Sprints 2–5 are ready in design but **blocked by the shared module** (Shipment models, courier queue/worker, webhook store, polling), which the Steadfast plan schedules in its Sprints 2–5 and which is not built yet. Real testing needs owner actions PO1–PO5.

## 2. Architect questions

| Question | Answer | Evidence |
|---|---|---|
| Does Pathao fit the existing provider interface? | **Yes, with additive extensions** (provider-shaped credentials, stores, locations, quote, `bulk:"queued"`, `statusSource`). Steadfast changes by one capability line | [backend-design §1](05-architecture/backend-design.md#1-interface-extensions), PTH-002 |
| Is anything shared re-designed? | **No.** Shipment, events, batches, logs, webhook store, socket bridge, order-status service, rollout flag are reused as designed | [database-design](05-architecture/database-design.md), PTH-001 |
| Is the legacy code replaced safely? | **Yes.** Same webhook URL, legacy routes proxied, per-tenant flags for the provider and the webhook handler, settings migration with a down path | [migration-strategy](07-implementation-plan/migration-strategy.md) |
| Is the OAuth token handled safely? | **Yes.** Credential-bound cache key, early refresh, single-flight, password-grant fallback, pause on failure, never logged | PTH-003, [02-authentication](04-api-guide/02-authentication.md) |
| Can double booking happen? | **Only by Pathao's own behaviour on a duplicate `merchant_order_id`, which we never trigger automatically.** No blind retry; webhook or staff resolution | PTH-004, R-P01 |
| Are all documented Pathao calls covered? | **Yes**, 10 method+path pairs (11 calls in S4) and the webhook (24 events) | [api-matrix](04-api-guide/api-matrix.md) |
| Are statuses mapped onto the existing set? | **Yes**, no new status; `awaiting_approval` unused; rank guard for ordering | [status-lifecycle](04-api-guide/business-rules/status-lifecycle.md) |
| Is tenant isolation kept? | **Yes.** Tenant from webhook key, tenant-scoped matching, credential reuse refused, platform caches hold no tenant data | [database-design §5](05-architecture/database-design.md#5-tenant-isolation) |
| Is testing possible without real parcels? | **Yes.** Stub fixtures from S4 in CI, Pathao sandbox for env-gated contract tests | [testing-strategy](07-implementation-plan/testing-strategy.md) |

## 3. Cross-validation performed

| Check | Result |
|---|---|
| Every legacy defect cites a file:line that was re-read | ✅ |
| Every API fact traced to S4; others listed as U1–U20 or A-P1–A-P9 | ✅ |
| Status table uses only `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS` from `CourierProvider.js:5-11` | ✅ |
| Internal routes match the built settings routes (`courier.api.js:53-62`) | ✅ |
| No secret value in the plan (lengths only) | ✅ (`grep` for the sandbox password literal: none) |
| Markdown links and anchors | ✅ 0 broken (scripted check, 2026-12-22) |
| No application source changed | ✅ only `plan/pathao/` added |

## 4. Remaining unknowns

U1 status list · U2 lookup by our id · U3 refresh-token lifetime · U5 rate limits · U6 error format · U7 `merchant_order_id` uniqueness · U8 bulk max/results · U9 the two webhook secrets · U10 webhook retries/IPs · U11 expected response code · U12 sandbox webhooks · U13 COD limits ([full list](04-api-guide/unverified-information.md)).

## 5. Critical risks

1. **R-P02** bearer token in logs today → Sprint 00.
2. **R-P01** double booking after an uncertain create (no lookup by our id) → PTH-004.
3. **R-P05** callback to `zcommerce-h4ja.onrender.com` → PO2.
4. **R-P04** return events unticked → PO1.
5. **R-P07** wrong-account token after credential change → PTH-003.
6. **R-P03** seller portal password at rest → PQ2, at-rest encryption.
7. **R-P15** shared module not built → schedule follows Steadfast.

## 6. Recommended sequence

Sprint 00 hotfix ‖ owner actions PO1–PO7 → Pathao Sprint 1 (now, parallel to Steadfast Sprint 2) → P2 after SF S2 → P3 after SF S4 → P4 after SF S5 → P5 with SF S6.

## 7. Decisions required

| # | Decision | Needed by |
|---|---|---|
| PQ3 | COD rounding | P1 |
| PQ1 / PQ2 | Seller-editable Pathao; keep portal password at rest | P2 |
| PQ8 | Store creation in v1 | P2 |
| PQ4 / PQ5 / PQ7 | Weight source; speeds/types offered; queued bulk endpoint | P3 |
| PQ9 / PQ10 | Callback host owner; which tenant owns the live client id | Now |
| ADR sign-off | PTH-002, 003, 005, 007–011, 015 (Proposed) | P1 review |
