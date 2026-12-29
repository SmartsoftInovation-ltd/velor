# Sprint 01 — Pure provider modules and sandbox gate

> Tasks: [12-development/sprint-01-tasks.md](../12-development/sprint-01-tasks.md). Decisions: RDX-002, 005, 006, 015.

## Backend (pure + client, nothing user-visible)

- `CourierProvider.js` extensions with tests proving Steadfast unchanged.
- `providers/redx/` modules: status, mapper, response, webhook (pure); client (HTTP); provider. `BUILT_IN.redx`.
- Fixtures from S4 (`backend/tests/fixtures/redx/`).
- `scripts/redx-sandbox-check.js` (manual).

## QA / owner

- Run the sandbox gate G1–G12 ([testing-strategy §4](../07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate)); update RU rows; commit scrubbed captures as fixtures; adjust mapper/response if shapes differ.

## Frontend

- `types.ts`: `RedxStatus`, `RedxDeliveryType`, `Environment`, new capability flags.

## Acceptance

All new unit suites green with ≥ 90 % line coverage on pure modules (same gate as `ba14495`); Steadfast suites green; sandbox results recorded; weight unit decided.
