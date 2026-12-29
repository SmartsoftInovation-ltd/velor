# CarryBee Courier Integration — Engineering Blueprint

> Planning only. **No application code was changed** to produce this plan, and no CarryBee API was called. Prepared 2026-12-22 on branch `developement`.
> Status: [PROGRESS.md](PROGRESS.md) · Final review: [IMPLEMENTATION-READINESS.md](IMPLEMENTATION-READINESS.md) · Primary source: the CarryBee merchant portal's API guide (S4, [copy](04-api-guide/sources/courier-api-report-carrybee-2026-12-22.md)).

## What this is

A plan to add **CarryBee** as the second courier on the provider framework built for Steadfast ([Steadfast plan](../steadfast/README.md)). It covers only the CarryBee **delta**: the provider, the interface extension it needs, settings, pickup stores, location ids, weight, async bulk with webhook results, webhook verification without a documented method, cancel, reverse pickup and exchange. Shared parts (Shipment entity, queue, polling, lists, permissions, rollout) are referenced, not redesigned.

**State of the code (2026-12-22):** Steadfast Sprints 0-1 are committed (seller settings slice; pure provider modules: `CourierProvider`, registry, Steadfast client/mapper/status/response, `courierLog`, pause store, rate-limiter stub). The Shipment model, jobs, workers and `/shipments` routes are **not built yet** (Steadfast Sprints 2-5). CarryBee sprints are ordered around that ([sprint overview](08-sprints/sprint-overview.md#dependencies-on-the-steadfast-track)). No CarryBee code exists ([audit](01-project-discovery/existing-courier-analysis.md)).

## Start here (new developer, ~90 minutes)

1. [Existing courier analysis](01-project-discovery/existing-courier-analysis.md): what the shared framework gives, gaps G1-G13
2. [API guide](04-api-guide/README.md) and [api-matrix](04-api-guide/api-matrix.md): the 14 endpoints and the webhook
3. [Status lifecycle](04-api-guide/business-rules/status-lifecycle.md) and [signature verification](04-api-guide/webhooks/signature-verification.md)
4. [Proposed architecture](05-architecture/proposed-architecture.md), [backend design](05-architecture/backend-design.md), [database delta](05-architecture/database-design.md)
5. [ADRs CRB-001..016](11-risk-and-decisions/architecture-decisions.md)
6. [Sprint overview](08-sprints/sprint-overview.md), then [sprint-00](12-development/sprint-00-tasks.md) / [sprint-01 tasks](12-development/sprint-01-tasks.md)

## Map

| Folder | Contents |
|---|---|
| [01-project-discovery](01-project-discovery/) | [Courier audit](01-project-discovery/existing-courier-analysis.md) · [System](01-project-discovery/existing-system-analysis.md) · [Conventions](01-project-discovery/codebase-conventions.md) · [Dependencies](01-project-discovery/dependency-analysis.md) · [Stack](01-project-discovery/technology-stack.md) |
| [02-requirements](02-requirements/) | [PRD](02-requirements/courier-prd.md) · [Functional](02-requirements/functional-requirements.md) · [Non-functional](02-requirements/non-functional-requirements.md) · [User stories](02-requirements/user-stories.md) · [Workflows](02-requirements/business-workflows.md) |
| [03-credentials](03-credentials/) | [Inventory](03-credentials/credential-inventory.md) · [Env template](03-credentials/environment-variables.example) · [Setup guide](03-credentials/credential-setup-guide.md) |
| [04-api-guide](04-api-guide/README.md) | [Overview](04-api-guide/01-api-overview.md) · [Auth](04-api-guide/02-authentication.md) · [Environments](04-api-guide/03-base-urls-and-environments.md) · [Matrix](04-api-guide/api-matrix.md) · [Endpoints](04-api-guide/endpoints/) · [Errors](04-api-guide/request-response/errors.md) · [Business rules](04-api-guide/business-rules/) · [Webhooks](04-api-guide/webhooks/README.md) · [Sources](04-api-guide/official-documentation-sources.md) · [Gaps](04-api-guide/unverified-information.md) |
| [05-architecture](05-architecture/) | [Current](05-architecture/current-architecture.md) · [Proposed](05-architecture/proposed-architecture.md) · [Database](05-architecture/database-design.md) · [Backend](05-architecture/backend-design.md) · [Frontend](05-architecture/frontend-design.md) · [Data flow](05-architecture/data-flow.md) · [Security](05-architecture/security-design.md) · [Diagrams](05-architecture/diagrams/README.md) |
| [06-ui-ux](06-ui-ux/) | [Requirements](06-ui-ux/dashboard-requirements.md) · [Wireframes](06-ui-ux/wireframes.md) · [Components](06-ui-ux/component-design.md) · [Flows](06-ui-ux/interaction-flows.md) |
| [07-implementation-plan](07-implementation-plan/) | [Strategy](07-implementation-plan/development-strategy.md) · [Folders](07-implementation-plan/folder-structure-proposal.md) · [Guidelines](07-implementation-plan/coding-guidelines.md) · [Migration](07-implementation-plan/migration-strategy.md) · [Testing](07-implementation-plan/testing-strategy.md) |
| [08-sprints](08-sprints/sprint-overview.md) | [CB-1](08-sprints/sprint-01.md) · [CB-2](08-sprints/sprint-02.md) · [CB-3](08-sprints/sprint-03.md) · [CB-4](08-sprints/sprint-04.md) |
| [09-dashboard-api-integration](09-dashboard-api-integration/) | [Workflow](09-dashboard-api-integration/api-integration-workflow.md) · [Contracts](09-dashboard-api-integration/internal-api-contracts.md) · [Mapping](09-dashboard-api-integration/frontend-api-mapping.md) · [Config UI](09-dashboard-api-integration/configuration-ui.md) · [Testing](09-dashboard-api-integration/integration-testing.md) |
| [10-developer-work-procedure](10-developer-work-procedure/) | [Workflow](10-developer-work-procedure/step-by-step-workflow.md) · [Responsibilities](10-developer-work-procedure/developer-responsibilities.md) · [Review](10-developer-work-procedure/code-review-checklist.md) · [DoD](10-developer-work-procedure/definition-of-done.md) |
| [11-risk-and-decisions](11-risk-and-decisions/) | [ADRs](11-risk-and-decisions/architecture-decisions.md) · [Open questions](11-risk-and-decisions/open-questions.md) · [Assumptions](11-risk-and-decisions/assumptions.md) · [Risks](11-risk-and-decisions/technical-risks.md) |
| [12-development](12-development/) | [Sprint 00 tasks](12-development/sprint-00-tasks.md) · [Sprint CB-1 tasks](12-development/sprint-01-tasks.md) |

## The ten things to know

1. **No CarryBee code exists.** It plugs into the existing `CourierProvider` contract with an **additive** extension (cancel, reverse pickup, exchange, stores, locations, handshake, async bulk) that leaves Steadfast untouched (CRB-002).
2. **Fix log redaction first.** `courierLog.js:4-5` does not know `Client-ID` / `Client-Secret` / `Client-Context`, the webhook headers, or CarryBee phone fields (G1, G2).
3. **Three static headers, per business and per environment; a real sandbox exists.** One environment at a time in settings; base URLs platform-only; sandbox first (CRB-003, CRB-016).
4. **No store yet, and store create returns no ID.** Create → list → match; only approved stores book (CRB-006). The owner should create the live store early.
5. **Weight is integer grams 1-25,000**; Velor product weights have no unit. Weight comes from the order, then a tenant default; never clamped (CRB-004).
6. **Location ids are resolved per booking** (cache → address-details → area-suggestion → manual) and stored on the Shipment, not the Order (CRB-005).
7. **Bulk answers 202 and results arrive only by webhook**, failures by array position. One chunk in flight per account, positions stored first, deadline reconcile, one-by-one fallback without a healthy webhook (CRB-007).
8. **The webhook signature method is unknown.** Webhooks are trigger-only (they schedule a details re-read) until a mode is proven in the sandbox (CRB-008). The setup handshake needs 202 + `X-CB-Webhook-Integration-Header`.
9. **Cancel, reverse pickup and exchange are real APIs.** Cancel is offered before pickup and confirmed only by CarryBee; reverse pickups and exchanges are new linked Shipments, so the "one active shipment per order" index must exclude them before the first Shipment migration (CRB-010, CRB-011).
10. **31 API facts are unverified (CU1-CU31)** and 12 owner questions (CQ1-CQ12) are open; each has a safe default. The most important early check is CU13: can order details be read by `merchant_order_id`?
