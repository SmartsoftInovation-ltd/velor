# Sprint 00 — Seller connects RedX

> Tasks: [12-development/sprint-00-tasks.md](../12-development/sprint-00-tasks.md). FRs: FR-RX-01…08 (store create UI moves to Sprint 03), FR-RX-60.

## Owner actions

| # | Action | Done when |
|---|---|---|
| O1 | Complete the RedX profile (1/3) | Profile shows complete; Parcels menu enabled |
| O2 | Press "Request token" for live | RedX confirms; date noted in [open-questions](../11-risk-and-decisions/open-questions.md) RQ1 |
| O3 | Rotate the RedX portal password if it was in the contact PDF | Done |
| O4 | Email RedX support the RQ11 questions | Sent |
| O5 | Keep the RedX callback box empty until Sprint 04 | — |

## Backend

- `redx` section in `definitions.js` with `requiredWhen` support; `Bearer ` strip on save.
- `COURIERS = ["steadfast", "redx"]`; `getFeatures().couriers.redx`.
- `TESTERS.redx` (`GET /pickup/stores`, selected mode) with 401/403 messages; scrub.
- `courierLog`: `api-access-token` in `SECRET_KEY`, `customer_phone` in `PHONE_KEYS`.
- Update `courierSettings.test.js:127` (probe another unknown name) and add RedX cases.

## Frontend

- `RedxSettings.tsx` card (connection fields, mode, test, default weight, closed box; store select is a plain text id until Sprint 02's store route exists).
- Remove RedX from `CourierForm.tsx:17`, `CourierUpdate.tsx:14`, `CourierTable.tsx:194`.

## Acceptance

Seller saves sandbox token, tests (nock in tests), sees masked value; live without live token refused; no token in any response/log/audit (tests); legacy lists have no RedX; full backend and dashboard suites green.
