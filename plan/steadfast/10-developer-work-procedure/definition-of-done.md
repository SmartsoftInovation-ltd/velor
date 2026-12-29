# Definition of Done

> Phase 5

## Task (PR) level

1. Acceptance criteria of the referenced FR/NFR met and demonstrated (test or UAT note).
2. Tests added first; all backend (`npm test`) and dashboard (`npx vitest run`) suites green; coverage thresholds met.
3. OpenAPI and plan docs updated where behaviour differs.
4. [Code review checklist](code-review-checklist.md) complete; one approval.
5. UI: desktop + mobile screenshots attached; dark mode checked.
6. No secrets in code, fixtures, logs, screenshots, PR text.
7. Migrations: rehearsed on UAT copy, rollback described.

## Sprint level

1. All sprint acceptance criteria pass on UAT.
2. No open P1/P2 bugs in sprint scope.
3. [PROGRESS](../PROGRESS.md) / sprint file updated with what shipped and what moved.

## Release level (Sprint 6)

1. All FR and NFR verified; readiness report updated to "Ready".
2. Load, security, failure-recovery tests executed and recorded.
3. Rollback rehearsed (flag off + worker stop + migration reverse where possible).
4. Pilot ran 2 weeks with zero duplicate parcels and zero cross-tenant incidents.
5. Runbook and alerts live; DevOps sign-off.
6. BUG-073 struck in `backend/BUGS_FOUND.md`.
7. Legacy removal completed only after GA + 2 weeks; migration 024 run last.
