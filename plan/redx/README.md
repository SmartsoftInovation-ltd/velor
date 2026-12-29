# RedX Courier Integration — Engineering Blueprint

> Planning only. **No application code was changed** to produce this plan. Prepared 2026-12-22 on branch `developement`.
> Status of each phase: [PROGRESS.md](PROGRESS.md) · Final review: [IMPLEMENTATION-READINESS.md](IMPLEMENTATION-READINESS.md) · Primary source: [RedX section of the portal report (S4)](04-api-guide/sources/courier-api-report-2026-12-22-redx.md)

## What this is

The plan to add **RedX** as the second courier on the shared courier framework that the [Steadfast plan](../steadfast/README.md) designed and partly built. It covers only the **RedX delta**: a RedX provider behind the existing `CourierProvider` interface, a `redx` settings section, area and pickup-store handling, the charge quote, cancel through `PATCH /parcels`, bulk as queued singles, and a webhook authenticated by a token in the callback URL.

Shared parts (Shipment entity, ShipmentService, BullMQ worker, polling scheduler, socket bridge, shipment screens) are **designed in the Steadfast plan and referenced here, not redesigned**. Where RedX needs more from them, the extension is listed in [backend-design §1](05-architecture/backend-design.md#1-interface-extensions-rdx-002).

## What exists in code today (2026-12-22)

| Shared piece | State | Where |
|---|---|---|
| `CourierProvider` interface, `SHIPMENT_STATUSES`, `SHIPMENT_BUCKETS`, capabilities | ✅ committed (`7a4c1f3`) | `backend/src/service/couriers/providers/CourierProvider.js` |
| Provider registry (`getProvider`, lazy built-ins) | ✅ committed | `backend/src/service/couriers/providers/index.js` |
| Steadfast provider (client, mapper, response, status) | ✅ committed (`ebfce88` and earlier) | `backend/src/service/couriers/providers/steadfast/*` |
| Redacted call log, key pause store, rate-limiter stub | ✅ committed | `courierLog.js`, `courierPauseStore.js`, `courierRateLimiter.js` |
| Seller courier settings API + Steadfast card | ✅ committed (`8132438`) | `controller/courierSettings.controller.js`, `dashbaord/src/components/courier/SteadfastSettings.tsx` |
| Dashboard shipment status/bucket metadata | ✅ committed (`c5d2502`) | `dashbaord/src/components/courier/shipmentMeta.ts` |
| Shipment / ShipmentEvent / CourierBatch models, ShipmentService, courier worker, polling, `/shipments` routes, shipment screens | ⏳ **planned, not built** (Steadfast sprints 2–5) | [steadfast database-design](../steadfast/05-architecture/database-design.md) |

RedX sprints 00 and 01 can start now. RedX sprints 02–04 wait for the Steadfast sprint that builds each shared piece ([sprint overview](08-sprints/sprint-overview.md)).

## Start here (new developer, ~1 hour)

1. [API guide](04-api-guide/README.md) and [api-matrix](04-api-guide/api-matrix.md): what RedX can and cannot do
2. [Unverified information](04-api-guide/unverified-information.md): what we must confirm in the sandbox before go-live
3. [Existing RedX code audit](01-project-discovery/existing-courier-analysis.md): only dead dashboard options, no backend client
4. [Proposed architecture](05-architecture/proposed-architecture.md) and [backend design](05-architecture/backend-design.md)
5. [Status lifecycle](04-api-guide/business-rules/status-lifecycle.md): RedX statuses mapped to the shared Shipment statuses
6. [Sprint overview](08-sprints/sprint-overview.md), then [12-development](12-development/sprint-00-tasks.md)

## Map

| Folder | Contents |
|---|---|
| [01-project-discovery](01-project-discovery/) | [System](01-project-discovery/existing-system-analysis.md) · [RedX audit](01-project-discovery/existing-courier-analysis.md) · [Conventions](01-project-discovery/codebase-conventions.md) · [Dependencies](01-project-discovery/dependency-analysis.md) · [Tech stack](01-project-discovery/technology-stack.md) |
| [02-requirements](02-requirements/) | [PRD](02-requirements/courier-prd.md) · [Functional](02-requirements/functional-requirements.md) · [Non-functional](02-requirements/non-functional-requirements.md) · [User stories](02-requirements/user-stories.md) · [Workflows](02-requirements/business-workflows.md) |
| [03-credentials](03-credentials/) | [Inventory](03-credentials/credential-inventory.md) · [Env template](03-credentials/environment-variables.example) · [Setup guide](03-credentials/credential-setup-guide.md) |
| [04-api-guide](04-api-guide/README.md) | [Matrix](04-api-guide/api-matrix.md) · [Endpoints](04-api-guide/endpoints/) · [Errors](04-api-guide/request-response/errors.md) · [Business rules](04-api-guide/business-rules/) · [Webhooks](04-api-guide/webhooks/README.md) · [Sources](04-api-guide/official-documentation-sources.md) · [Gaps](04-api-guide/unverified-information.md) |
| [05-architecture](05-architecture/) | [Current](05-architecture/current-architecture.md) · [Proposed](05-architecture/proposed-architecture.md) · [Database](05-architecture/database-design.md) · [Backend](05-architecture/backend-design.md) · [Frontend](05-architecture/frontend-design.md) · [Data flow](05-architecture/data-flow.md) · [Security](05-architecture/security-design.md) · [Diagrams](05-architecture/diagrams/README.md) |
| [06-ui-ux](06-ui-ux/) | [Requirements](06-ui-ux/dashboard-requirements.md) · [Wireframes](06-ui-ux/wireframes.md) · [Components](06-ui-ux/component-design.md) · [Flows](06-ui-ux/interaction-flows.md) |
| [07-implementation-plan](07-implementation-plan/) | [Strategy](07-implementation-plan/development-strategy.md) · [Folders](07-implementation-plan/folder-structure-proposal.md) · [Guidelines](07-implementation-plan/coding-guidelines.md) · [Migration](07-implementation-plan/migration-strategy.md) · [Testing](07-implementation-plan/testing-strategy.md) |
| [08-sprints](08-sprints/sprint-overview.md) | [00](08-sprints/sprint-00.md) · [01](08-sprints/sprint-01.md) · [02](08-sprints/sprint-02.md) · [03](08-sprints/sprint-03.md) · [04](08-sprints/sprint-04.md) |
| [09-dashboard-api-integration](09-dashboard-api-integration/) | [Workflow](09-dashboard-api-integration/api-integration-workflow.md) · [Internal API](09-dashboard-api-integration/internal-api-contracts.md) · [Mapping](09-dashboard-api-integration/frontend-api-mapping.md) · [Config UI](09-dashboard-api-integration/configuration-ui.md) · [Integration testing](09-dashboard-api-integration/integration-testing.md) |
| [10-developer-work-procedure](10-developer-work-procedure/) | [Workflow](10-developer-work-procedure/step-by-step-workflow.md) · [Responsibilities](10-developer-work-procedure/developer-responsibilities.md) · [Review checklist](10-developer-work-procedure/code-review-checklist.md) · [DoD](10-developer-work-procedure/definition-of-done.md) |
| [11-risk-and-decisions](11-risk-and-decisions/) | [Risks](11-risk-and-decisions/technical-risks.md) · [Assumptions](11-risk-and-decisions/assumptions.md) · [Open questions](11-risk-and-decisions/open-questions.md) · [ADRs (RDX-)](11-risk-and-decisions/architecture-decisions.md) |
| [12-development](12-development/) | [Sprint 00 tasks](12-development/sprint-00-tasks.md) · [Sprint 01 tasks](12-development/sprint-01-tasks.md) |

## The ten things to know

1. **There is no RedX backend code.** The dashboard lists "RedX" in three dropdowns; the booking one posts to `/courier/redx-create-order`, which does not exist ([audit](01-project-discovery/existing-courier-analysis.md)).
2. **Auth is one static JWT** in `API-ACCESS-TOKEN: Bearer <token>`, with **separate sandbox and live tokens**. The live token is **not issued yet**: the owner must press "Request token" and finish the RedX profile (1/3 complete, Parcels menu greyed out).
3. **There is a sandbox.** Every RedX unknown below is closed by a sandbox test before go-live, not guessed.
4. **No lookup by invoice and no known invoice uniqueness.** A timed-out create cannot be reconciled automatically, so it is **never resent by the system**; staff resolve it ([RDX-006](11-risk-and-decisions/architecture-decisions.md)). This is the top risk.
5. **Weight unit on create is unclear.** We send whole **grams** (the unit RedX uses in parcel info and the charge calculator), behind a platform switch, and verify in the sandbox before live ([RDX-005](11-risk-and-decisions/architecture-decisions.md)).
6. **Cancel exists** (`PATCH /parcels`, answer "Request Accepted"). We treat it as a request and wait for a poll to show the cancel; the statuses in which it works are unknown.
7. **No bulk API.** Bulk = the shared bulk worker sending queued single creates at a conservative rate (rate limits unknown).
8. **Area and pickup store matter.** `delivery_area_id` comes from `GET /areas` (filter by post code or district); we require it. `pickup_store_id` comes from the seller's RedX pickup stores, which Velor can list and create.
9. **Webhook has no signature.** The credential is a token in the callback URL. We give each tenant an unguessable RedX token with rotation, keep it out of access logs, and treat every webhook only as a trigger to poll `GET /parcel/info` ([RDX-007](11-risk-and-decisions/architecture-decisions.md)). The callback URL must be saved in the RedX portal before go-live.
10. RedX's API is labelled **`v1.0.0-beta`**, documents only required/optional flags (no limits, no error format, no rate limits) and an 8-value webhook status list. Unknown values land in "Needs attention", never crash.
