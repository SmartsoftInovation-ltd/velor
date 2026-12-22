# Dependency Analysis

> Phase 1 · Readers and writers of courier data are listed in the [Steadfast dependency analysis](../../steadfast/01-project-discovery/dependency-analysis.md). CarryBee adds no new reader of `Order.courier`; it writes the same summary fields through the shared ShipmentService.

## What CarryBee depends on

| Dependency | Owner | State on 2026-12-22 | Needed for |
|---|---|---|---|
| `CourierProvider` contract + registry | Steadfast Sprint 1 | **Done** (`7a4c1f3`) | CB Sprint 1 |
| Pause store, logger, rate-limiter stub | Steadfast Sprint 1 | **Done** (`d589ac8`, `7e408e7`) | CB Sprint 1 |
| Seller settings API + `IntegrationForm` card | Steadfast Sprint 0 | **Done** (`8132438`) | CB Sprint 2 |
| Shipment, ShipmentEvent, CourierBatch, CourierApiLog, CourierWebhookEvent, CourierIntegrationState models | Steadfast Sprint 2 | Not started | CB Sprint 2 (fields added before first migration) |
| ShipmentService (single booking, reconcile) | Steadfast Sprint 2 | Not started | CB Sprint 2 |
| Courier queue + worker + socket bridge | Steadfast Sprint 3 | Not started | CB Sprint 3 (bulk) |
| Webhook storage + raw body + processing worker | Steadfast Sprint 5 (deferred by the owner) | Not started | **CB Sprint 3**: CarryBee bulk results arrive only by webhook, so this moves earlier if CarryBee goes first |
| Polling scheduler + Redis lock | Steadfast Sprint 5 | Not started | CB Sprint 3 |
| Shipments list/detail UI | Steadfast Sprint 4 | Not started | CB Sprint 4 |
| Order-status service (ADR-007) | Steadfast Sprint 5 | Not started | only if auto status is turned on |

## External dependencies

| Item | Who | Notes |
|---|---|---|
| CarryBee sandbox credentials | owner | exist (S4); must be shared with the team through the password manager, not chat |
| CarryBee live credentials | owner | exist (S4) |
| CarryBee store approval | CarryBee ops | no store yet; approval time unknown (CU15) |
| CarryBee answers to CU1-CU31 | CarryBee support | questions in [unverified-information](../04-api-guide/unverified-information.md#questions-to-send-to-carrybee) |

No new npm package is needed (axios, crypto, BullMQ, Joi, nock present). Steadfast ADR-008 applies.
