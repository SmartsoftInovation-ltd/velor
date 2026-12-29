# Developer Responsibilities

> Phase 5

| Role | Owns | Hands off |
|---|---|---|
| **Backend lead (BE1)** | Steadfast client/provider, ShipmentService, idempotency, migrations, worker | OpenAPI updates to FE; fixture needs to QA |
| **Backend dev (BE2)** | Sync service, webhook handler, cron jobs, returns, finance, logs, platform endpoints | Socket event payloads to FE |
| **Frontend lead (FE1)** | api/query layer, Settings, Ready to Ship, Book modal, OrderView panel, sidebar/routes | Component tests |
| **Frontend dev (FE2)** | Shipments list/detail/timeline, bulk modals, attention, returns, payouts, overview, logs | Mobile screenshots per PR |
| **QA** | Fixtures, UAT script, acceptance criteria sign-off, load/security test execution | Bug reports with shipment ids |
| **DevOps** | `worker:courier` service, env vars, alerts, backups before migrations, Mongo at-rest encryption check | Runbook updates |
| **Product owner** | Open questions, Steadfast communication, pilot seller selection, release go/no-go | Decisions recorded as ADRs |
| **Tech lead / architect** | ADRs, code review of idempotency and tenancy code, readiness report | — |

## Everyone

- Keep the plan docs current: when implementation differs from a doc, update the doc in the same PR.
- Record new Steadfast facts in [04-api-guide](../04-api-guide/README.md) with source and date; change the verification status in [api-matrix.md](../04-api-guide/api-matrix.md).
- Never paste credentials anywhere. Report any leaked secret immediately (rotate first, then investigate).
- Fixed bugs from `backend/BUGS_FOUND.md`: strike both the table row and the `### BUG-xxx` heading.
