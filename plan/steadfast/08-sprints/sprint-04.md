# Sprint 04 — Shipment management UI and bulk booking

> [Overview](sprint-overview.md)

## Objective

Manage many shipments: list, detail, timeline, bulk booking, failure handling.

## Scope

H4–H8, H12 (refresh), H18; bulk worker; Shipments page, detail, timeline, bulk modals, Needs Attention.

## Tasks

| Area | Task |
|---|---|
| Backend | `startBulk`, `processBulkChunk` (chunks of 100 to `/create_order/bulk-order/extended`, ADR-014), map items by `invoice`, batch counters, retry-failed |
| Backend | Lock the S4 bulk shape (`{"data":[…]}`, per-item `status`/`error[]`, `THIS_INVOICE_ALREADY_EXISTS` → reconcile) with a contract test; confirm on the test account when available |
| Backend | `refreshTracking` + H12 with 60 s rate limit (Redis) |
| API | H7 list (filters, search across invoice/tracking/consignment/phone/name, cursor), H8 counts, H18 attention |
| Frontend | Shipments page with status tabs, search, filters, Load more, mobile cards |
| Frontend | Shipment detail panel + `TrackingTimeline` + actions (refresh, retry) |
| Frontend | Bulk selection bar, confirm modal, progress modal, failures CSV |
| Frontend | Needs Attention page |
| Testing | 250-order bulk integration test; mixed per-item results; chunk timeout → per-item reconcile; vitest for bulk limit and progress |

## Dependencies

Sprint 3 worker and socket bridge.

## Deliverables

Pilot-ready booking experience (single + bulk) on UAT.

## Acceptance criteria

FR-SH-5, FR-SH-6, FR-TR-3, FR-TR-4, FR-TR-8; NFR-3 (500 orders < 2 min against stub).

## Risks

R3 bulk shape (low after S4); R4 rate limits / 60-min lock-out during bulk — token bucket covers.

## Definition of Done

Bulk of 500 against stub completes; UI tests green; UAT script steps 1–4 pass.
