# Step-by-step Workflow (Pathao)

> Back to [README](../README.md). The general workflow (branch `developement`, never push or merge to `main`, small commits, tests first, review, DoD) is identical: [../../steadfast/10-developer-work-procedure/step-by-step-workflow.md](../../steadfast/10-developer-work-procedure/step-by-step-workflow.md).

## Pathao-specific steps

1. Before touching code, read the [Pathao audit](../01-project-discovery/existing-courier-analysis.md) row for the file you change, and the [API page](../04-api-guide/api-matrix.md) for the call.
2. Write the fixture first, from S4 only ([sources](../04-api-guide/sources/courier-api-report-2026-12-22-pathao.md)). Never paste a real id, token, secret or phone.
3. Write the failing unit test; add the log-scan helper to the file.
4. Implement inside `providers/pathao/`. If a shared service needs a change, add a capability and change the service generically; get a Steadfast reviewer.
5. Run `npx jest tests/unit/pathao* tests/unit/courier* tests/unit/steadfast*` — Steadfast must stay green.
6. Anything not in S4 that you had to assume → add a row to [unverified-information.md](../04-api-guide/unverified-information.md) or [assumptions.md](../11-risk-and-decisions/assumptions.md) in the same PR.
7. Never call the live Pathao API from a test or a script. Sandbox only, through the env-gated contract suite.
