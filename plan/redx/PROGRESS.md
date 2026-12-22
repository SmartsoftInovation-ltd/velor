# Phase Progress

| Phase | Status | Deliverables |
|---|---|---|
| 1 Discovery & audit | ✅ Done 2026-12-22 | `01-project-discovery/*` (5 files) |
| 2 RedX API research | ✅ Done 2026-12-22 (from S4 only) | `04-api-guide/*` |
| 3 Architecture & PRD | ✅ Done 2026-12-22 | `02-requirements/*`, `03-credentials/*`, `05-architecture/*` |
| 4 UI/UX & API mapping | ✅ Done 2026-12-22 | `06-ui-ux/*`, `09-dashboard-api-integration/*` |
| 5 Implementation planning | ✅ Done 2026-12-22 | `07-implementation-plan/*`, `08-sprints/*`, `10-developer-work-procedure/*`, `12-development/*` |
| 6 Review | ✅ Done 2026-12-22 | `11-risk-and-decisions/*`, [readiness report](IMPLEMENTATION-READINESS.md) |
| 7 Sandbox verification (RU1–RU5, RU8, RU13, RU23) | ⏳ Not started: needs the sandbox token in settings and Sprint 01 code | [sandbox-verification checklist](07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate) |

## Notes

- Method: this plan was written from the repo and the RedX section of the portal report (S4). No RedX API was called, no RedX portal page was opened by this phase, and no secret was read or copied.
- Template: the [Steadfast plan](../steadfast/README.md). Files that would only repeat it link to it instead.
- Code checked by hand on 2026-12-22: `providers/CourierProvider.js`, `providers/index.js`, `providers/steadfast/*`, `courierLog.js`, `courierPauseStore.js`, `courierRateLimiter.js`, `controller/courierSettings.controller.js`, `settings/definitions.js`, `settings/settings.service.js` (`getFeatures`, `getWebhookUrls`), `settings/testers.js`, `routes/api/hooks.api.js`, `middleware/webhookTenant.middleware.js`, `models/platform/tenant.model.js` (`webhookKey`), `models/order.model.js` (`shippingInfo`, `productWeight`), `app.js` (morgan, global limiter), and every `redx` hit in `backend/`, `dashbaord/`, `frontend/`, `docs/`.
- Finding during discovery: the Shipment model, worker and `/shipments` API from the Steadfast plan are **not built yet**. Only Steadfast sprints 0 and 1 (settings slice, pure provider modules) are committed. RedX sprints are ordered against that ([sprint overview](08-sprints/sprint-overview.md)).
- Finding during discovery: `app.js:35` logs requests with `morgan("combined")`, which writes the full URL including the query string. A RedX callback URL carrying `?token=` would put the token in the access log. Covered by [security-design §2](05-architecture/security-design.md#2-webhook-token-in-the-url).
- Finding during discovery: `backend/tests/integration/courierSettings.test.js:127` asserts `GET /courier/settings/redx` returns 404. That test must change in RedX Sprint 00.

## Link check (2026-12-22)

Scripted check of every relative link and `#anchor` under `plan/redx/` (GitHub heading slugs): **337 links, 0 broken**. The same script reports 0 broken on `plan/steadfast/` (449 links).
