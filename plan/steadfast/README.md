# Steadfast Courier Integration — Engineering Blueprint

> Planning only. **No application code was changed** to produce this plan. Prepared 2026-12-22 on branch `developement`.
> Status of each phase: [PROGRESS.md](PROGRESS.md) · Final review: [IMPLEMENTATION-READINESS.md](IMPLEMENTATION-READINESS.md) · Updated 2026-12-22 with the portal verification ([report](04-api-guide/sources/courier-api-report-2026-12-22.md))

## What this is

A complete plan to replace the broken legacy Steadfast integration in the Velor multi-tenant e-commerce platform (Express/Mongoose backend, React dashboard, Next.js storefront) with a reliable, tenant-safe shipment module: account connection, single and bulk booking, status sync, tracking, returns, COD reconciliation, logs and analytics.

## Start here (new developer, ~2 hours)

1. [Existing courier audit](01-project-discovery/existing-courier-analysis.md): what exists and what is broken (BUG-073)
2. [API guide](04-api-guide/README.md): what Steadfast can and cannot do
3. [PRD](02-requirements/courier-prd.md): what we are building
4. [Proposed architecture](05-architecture/proposed-architecture.md) and [database design](05-architecture/database-design.md)
5. [Wireframes](06-ui-ux/wireframes.md) and [frontend ↔ API mapping](09-dashboard-api-integration/frontend-api-mapping.md)
6. [Sprint overview](08-sprints/sprint-overview.md), then your sprint file
7. [Step-by-step workflow](10-developer-work-procedure/step-by-step-workflow.md)

## Map

| Folder | Contents |
|---|---|
| [01-project-discovery](01-project-discovery/) | [System analysis](01-project-discovery/existing-system-analysis.md) · [Courier audit](01-project-discovery/existing-courier-analysis.md) · [Conventions](01-project-discovery/codebase-conventions.md) · [Dependencies](01-project-discovery/dependency-analysis.md) · [Tech stack](01-project-discovery/technology-stack.md) |
| [02-requirements](02-requirements/) | [PRD](02-requirements/courier-prd.md) · [Functional](02-requirements/functional-requirements.md) · [Non-functional](02-requirements/non-functional-requirements.md) · [User stories](02-requirements/user-stories.md) · [Workflows](02-requirements/business-workflows.md) |
| [03-credentials](03-credentials/) | [Inventory](03-credentials/credential-inventory.md) · [Env template](03-credentials/environment-variables.example) · [Setup guide](03-credentials/credential-setup-guide.md) |
| [04-api-guide](04-api-guide/README.md) | Steadfast external API: [matrix](04-api-guide/api-matrix.md), [endpoints](04-api-guide/endpoints/), [errors](04-api-guide/request-response/errors.md), [business rules](04-api-guide/business-rules/), [webhooks](04-api-guide/webhooks/README.md), [sources](04-api-guide/official-documentation-sources.md), [gaps](04-api-guide/unverified-information.md) |
| [05-architecture](05-architecture/) | [Current](05-architecture/current-architecture.md) · [Proposed](05-architecture/proposed-architecture.md) · [Database](05-architecture/database-design.md) · [Backend](05-architecture/backend-design.md) · [Frontend](05-architecture/frontend-design.md) · [Data flow](05-architecture/data-flow.md) · [Security](05-architecture/security-design.md) · [Diagrams](05-architecture/diagrams/README.md) |
| [06-ui-ux](06-ui-ux/) | [Requirements](06-ui-ux/dashboard-requirements.md) · [Wireframes](06-ui-ux/wireframes.md) · [Components](06-ui-ux/component-design.md) · [Flows](06-ui-ux/interaction-flows.md) |
| [07-implementation-plan](07-implementation-plan/) | [Strategy](07-implementation-plan/development-strategy.md) · [Folders](07-implementation-plan/folder-structure-proposal.md) · [Guidelines](07-implementation-plan/coding-guidelines.md) · [Migration & rollback](07-implementation-plan/migration-strategy.md) · [Testing](07-implementation-plan/testing-strategy.md) |
| [08-sprints](08-sprints/sprint-overview.md) | [01](08-sprints/sprint-01.md) · [02](08-sprints/sprint-02.md) · [03](08-sprints/sprint-03.md) · [04](08-sprints/sprint-04.md) · [05](08-sprints/sprint-05.md) · [06](08-sprints/sprint-06.md) |
| [09-dashboard-api-integration](09-dashboard-api-integration/) | [Workflow](09-dashboard-api-integration/api-integration-workflow.md) · [Internal API contracts](09-dashboard-api-integration/internal-api-contracts.md) · [Mapping](09-dashboard-api-integration/frontend-api-mapping.md) · [Config UI](09-dashboard-api-integration/configuration-ui.md) · [Integration testing](09-dashboard-api-integration/integration-testing.md) |
| [10-developer-work-procedure](10-developer-work-procedure/) | [Workflow](10-developer-work-procedure/step-by-step-workflow.md) · [Responsibilities](10-developer-work-procedure/developer-responsibilities.md) · [Review checklist](10-developer-work-procedure/code-review-checklist.md) · [DoD](10-developer-work-procedure/definition-of-done.md) |
| [11-risk-and-decisions](11-risk-and-decisions/) | [Risks](11-risk-and-decisions/technical-risks.md) · [Assumptions](11-risk-and-decisions/assumptions.md) · [Open questions](11-risk-and-decisions/open-questions.md) · [ADRs](11-risk-and-decisions/architecture-decisions.md) |

## The ten things to know

1. Steadfast booking today **loses the tracking code after Steadfast accepts the parcel** (BUG-073), and a retry books a second parcel.
2. The legacy courier code also **writes API keys to logs** and **shows secrets in the seller UI**. Fix the log leak first, as a one-line hotfix.
3. Primary source is the merchant portal's own API guide (S4, read 2026-12-22): **no cancel API and no sandbox**; webhooks **are** documented (Bearer token + HMAC `X-Signature`, 3 attempts, 9 events). The account itself has **KYC on hold and a callback URL pointing to a non-Velor host** — owner actions first ([sprint-01](08-sprints/sprint-01.md#owner-actions-before-sprint-1)).
4. `invoice` is unique per Steadfast account. That makes it our idempotency key, so **never send a new invoice on retry**.
5. A new tenant-scoped **Shipment** entity takes over booking state; `Order.courier` stays as a summary for existing readers.
6. Status sync uses **polling as the source of truth**. Verified webhooks trigger an immediate poll and relax the polling interval; `_approval_pending` statuses are never final.
7. Bulk booking (≤ 500 orders) runs in a **BullMQ worker** against `/create_order/bulk-order/extended`. Single booking is synchronous and recovers in the background.
8. **No new dependencies**, and every model and job goes through the existing tenancy primitives.
9. Rollout uses a per-tenant flag. The legacy code is removed only after GA plus 2 weeks.
10. Product decisions (Q1–Q4, Q8, Q12) and two account checks (Q13, Q14) are needed. Each has a safe default ([open questions](11-risk-and-decisions/open-questions.md)).
