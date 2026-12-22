# Pathao Courier Integration — Engineering Blueprint

> Planning only. **No application code was changed** to produce this plan. Prepared 2026-12-22 on branch `developement`.
> Status of each phase: [PROGRESS.md](PROGRESS.md) · Final review: [IMPLEMENTATION-READINESS.md](IMPLEMENTATION-READINESS.md) · Primary source: [Pathao part of the portal report (S4)](04-api-guide/sources/courier-api-report-2026-12-22-pathao.md)
> Sister plan: [Steadfast blueprint](../steadfast/README.md). Everything shared (Shipment entity, queues, polling, webhook storage, UI shell, tenancy rules) is designed there. This plan covers **only the Pathao delta** and links to the Steadfast file wherever the content is the same.

## What this is

A plan to move Pathao from the legacy `PathaoCourier` class onto the courier framework that Steadfast introduced (`CourierProvider`, provider registry, redacted client, pause store), so a seller can connect their own Pathao account, book one or many parcels, follow them through Pathao's webhooks, and see returns and delivery fees — all tenant-safe.

## What exists today (checked 2026-12-22)

| Part | State | Where |
|---|---|---|
| Provider contract + registry | **Built** (Steadfast Sprint 1) | `backend/src/service/couriers/providers/CourierProvider.js`, `providers/index.js` |
| Steadfast provider (client, mapper, response, status) | **Built**, not wired to routes | `backend/src/service/couriers/providers/steadfast/*` |
| Courier log redaction, key pause store, rate-limiter stub | **Built** | `backend/src/service/couriers/courierLog.js`, `courierPauseStore.js`, `courierRateLimiter.js` |
| Seller courier settings API (`/courier/settings/:courier`) | **Built**, Steadfast only | `backend/src/controller/courierSettings.controller.js:16` |
| Dashboard shipment types and status metadata | **Built** | `dashbaord/src/components/courier/types.ts`, `shipmentMeta.ts` |
| Shipment / ShipmentEvent / CourierBatch / CourierWebhookEvent models, courier queue + worker, polling cron, `/shipments` routes | **Not built yet** — planned in [Steadfast sprints 2–5](../steadfast/08-sprints/sprint-overview.md) | — |
| Legacy Pathao booking, auth, token store, city/zone/area, webhook | Works partly; **defects listed** | [existing-courier-analysis.md](01-project-discovery/existing-courier-analysis.md) |

Consequence: Pathao Sprint 1 (pure modules) can start now. Pathao Sprints 2–5 each wait for the matching shared Steadfast sprint ([sprint-overview](08-sprints/sprint-overview.md)).

## Start here (new developer, ~1 hour)

1. [Legacy Pathao audit](01-project-discovery/existing-courier-analysis.md): what is broken (bearer token in logs, status never updated by webhooks, consignment lost on save)
2. [API guide](04-api-guide/README.md): the 11 Pathao calls, the webhook and what is missing
3. [Status lifecycle](04-api-guide/business-rules/status-lifecycle.md): Pathao webhook events mapped onto the existing Shipment statuses
4. [Proposed architecture](05-architecture/proposed-architecture.md) and [backend design](05-architecture/backend-design.md): the Pathao provider and the interface extensions it needs
5. [Decisions](11-risk-and-decisions/architecture-decisions.md) (PTH-001 … PTH-015) and [open questions](11-risk-and-decisions/open-questions.md)
6. [Sprint overview](08-sprints/sprint-overview.md), then [Sprint 00 tasks](12-development/sprint-00-tasks.md) / [Sprint 01 tasks](12-development/sprint-01-tasks.md)

## Map

