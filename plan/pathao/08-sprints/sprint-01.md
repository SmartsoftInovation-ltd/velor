# Pathao Sprint 1 — Pure provider and interface extension

> [Overview](sprint-overview.md) · Tasks: [12-development/sprint-01-tasks.md](../12-development/sprint-01-tasks.md)

## Pre-sprint hotfix

Remove the bearer-token log `PathaoCourier.js:177`, the full webhook body log `:212`, guard `err.response?.data` at `:67` and `:193`, and remove the sandbox login literals `PathaoAuth.js:40-42`. Ship alone. Details: [sprint-00-tasks](../12-development/sprint-00-tasks.md). DoD: deployed; log scan shows no token.

## Owner actions before Pathao Sprint 1

From the portal report (S4). Owner only; no code.

| # | Action | Why |
|---|---|---|
| PO1 | Tick **Return Id Created**, **Return In Transit**, **Returned To Merchant** in Pathao → Developer's API → Webhook Integration | R-P04: returns invisible otherwise |
| PO2 | Confirm who runs `zcommerce-h4ja.onrender.com` (current callback); if not ours, switch the callback to the Velor URL and set a new Secret | R-P05 / PQ9 (same action as Steadfast O1) |
| PO3 | Confirm which tenant the live client id belongs to | PQ10 |
| PO4 | Compare the webhook "Secret" with the 36-char integration value: same or different? | U9 / R-P13 |
| PO5 | Put the sandbox credentials from the Developer's API page into the CI secret store (`PATHAO_SANDBOX_*`) | Contract tests |
| PO6 | Add a payout method in the Pathao dashboard | Portal asks for it |
| PO7 | Send the Pathao support questions ([open-questions](../11-risk-and-decisions/open-questions.md#for-pathao-support-send-in-sprint-1)) | U1–U19 |

## Objective

Build every Pathao module that needs no database, queue or route, and extend the provider contract without breaking Steadfast.

## Tasks

| Area | Task | Owner |
|---|---|---|
| Product | Answer PQ3 (COD rounding), PQ1, PQ2; sign off PTH-001…015 | PO |
| Backend | Interface extension (PTH-002) + Steadfast capability update + registry entry | BE |
| Backend | `pathaoResponse`, `pathaoMapper`, `pathaoStatus`, `pathaoWebhook` (pure) | BE |
| Backend | `pathaoTokenManager`, `pathaoClient` (nock tests) | BE |
| Backend | `pathaoLocations` (cache + city match), `pathaoProvider` | BE |
| Backend | Redaction patterns in `courierLog.js` | BE |
| Frontend | `types.ts` / `shipmentMeta.ts` extensions | FE |
| QA | `tests/fixtures/pathao/*` from S4 examples (no real values) | QA |

## Acceptance criteria

- `getProvider("pathao")` returns a provider whose `capabilities()` matches [backend-design §1.4](../05-architecture/backend-design.md#14-capabilities); all Steadfast tests still pass.
- Mapper payload equals the create-order fixture; null ids are absent keys.
- All 24 events map per [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md); unknown never throws.
- Token manager never issues two tokens in parallel for one credential hash (test with 10 concurrent calls).
- Log-scan helper finds no secret in any Pathao test.

## Definition of Done

Reviewed with the [checklist](../10-developer-work-procedure/code-review-checklist.md); coverage ≥ 95 % on `providers/pathao/**` pure files; nothing wired into routes, settings or UI pages.
