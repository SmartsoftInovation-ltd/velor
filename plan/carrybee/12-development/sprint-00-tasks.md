# Sprint 00 — CarryBee preparation (implementation tasks)

> Spec: [../08-sprints/sprint-01.md](../08-sprints/sprint-01.md#owner-actions-before-sprint-1), [../01-project-discovery/existing-courier-analysis.md](../01-project-discovery/existing-courier-analysis.md) (gaps G1, G2), [../05-architecture/security-design.md](../05-architecture/security-design.md). Small, can start as soon as the plan is approved.

## Global Constraints

- Branch `developement`; never push or touch `main`. Commit only your task's files. Never commit `plan/` or `courier-api-report.md`.
- No CarryBee HTTP call in this sprint except Task 3, and only against `https://sandbox.carrybee.com` with the **sandbox** set.
- No secret in code, fixtures, commit messages, test output or chat. Fixture names, phones and addresses are fictional.
- No new npm dependency (ADR-008).

## Task 0: Owner actions (not code)

CO1-CO5 from [sprint-01](../08-sprints/sprint-01.md#owner-actions-before-sprint-1). Record completion in [PROGRESS](../PROGRESS.md). Tasks 2-3 wait for CO1.

## Task 1: Redaction covers CarryBee names (gaps G1, G2)

Files: `backend/src/service/couriers/courierLog.js`, `backend/tests/unit/courierLog.test.js`.

Steps:
1. Extend `SECRET_KEY` (line 4) to also match, case-insensitively: `client[-_]?id`, `client[-_]?secret`, `client[-_]?context`, `x-carrybee-webhook-signature`, `x-cb-webhook-integration-header`, `webhook[-_]?secret`, `integration[-_]?header`.
2. Extend `PHONE_KEYS` (line 5) with `customer_phone`, `customer_secondary_phone`, `recipient_secendary_phone`, `recipient_secondary_phone`, `contact_person_number`, `contact_person_secondary_number`, `agent_phone`.
3. Tests: a nested object with each header name (any case) redacts to `[redacted]`; each phone key masks; existing Steadfast tests unchanged.
4. Commit `fix(courier): redact CarryBee credential and phone fields in courier logs`.

Acceptance: `npx jest tests/unit/courierLog.test.js` green; full unit suite green.

## Task 2: Fixtures from the portal guide (S4)

Files: `backend/tests/fixtures/carrybee/*.json` (list in [response-shapes](../04-api-guide/request-response/response-shapes.md#sample-fixtures-to-create-in-sprint-1)), `backend/tests/fixtures/carrybee/index.js`, `backend/tests/unit/carrybeeFixtures.test.js`.

Steps:
1. Copy shapes from the [source copy](../04-api-guide/sources/courier-api-report-carrybee-2026-12-22.md), replacing `"string"` placeholders with fictional values of the documented type (keep `cod_fee` a number and `delivery_fee` a string, as S4 shows).
2. One webhook fixture per event family: created, create-failed, pickup, transit, assigned-for-delivery, on-hold/failed, delivered, partial, paid-return, returned*, exchange, paid, webhook.integration.
3. A test that every fixture parses and that no fixture contains a 30- or 36-character token-like value.
4. Commit `test(courier): add CarryBee fixtures from the portal guide (S4)`.

## Task 3: Sandbox smoke and evidence (read-only first)

Precondition: CO1 done. Run from a developer shell with the sandbox set exported (never written to a file in the repo).

1. `GET /api/v2/cities` and `GET /api/v2/stores` with correct headers → record status and body shape.
2. One call with a wrong `Client-Secret` → record the status and body (CU10). **Only one**; lock-out rules are unknown.
3. Record results (redacted) in [unverified-information](../04-api-guide/unverified-information.md) rows CU10, CU27 and in [PROGRESS](../PROGRESS.md).

No commit except the plan update (plan files are not committed with code; the lead commits plan changes separately if asked).