| Folder | Contents |
|---|---|
| [01-project-discovery](01-project-discovery/) | [System analysis](01-project-discovery/existing-system-analysis.md) · [Pathao audit](01-project-discovery/existing-courier-analysis.md) · [Conventions](01-project-discovery/codebase-conventions.md) · [Dependencies](01-project-discovery/dependency-analysis.md) · [Tech stack](01-project-discovery/technology-stack.md) |
| [02-requirements](02-requirements/) | [PRD](02-requirements/courier-prd.md) · [Functional](02-requirements/functional-requirements.md) · [Non-functional](02-requirements/non-functional-requirements.md) · [User stories](02-requirements/user-stories.md) · [Workflows](02-requirements/business-workflows.md) |
| [03-credentials](03-credentials/) | [Inventory](03-credentials/credential-inventory.md) · [Env template](03-credentials/environment-variables.example) · [Setup guide](03-credentials/credential-setup-guide.md) |
| [04-api-guide](04-api-guide/README.md) | [Overview](04-api-guide/01-api-overview.md) · [Auth](04-api-guide/02-authentication.md) · [Environments](04-api-guide/03-base-urls-and-environments.md) · [Matrix](04-api-guide/api-matrix.md) · [Endpoints](04-api-guide/endpoints/) · [Request/response](04-api-guide/request-response/) · [Business rules](04-api-guide/business-rules/) · [Webhooks](04-api-guide/webhooks/README.md) · [Sources](04-api-guide/official-documentation-sources.md) · [Gaps](04-api-guide/unverified-information.md) |
| [05-architecture](05-architecture/) | [Current](05-architecture/current-architecture.md) · [Proposed](05-architecture/proposed-architecture.md) · [Database](05-architecture/database-design.md) · [Backend](05-architecture/backend-design.md) · [Frontend](05-architecture/frontend-design.md) · [Data flow](05-architecture/data-flow.md) · [Security](05-architecture/security-design.md) · [Diagrams](05-architecture/diagrams/README.md) |
| [06-ui-ux](06-ui-ux/) | [Requirements](06-ui-ux/dashboard-requirements.md) · [Wireframes](06-ui-ux/wireframes.md) · [Components](06-ui-ux/component-design.md) · [Flows](06-ui-ux/interaction-flows.md) |
| [07-implementation-plan](07-implementation-plan/) | [Strategy](07-implementation-plan/development-strategy.md) · [Folders](07-implementation-plan/folder-structure-proposal.md) · [Guidelines](07-implementation-plan/coding-guidelines.md) · [Migration & rollback](07-implementation-plan/migration-strategy.md) · [Testing](07-implementation-plan/testing-strategy.md) |
| [08-sprints](08-sprints/sprint-overview.md) | [01](08-sprints/sprint-01.md) · [02](08-sprints/sprint-02.md) · [03](08-sprints/sprint-03.md) · [04](08-sprints/sprint-04.md) · [05](08-sprints/sprint-05.md) |
| [09-dashboard-api-integration](09-dashboard-api-integration/) | [Workflow](09-dashboard-api-integration/api-integration-workflow.md) · [Internal API contracts](09-dashboard-api-integration/internal-api-contracts.md) · [Mapping](09-dashboard-api-integration/frontend-api-mapping.md) · [Config UI](09-dashboard-api-integration/configuration-ui.md) · [Integration testing](09-dashboard-api-integration/integration-testing.md) |
| [10-developer-work-procedure](10-developer-work-procedure/) | [Workflow](10-developer-work-procedure/step-by-step-workflow.md) · [Responsibilities](10-developer-work-procedure/developer-responsibilities.md) · [Review checklist](10-developer-work-procedure/code-review-checklist.md) · [DoD](10-developer-work-procedure/definition-of-done.md) |
| [11-risk-and-decisions](11-risk-and-decisions/) | [Risks](11-risk-and-decisions/technical-risks.md) · [Assumptions](11-risk-and-decisions/assumptions.md) · [Open questions](11-risk-and-decisions/open-questions.md) · [ADRs (PTH-)](11-risk-and-decisions/architecture-decisions.md) |
| [12-development](12-development/) | [Sprint 00 tasks](12-development/sprint-00-tasks.md) · [Sprint 01 tasks](12-development/sprint-01-tasks.md) |

## The ten things to know

1. **The legacy code prints the Pathao bearer token to the log** on every order-info call (`PathaoCourier.js:177`). Hotfix first ([sprint-00](12-development/sprint-00-tasks.md)).
2. **Legacy webhooks change nothing**: the handler reads `body.order_status`, but Pathao sends `event` (`PathaoCourier.js:226-227`). Every status update since go-live was dropped.
3. **Legacy booking loses the consignment id** the same way Steadfast's did (BUG-073 class): `orderStatus = "COURIER_Pending"` fails the enum after Pathao has created the parcel (`PathaoCourier.js:63`).
4. **Auth is OAuth 2.0 password grant**: `client_id` + `client_secret` + the merchant's **login email and password**. Tokens last **432000 s (5 days)**; a refresh token is issued. We refresh early, single-flight, and key the cached token to the credentials ([PTH-003](11-risk-and-decisions/architecture-decisions.md)).
5. **There is no lookup by our order id.** Order info is by `consignment_id` only, and `merchant_order_id` uniqueness is not documented. A timed-out booking can only be resolved by the `order.created` webhook or by staff in the portal — **never retried blindly** ([PTH-004](11-risk-and-decisions/architecture-decisions.md)).
6. **Webhooks are the main status source** (24 events; no status list exists). Polling `GET /orders/{id}/info` is only a safety net ([PTH-007](11-risk-and-decisions/architecture-decisions.md)). Verification is a **shared secret** in `X-PATHAO-Signature`, and our response must carry `X-Pathao-Merchant-Webhook-Integration-Secret` within **10 s**.
7. **Before go-live, tick the 3 return events** (`order.return-id-created`, `order.return-in-transit`, `order.returned-to-merchant`) in the Pathao portal — they are unticked today, so returns would be invisible ([owner actions](08-sprints/sprint-01.md#owner-actions-before-pathao-sprint-1)).
8. **Bulk `/orders/bulk` is queued** (HTTP 202, no consignment ids, no per-item errors, no stated maximum). v1 books "bulk" as a worker loop of single creates; the queued endpoint stays behind a flag until sandbox proves `order.created` matches every item ([PTH-005](11-risk-and-decisions/architecture-decisions.md)).
9. **Addresses need Pathao ids** (`city → zone → area`). Our storefront only stores a district name; we auto-match the city, let staff pick zone/area, and **omit** the fields rather than send `null` ([PTH-008](11-risk-and-decisions/architecture-decisions.md)). `store_id` is the pickup location, picked from `GET /stores` ([PTH-009](11-risk-and-decisions/architecture-decisions.md)).
10. **Sandbox exists** (`https://courier-api-sandbox.pathao.com`) with shared test credentials; live is `https://api-hermes.pathao.com`. Sellers choose an environment, never type a base URL ([PTH-012](11-risk-and-decisions/architecture-decisions.md)).
