# Sprint 03 — Steadfast integration and first UI

> [Overview](sprint-overview.md)

## Objective

Make booking usable from the dashboard and get async infrastructure running.

## Scope

Queue + worker + cron locking + Redis pub/sub socket bridge; reconcile via queue; first real `create_order` on the test account; Settings page; Ready to Ship; Book modal; OrderView shipment panel; sticker update.

## Tasks

| Area | Task |
|---|---|
| Backend | `queues/courier.queue.js`, `workers/courier.worker.js` (`worker:courier`), reconcile job with delays 1/2/5/10 min |
| Backend | `courierEvents.js` publish + API-side subscriber → `emitToTenant` |
| Backend | Cron lock helper (Redis setnx) for multi-replica |
| API | H1 eligibility filters + cursor pagination |
| API | Verify real `create_order` on test account (Q1), only after KYC approval (R18); record the single-create duplicate-invoice response (U7); confirm `status_by_invoice` reconcile |
| Frontend | `api.ts`, `queryKeys.ts`, `useCourierSocket` |
| Frontend | Courier Settings page (IntegrationForm reuse, health, webhook panel showing the Velor callback URL + token to paste into Steadfast Tools > Webhook, defaults; 403 KYC message) |
| Frontend | Ready to Ship page + `BookOrderModal` (preview → book; 201/202/409/422 states) |
| Frontend | OrderView `ShipmentPanel`; OrderTable row action; sticker with tracking code + barcode |
| Frontend | Sidebar "Courier" group + routes behind `courierV2` |
| DevOps | Dokploy service for `worker:courier`; env vars from [environment-variables.example](../03-credentials/environment-variables.example) |
| Testing | Worker tests; vitest for modal/settings; UAT script steps 1–3 |

## Dependencies

Sprint 2 API. KYC approved (O3) and test account (Q1) for the real booking check; otherwise stub server.

## Deliverables

Internal tenant on UAT can connect and book one order from the UI.

## Acceptance criteria

FR-CM-1, FR-CM-5, FR-CM-6, FR-CM-7, FR-SH-1, FR-SH-2, FR-SH-9, FR-TR-6 (booking events).

## Risks

R1 no test account; R5 socket bridge latency — acceptable (UI also refetches).

## Definition of Done

UAT demo recorded; no legacy screens changed for tenants without `courierV2`.
