# Sprint CB-1 — Foundation: pure code and sandbox contract

> Tasks: [12-development/sprint-01-tasks.md](../12-development/sprint-01-tasks.md). Preparation: [sprint-00-tasks](../12-development/sprint-00-tasks.md).

## Owner actions before Sprint 1

| # | Action | Why |
|---|---|---|
| CO1 | Put the CarryBee portal login and both credential sets in the password manager; give the team the **sandbox** set only | contract tests need it; live set stays with the owner (R-CB secret handling) |
| CO2 | Send the CarryBee questions ([list](../04-api-guide/unverified-information.md#questions-to-send-to-carrybee)) to CarryBee support | CU1, CU2, CU5, CU6, CU7, CU9, CU13 |
| CO3 | Confirm which CarryBee business the live credentials belong to and who owns it (CQ2) | avoid booking on someone else's account (the Steadfast R20 lesson) |
| CO4 | Answer CQ1 (sellers' own accounts?) and CQ3 (COD rounding) | settings design, mapper |
| CO5 | Create the **live** store in the CarryBee portal early (approval time is unknown, CU15), but do **not** save a live webhook yet | the live webhook must point to Velor's URL, which exists only after CB-3; any other callback host would receive customer data (the Steadfast R19 lesson) |

## Goal

All CarryBee code that has no Mongo, no routes and no UI, plus evidence from the sandbox for the facts the design leans on.

## Tasks by area

| Area | Task | FR / ADR |
|---|---|---|
| BE | Extend `courierLog.js` redaction (G1, G2) with tests | NFR-CB-5 |
| BE | Extend `CourierProvider` (methods, capabilities, typedefs); Steadfast tests stay green | CRB-002 |
| BE | `carrybeeStatus.js` (25 events, normalise, drift check) | CRB-009 |
| BE | `carrybeeMapper.js` (order, bulk, store, cancel, reverse pickup, exchange) | field-validation |
| BE | `carrybeeResponse.js` (envelope, money parsing, causes → fields, uncertain) | errors |
| BE | `carrybeeWebhook.js` (handshake, verify modes + probe, parse, dedupe) | CRB-008 |
| BE | `carrybeeClient.js` (headers, env host guard, timeouts, read retries, pause, log) | CRB-003 |
| BE | `carrybeeProvider.js` + registry entry (not wired to routes) | CRB-001 |
| QA/BE | Fixtures from S4; sandbox contract tests for E1-E8, E10, E11 and a capture of a webhook if a capture URL is available (else in CB-3) | api-matrix |
| BE | Record sandbox answers in [unverified-information](../04-api-guide/unverified-information.md) and the matrix | - |

## Acceptance

- All new unit tests green; coverage gates met; existing Steadfast unit tests unchanged and green.
- No route, model, migration, job or UI change.
- Sandbox: CU7, CU8, CU10, CU11, CU13, CU19, CU20, CU22 have a recorded answer (or "could not test" with the reason).
- A grep of test logs shows no credential value.

## Risks

CU13 answered "no" → reconcile by `merchant_order_id` impossible; design falls back to "Needs Attention, no auto-retry" (already specified). Sandbox down → contract tests move to CB-2 start.
