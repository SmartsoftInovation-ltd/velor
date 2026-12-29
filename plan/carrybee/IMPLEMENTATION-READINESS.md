# Implementation Readiness Report (CarryBee)

> Phase 6 · Review of every document under `plan/carrybee/`, 2026-12-22.

## 1. Overall assessment

**Ready to start Sprint 00 and CB-1 now** (pure code, sandbox contract tests). **CB-2 onward is conditionally ready**: it depends on the shared Shipment core from Steadfast Sprint 2 (or builds it from the shared design) and on the CU13 answer from the sandbox.

The plan does not rely on any unverified CarryBee behaviour for correctness: every unknown (31 items) has a safe default, and the two dangerous ones (webhook signature, bulk correlation) have designs that stay safe if CarryBee never answers.

## 2. Architect questions

| Question | Answer | Evidence |
|---|---|---|
| Does CarryBee fit the existing provider interface? | **Yes, with an additive extension.** New methods default to unsupported; new capability flags default off; Steadfast unchanged | [backend-design §1](05-architecture/backend-design.md#1-provider-interface-extension), CRB-002 |
| Are shared parts redesigned? | **No.** Shipment, queue, polling, permissions, rollout are referenced; only fields and one index filter are added | [database-design](05-architecture/database-design.md) |
| Is tenant isolation maintained? | **Yes.** Tenant-scoped models; webhook lookups inside the resolved tenant plus `store_id`; only location lists are platform-cached | [database-design §8](05-architecture/database-design.md#8-tenant-isolation) |
| Are all CarryBee endpoints covered? | **Yes.** 14 endpoints + webhook, each mapped to a caller and a screen | [api-matrix](04-api-guide/api-matrix.md), [frontend-api-mapping](09-dashboard-api-integration/frontend-api-mapping.md) |
| Is the webhook safe without a known signature method? | **Yes.** Trigger-only processing, scoping, rate limits; modes promoted only on evidence | [signature-verification](04-api-guide/webhooks/signature-verification.md) |
| Can bulk results be matched without a batch ID? | **Yes**, by `merchant_order_id`, else position within the single in-flight chunk, then deadline reconcile | [bulk-create-order](04-api-guide/endpoints/bulk-create-order.md) |
| Can a retry create a duplicate parcel? | **Not by design**: lookup before retry; if lookup by `merchant_order_id` is impossible, no auto-retry | CR-03, T4-T6 |
| Is the sprint order consistent with code dependencies? | **Yes.** CB-1 needs only committed code; CB-2/3/4 list their Steadfast dependencies and fallbacks | [sprint-overview](08-sprints/sprint-overview.md#dependencies-on-the-steadfast-track) |
| Testing production-ready? | **Yes**, and stronger than Steadfast: a real sandbox for contract tests | [testing-strategy](07-implementation-plan/testing-strategy.md) |

## 3. Cross-validation performed

| Check | Result |
|---|---|
| "No CarryBee code" claim | ✅ `grep -rniE "carry[ _-]?bee"` outside `plan/`, `.git`, `node_modules` → only `courier-api-report.md` |
| Code citations (file:line) in the audit | ✅ Re-read on 2026-12-22 at `ba14495` |
| Every API fact traced to S4 or marked [UNVERIFIED] | ✅ |
| Status table uses only `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS` from `CourierProvider.js` | ✅ |
| ADR ids do not clash with Steadfast (CRB- prefix) | ✅ |
| No secret value anywhere in the plan; env example has placeholders only | ✅ |
| Relative links and anchors in `plan/carrybee` | ✅ 0 broken (scripted check, 2026-12-22) |
| No application source changed | ✅ only `plan/carrybee/` added |

## 4. Remaining unknowns

CU1-CU31 in [unverified-information](04-api-guide/unverified-information.md). Most important: CU13 (details by `merchant_order_id`), CU1 (signature), CU16 (position base), CU3 (`transfer_status` values), CU5 (cancel rules), CU6 (bulk max).

## 5. Critical technical risks

1. **CR-08** credential leak via logs until G1/G2 are fixed (Sprint 00 Task 1).
2. **CR-03** duplicate parcels if CarryBee neither dedupes nor allows lookup by `merchant_order_id`.
3. **CR-01** forged webhooks (mitigated by trigger-only mode).
4. **CR-02** bulk failure mismatched by position (mitigated by one chunk in flight).
5. **CR-11** Steadfast Sprints 2-4 slipping (fallback: CarryBee builds the shared pieces).

## 6. Recommended sequence

Owner actions CO1-CO5 ‖ Sprint 00 (redaction, fixtures, sandbox smoke) → CB-1 (pure code + contract tests) ‖ Steadfast Sprint 2 → CB-2 (settings, stores, locations, single booking) → CB-3 (webhook infra, sync, async bulk) → CB-4 (cancel, reverse pickup, exchange, money, pilot, GA).

## 7. Decisions required

| # | Decision | Needed by |
|---|---|---|
| CQ10 | Run CarryBee in parallel with Steadfast Sprints 2-4? | Plan approval |
| CQ2 | Whose CarryBee business are the seen credentials? | CB-1 |
| CQ3 | COD rounding | CB-1 |
| CQ1 | Sellers' own CarryBee businesses? | CB-2 |
| CQ4 | Product weight unit | CB-2 |
| CQ5 | Trigger-only webhooks acceptable for GA? | CB-3 |
| ADR sign-off | CRB-001..005, 007, 009..014, 016 (Proposed) | CB-1 review |
