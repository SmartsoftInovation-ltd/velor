# Pathao Sprint 5 — Hardening, pilot, retirement

> [Overview](sprint-overview.md) · With Steadfast Sprint 6.

## Tasks

| Area | Task |
|---|---|
| QA | Nightly sandbox contract tests; load test of webhook + bulk; security tests (wrong secret, credential reuse, log scan) |
| Ops | Pilot: one seller sandbox → live; daily check of `unknown_booking` > 24 h |
| Backend | Backfill M4; remove legacy Pathao classes, routes, tests (M5); delete `baseUrl` |
| Frontend | Remove Pathao from legacy `CourierForm` / `CourierTable` |
| Docs | OpenAPI for all new routes; update this plan's PROGRESS |

## Acceptance

GA criteria in the [PRD](../02-requirements/courier-prd.md#success-measures) met for 2 weeks; `git grep PathaoCourier` empty.
