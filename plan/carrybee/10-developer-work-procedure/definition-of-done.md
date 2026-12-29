# Definition of Done

> Task and sprint levels as in [Steadfast definition-of-done](../../steadfast/10-developer-work-procedure/definition-of-done.md), plus the CarryBee items below.

## Task level (CarryBee additions)

- Unit tests for every new mapper rule and status row; coverage gates for pure modules.
- If the task relies on a CU item, the sandbox answer is recorded in [unverified-information](../04-api-guide/unverified-information.md) and the [api-matrix](../04-api-guide/api-matrix.md) row updated.
- Redaction test covers any new header or field.

## Sprint level (CarryBee additions)

- Contract tests for the sprint's endpoints green against the sandbox.
- [PROGRESS](../PROGRESS.md) updated with what was learned from the sandbox.

## Release level

- All E1-E14 contract tests green within 24 h of release.
- Pilot tenant ran 7 days in sandbox and 14 days live with the PRD success criteria met.
- Signature mode either promoted with evidence or trigger-only accepted by the owner (CQ5).
- Runbook rows tested once (stuck bulk, auth failure, unknown status).
- No open High risk in [technical-risks](../11-risk-and-decisions/technical-risks.md) without an owner-accepted mitigation.
