# Sprint 02 — Database and backend core

> [Overview](sprint-overview.md)

## Objective

Persist shipments and book a single order safely through the API.

## Scope

Models, indexes, settings fields, order-status extraction, single booking + reconcile (in-process for now), settings routes.

## Tasks

| Area | Task |
|---|---|
| Database | Models: Shipment, ShipmentEvent, CourierBatch, CourierApiLog, CourierWebhookEvent, CourierPayout, CourierIntegrationState (tenantPlugin) |
| Database | Order.courier additive fields; CourierReturn fields |
| Database | Migration `021-courier-indexes` (+ explain-plan check on perf DB) |
| Backend | Settings definitions: new steadfast fields; `ownerEditable` per Q2; `getCourierConfig` native shape |
| Backend | Extract `orderStatus.service.js` from `order.controller.updateOrder` (no behaviour change) |
| Backend | `ShipmentService.previewBooking`, `bookOne`, `finalizeBooked` (transaction), `reconcile` |
| Backend | `CourierIntegrationState` updates from client; pause logic |
| API | Routes H1, H2, H3, H9, H10 (DB only), H11, H13; S1, S2, S3, S4; validation schemas |
| API | OpenAPI final for these routes |
| Testing | Integration: booking happy path, 409 concurrency, 422 validation, 401 pause, timeout → unknown → reconcile (direct call), tenant isolation, registry test |
| Testing | Flip BUG-073 `test.failing` → passing against `POST /shipments` |

## Dependencies

Sprint 1 modules. Q2 decision (defaults otherwise).

## Deliverables

Working API for single booking (flag-protected, not in UI), settings API.

## Acceptance criteria

FR-CM-2, FR-CM-3, FR-CM-4, FR-SH-2 (API), FR-SH-3, FR-SH-4 (reconcile callable), FR-SH-7, FR-SH-8 pass in integration tests.

## Risks

Transaction + tenantPlugin interplay (R8) → spike on day 1. Order-status extraction regressions → keep existing order tests untouched and green.

## Definition of Done

All above tests green; contract tests green; migration 021 rehearsed on a UAT copy; no UI changes merged.
