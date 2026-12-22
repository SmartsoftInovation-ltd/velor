# Implementation Readiness Report

> Phase 6 · Principal-architect review, 2026-12-22. Scope: every document under `plan/steadfast/`.
> Revised 2026-12-22 after the portal verification (S4, [report](04-api-guide/sources/courier-api-report-2026-12-22.md)): most Steadfast unknowns are closed, and three account-level risks (R18–R20) now gate real testing.

## 1. Overall assessment

**Ready to start Sprint 1 once owner actions O1–O4 are under way. Conditionally ready for Sprint 2 onward.**

The plan is complete and traceable from the code audit through to the sprints. It does not depend on any unverified Steadfast capability for correctness. The portal's own API guide (S4) confirmed or corrected most API facts: webhooks are official and signed, the bulk shape is known, there is no cancel API and no sandbox, and return requests are recalls of undelivered parcels. What remains is a product decision (each has a default), a few Steadfast details (U4, U7, U8, U11, U13, U15), and the account itself: KYC is on hold, the callback URL points to a non-Velor host, and the live keys' account is unconfirmed ([sprint-01 owner actions](08-sprints/sprint-01.md#owner-actions-before-sprint-1)).

## 2. Architect questions

| Question | Answer | Evidence |
|---|---|---|
| Is the proposed architecture compatible with the existing application? | **Yes.** It reuses the TenantSettings framework, `/hooks/:provider/:webhookKey`, tenantPlugin, `tenantAwareQueue`/`tenantJob`, BullMQ, node-cron, Joi, `customError`/`apiResponse`, react-query and `axiosSecure`, with no new dependencies | [codebase-conventions](01-project-discovery/codebase-conventions.md), [backend-design](05-architecture/backend-design.md), ADR-008 |
| Is the legacy courier implementation replaced safely? | **Yes.** The plan uses the strangler pattern with a per-tenant flag, legacy-route proxies, a backfill, additive Order fields, Pathao left untouched, and a rollback for each stage | [migration-strategy](07-implementation-plan/migration-strategy.md), [dependency-analysis](01-project-discovery/dependency-analysis.md) |
| Is the database design scalable? | **Yes** for the expected volume: indexed scheduler query, cursor pagination, TTL on logs, about 4 GB per 1 M shipments | [database-design §4, §9](05-architecture/database-design.md) |
| Is tenant isolation maintained? | **Yes.** All new models use tenantPlugin, the webhook tenant comes from the key, workers run through tenantJob, and cron uses platform scope only to discover tenants. Isolation tests are specified | [database-design §5](05-architecture/database-design.md#5-tenant-isolation), [testing-strategy §2](07-implementation-plan/testing-strategy.md#2-required-scenarios) |
| Are all official Steadfast endpoints documented? | **Yes.** All 21 endpoints in the portal's API guide (S4), each with a verification status | [api-matrix](04-api-guide/api-matrix.md) |
| Are webhook capabilities verified? | **Yes, from the docs (S4).** Bearer + HMAC-SHA256 `X-Signature`, `Idempotency-Key`, 5 s timeout, 3 attempts, 9 events. Real payloads for 6 events are still to be captured. Polling stays the source of truth | [webhooks/README](04-api-guide/webhooks/README.md), ADR-005, ADR-017 |
| Is the frontend/backend mapping complete? | **Yes.** Every screen action maps to an internal endpoint, and every v1 Steadfast call is covered | [frontend-api-mapping](09-dashboard-api-integration/frontend-api-mapping.md) |
| Can developers follow the sprint plan? | **Yes.** Each sprint lists tasks by area, dependencies, acceptance criteria tied to FR ids, risks and DoD. The critical path and the parallel tracks are identified | [08-sprints](08-sprints/sprint-overview.md) |
| Are the UI wireframes sufficient? | **Yes** for implementation: 14 screens covering desktop and mobile states, plus copy rules and status tokens. Visual polish follows the existing design rules | [wireframes](06-ui-ux/wireframes.md) |
| Is the testing strategy production-ready? | **Yes**, given a stub server and fixtures (from S4 examples) in place of a sandbox, which S4 confirms does not exist. It covers idempotency, retry, webhook, polling, isolation, security, load and failure recovery | [testing-strategy](07-implementation-plan/testing-strategy.md) |
| Can the system recover from Steadfast failures? | **Yes.** It reconciles by invoice, never retries 4xx, pauses on auth failure, rebuilds queues from Mongo, and has a global kill switch | [data-flow §5](05-architecture/data-flow.md#5-retry-and-error-handling) |
| Are security and operational risks addressed? | **Mostly.** Open: secrets in plain text at rest (R9 / Q12), and a callback URL sending parcel data to a non-Velor host (R19 / Q13) | [security-design](05-architecture/security-design.md), [technical-risks](11-risk-and-decisions/technical-risks.md) |

## 3. Cross-validation performed

| Check | Result |
|---|---|
| Discovery claims compared with the code (BUG-073 enum, header logging, role grants D9, Joi enum D10, tester `get_balance`, webhook URL builder, dashboard routes, IntegrationForm location, last migration number 020, tenantPlugin `sparse`/partial behaviour) | ✅ Re-read by hand on 2026-12-22 |
| API docs compared with official sources (S1 Google Doc, S2 Postman) plus live unauthenticated probes (`/ping` 200, 401 shape, `x-ratelimit-limit: 1000`) | ✅. Conflicts recorded (bulk body, phone format, address length) |
| API docs re-checked against the merchant portal's API guide and webhook page (S4), read in a session the user logged in to | ✅ 2026-12-22. Bulk body, phone format, address/note limits, statuses, error codes, lock-out and webhook headers settled; return-request rule corrected (ADR-015) |
| PRD compared with architecture (each FR has a component and endpoint) | ✅ |
| Database design compared with existing conventions (timestamps, tenantPlugin, migrations for indexes, autoIndex off in prod) | ✅ |
| Backend APIs compared with frontend needs | ✅ Mapping table complete |
| Wireframes compared with workflows W1–W8 | ✅ |
| Migration plan compared with dependencies | ✅ Every reader in the dependency table has a handling row |
| Sprint order compared with implementation dependencies | ✅ Critical path: Q1, then real create_order, then the bulk shape |
| Testing compared with FR/NFR | ✅ Required-scenarios table |
| Security compared with production needs | ⚠ R9 secrets at rest is open |
| Markdown links (all relative links and anchors) | ✅ 0 broken (scripted check) |
| No application source changed | ✅ `git status` shows only `plan/` as new |

Inconsistencies found and fixed during the review:
- Migration 023 and the RBAC table described renaming "Courier Merchant". A rename would change the permission slug, so both now say only the dashboard display label changes (ADR-012).
- Audit item D5 described the webhook payload as fact. It now cites the secondary source.
- A back-link in `unverified-information.md` was wrong.

## 4. Remaining unknowns

Closed by S4: U1 (no cancel API), U2 (no sandbox), U3 (webhooks), U5 (bulk body), U6 (error codes), U9 (status list), U14 (phone), U16 (KYC). Still open or partial: U4 per-parcel charge (webhook only), U7 single-create duplicate-invoice response, U8 tracking types, U11 payment field semantics, U12 payment/webhook timezone, U13 pickup `address_id`, U15 coverage. Full list: [unverified-information.md](04-api-guide/unverified-information.md).

## 5. Critical technical risks

1. **R19**: the Steadfast callback URL sends parcel status and customer addresses to a non-Velor host. Owner action now (Q13).
2. **R18 / R20**: KYC on hold and the live keys' account unknown. Block every real test until fixed.
3. **R4**: Steadfast lock-out (10 failures in 5 min → `429` for 60 min) caused by retry loops. Mitigated by design; must be enforced in review.
4. **R11**: extracting order-status logic could break stock. Mitigated with characterisation tests first.
5. **R9**: plaintext secrets at rest. Needs a DevOps answer (Q12).
6. **R6**: automatic order status surprising sellers. Off by default.
7. **R14**: the contact PDF with portal passwords is circulating. The owner should rotate the passwords now.

## 6. Recommended implementation sequence

Owner actions O1–O4 ‖ Hotfix D2 → Sprint 1 (decisions + pure provider code) → Sprint 2 (models, single booking API) → Sprint 3 (worker, settings UI, single booking UI) → Sprint 4 (lists, detail, bulk) → Sprint 5 (sync, returns, finance) → Sprint 6 (hardening, pilot, GA, retirement).

## 7. Decisions required before development

| # | Decision | Needed by |
|---|---|---|
| Q2 | Can sellers set their own Steadfast keys? | Sprint 2 |
| Q3 | Automatic order status on/off default, and which statuses are bookable | Sprint 2 / 5 |
| Q1 | Steadfast test account (no sandbox exists; KYC first) | Sprint 3 |
| Q13 | Who runs the current callback host | Now |
| Q14 | Which account the live keys belong to | Sprint 1 |
| Q4 | Stock-in on return: manual or automatic | Sprint 5 |
| Q8 | COD rounding | Sprint 2 |
| Q12 | Mongo encryption at rest confirmed | Sprint 1 |
| ADR sign-off | ADR-001, 002, 006, 007, 009–013, 015 (Proposed) | Sprint 1 review |
