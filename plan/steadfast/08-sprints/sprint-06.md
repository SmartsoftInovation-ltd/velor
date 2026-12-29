# Sprint 06 — Hardening, rollout and legacy retirement

> [Overview](sprint-overview.md)

## Objective

Prove production readiness, roll out in stages, remove legacy courier code.

## Scope

Load, security, failure-recovery tests; pilot → GA; permission migration; legacy proxies → removal; Merchant purge.



## Tasks

| Area | Task |
|---|---|
| Testing | Load test (30 k active parcels, 10 × 500 bulk) with stub; failure recovery (worker kill, Redis flush, SF HTML 502) |
| Testing | Security tests: log scan, secret-in-response scan, RBAC matrix, isolation matrix |
| Backend | Legacy `/courier/steadfast-*` → proxies with `Deprecation` header (if not done) → 410 after GA + 2 weeks → removed |
| Backend | Remove `SteadFastCourier.js`, Merchant controller/routes/validation, broken `curierReturn.controller.js` routes |
| Database | Migration `023-courier-permission-grants` (GA), `024-purge-merchant-secrets` (after removal) |
| Frontend | Redirect old routes; then delete CourierTable, CourierForm, CourierUpdate, CourierMerchant*, CourierReturn* |
| Frontend | Fix permission labels in `permissionCatalog.ts` |
| DevOps | Alerts wired (health job notifications); runbook in [step-by-step-workflow.md](../10-developer-work-procedure/step-by-step-workflow.md#operations-runbook) |
| Release | Pilot tenants (2 weeks) → GA → retirement, per [migration-strategy.md](../07-implementation-plan/migration-strategy.md) |
| Docs | Update `backend/BUGS_FOUND.md` (strike BUG-073 row and heading when fixed), OpenAPI final, seller help text |

## Dependencies

Sprint 5 complete; pilot sellers chosen.

## Deliverables

GA release; legacy removed; readiness report signed.

## Acceptance criteria

All NFRs verified; FR-MG-2..4; zero duplicate parcels during pilot; rollback rehearsed.

## Risks

Pilot finds data mismatch in backfill → keep legacy proxy longer; R7 shared SF accounts between tenants.

## Definition of Done

[definition-of-done.md](../10-developer-work-procedure/definition-of-done.md) release checklist complete.
