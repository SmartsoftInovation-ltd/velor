# Phase Progress (Pathao)

| Phase | Status | Deliverables |
|---|---|---|
| 1 Discovery & audit | ✅ Done 2026-12-22 | `01-project-discovery/*` (5 files); legacy Pathao audit with 22 defects (D1–D22) |
| 2 Pathao API research | ✅ Done 2026-12-22 | `04-api-guide/*` from S4 (portal report); 7 endpoint pages, 24 webhook events, 20 unverified items |
| 3 Architecture & PRD | ✅ Done 2026-12-22 | `02-requirements/*`, `03-credentials/*`, `05-architecture/*` (delta on the shared Steadfast design) |
| 4 UI/UX & API mapping | ✅ Done 2026-12-22 | `06-ui-ux/*`, `09-dashboard-api-integration/*` |
| 5 Implementation planning | ✅ Done 2026-12-22 | `07-implementation-plan/*`, `08-sprints/*` (P0–P5), `10-developer-work-procedure/*`, `12-development/*` (Sprint 00, 01 tasks) |
| 6 Review | ✅ Done 2026-12-22 | `11-risk-and-decisions/*` (PTH-001…015), [IMPLEMENTATION-READINESS.md](IMPLEMENTATION-READINESS.md); link check 0 broken |

Notes:
- Planning only; no application code changed, no courier API called. Secrets appear only as lengths (copied from the report).
- Code state checked at commit `ba14495`: provider contract, registry, Steadfast provider, courier log/pause/rate-limiter, seller courier settings and dashboard shipment types are **built**; Shipment models, courier queue/worker, polling and `/shipments` routes are **not built yet** (Steadfast sprints 2–5). Pathao Sprint 1 is independent of them; Sprints 2–5 follow them.
- Claims checked by hand against the code: token log `PathaoCourier.js:177`; webhook reads `order_status` `:227`; `COURIER_` status `:63` vs enum `order.model.js:147-157`; token key `pathaoTokenStore.js:31`; sandbox literals `PathaoAuth.js:40-42`; `COURIERS = ["steadfast"]` `courierSettings.controller.js:16`.
- The Steadfast plan's internal contracts proposed `/courier-settings/...`; the built code uses `/courier/settings/:courier`. This plan follows the built path.

## Implementation progress

| Sprint | Status | Notes |
|---|---|---|
| P0 hotfix | ✅ Done | `6b9a6dc`, `e079fcf` (token/body logs, sandbox literals) |
| P1 pure provider | ✅ Done | client, token manager, mapper, status, webhook parser, fixtures |
| P2 settings, stores, locations | ✅ Done 2026-12-29 | Tasks 1–25 on developement; Task 26 gate green for every Pathao check (unit 3×872, integration+security+contract 3025, dashboard tsc + 417 vitest). Full suite: only pre-existing failures and load timeouts that pass alone |
| P3 booking and bulk | ✅ Done 2026-12-29 | [Plan](12-development/sprint-03-tasks.md) Tasks 1–26 + credential scrub + 11 code-review fixes (H1 bulk at default rate limit, H2 pending consignment kept, M1 uncertain failure blocks both couriers, M2 suggested destination booked, L1–L6). Gate: dashboard tsc + 1046 vitest; backend full suite only pre-existing failures and load timeouts that pass alone |
| P4 webhook, sync, returns, money | 🟡 Code and automated tests done 2026-12-29; live check open | Webhook V2 behind `pathao.webhookV2` / `PATHAO_WEBHOOK_V2`, worker with rank guard and booking finish, safety-net polling, returns, fees, COD, dashboard timeline/fees/returns/health banners. Tests: `pathaoWebhookV2.test.js`, `pathaoWebhookJob.test.js` (fixed: a first event of `order.delivered` on an unconfirmed booking did not move the order status). Local ack latency at 50 req/s for 30 s: p99 13 ms. **Open (owner):** portal TEST button for all 24 events on a pilot store |
| P5 hardening, pilot, retirement | 🟡 Code and automated tests done 2026-12-29; pilot and legacy removal open | Migration `028-backfill-pathao-shipments` (M4 legacy-order backfill + first safety-net poll for pre-Sprint-4 Pathao shipments; new `--dry-run` with `--only`); health job raises `UNKNOWN_BOOKING_24H` (Pathao `unknown_booking` > 24 h, no owner mail); unreachable Pathao `baseUrl` fallbacks removed (Merchant-document fallback, CityZone sandbox default); OpenAPI regenerated (Pathao webhook V2, `provider` on returns and COD report; Sprint 3/4 routes already curated). **Deferred by owner:** legacy removal (M5: `PathaoCourier`, `/courier/pathao-*`, Task 15 proxies stay until every store runs webhook V2). `sprint-06-legacy-removal` is merged (`f386e6a`), so the old `CourierForm`/`CourierTable` are gone. Tests: `pathaoHealth.test.js`, `migration028.test.js`; sandbox contract `npm run test:contract:pathao` + nightly workflow, skipped until the `PATHAO_SANDBOX_*` secrets are set and **not yet run against Pathao**. **Open (owner):** sandbox secrets, pilot, GA criteria for 2 weeks, bulk load test |
