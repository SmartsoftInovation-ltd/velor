# Sprint 03 — Booking UI, bulk, cancel

> Waits for Steadfast Sprints 03–04 (worker, Book modal, shipments list/detail, bulk). FRs: FR-RX-10–14, 20–22, 33, 40–42.

## Frontend

- Book modal RedX section from capabilities; `AreaPicker`, `PickupStoreSelect`, `CreatePickupStoreDialog`, `ChargeEstimate`.
- Unknown-booking resolver panel; Cancel dialog; Test pill + "Show test shipments" filter; RedX settings store select now uses the store route.

## Backend

- Bulk for `bulk: "none"` providers: per-order `book:` jobs, per-token limiter `COURIER_REDX_RPM_PER_TOKEN`, Needs-area skip, pause on 401/403/429.
- Cancel via shared H14 → `provider.cancel()`; poll schedule after accept; `CANCEL_NOT_ALLOWED`.
- `agent-area-change` attention + destination update.

## Acceptance

Bulk of 50 in tests: correct order, rate respected (fake timers), Needs-area list; cancel accepted/refused/uncertain; UI tests for every component state.
