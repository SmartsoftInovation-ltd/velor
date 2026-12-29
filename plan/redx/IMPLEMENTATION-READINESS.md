# Implementation Readiness Report (RedX)

> Phase 6 · Principal-architect review, 2026-12-22. Scope: every document under `plan/redx/`. Shared readiness (Shipment stack, migrations, tenancy): Steadfast [readiness report](../steadfast/IMPLEMENTATION-READINESS.md).

## 1. Overall assessment

**Ready to start Sprint 00 and Sprint 01 now. Sprints 02–04 are ready on paper and wait for the shared Shipment stack (Steadfast sprints 2–5). Live go-live is blocked by the account, not the code.**

The plan plugs RedX into the provider interface that is already in code, without redesigning shared parts. It depends on no unverified RedX behaviour for correctness: every gap has a safe default, and the ones that could cost money or duplicate parcels (weight unit, invoice uniqueness, error format) are either gated by a sandbox check or handled by never resending. The account itself is not ready: the live token is not issued, the profile is 1/3 complete with Parcels greyed out, and no callback URL is saved.

## 2. Architect questions

| Question | Answer | Evidence |
|---|---|---|
| Does RedX fit the existing provider interface? | **Yes, with additive extensions** (cancel, areas, stores, quote, `mapStatus` 2nd arg, `flagOnly`, three capability flags). Steadfast unchanged | [backend-design §1](05-architecture/backend-design.md#1-interface-extensions-rdx-002), RDX-002 |
| Is any shared part redesigned? | **No.** Shipment gets optional fields; services get two capability-driven rules (`reconcileByInvoice`, `flagOnly`) | [database-design](05-architecture/database-design.md), [proposed-architecture](05-architecture/proposed-architecture.md) |
| Can a timeout duplicate a parcel? | **No by design**: uncertain creates are never resent; staff resolve | RDX-006, [data-flow §2](05-architecture/data-flow.md#2-uncertain-booking-resolution-rdx-006) |
| Is the weight unit safe? | **Gated**: live booking refused until the sandbox check sets `COURIER_REDX_WEIGHT_VERIFIED` | RDX-005, [testing-strategy §4](07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate) |
| Is the unsigned webhook safe? | **Yes for integrity** (it can only trigger polls); **confidentiality of the URL** needs the morgan change and proxy-log masking before any URL is issued | RDX-007, [security-design §2](05-architecture/security-design.md#2-webhook-token-in-the-url) |
| Are sandbox and live separated? | **Yes**: separate tokens, `environment` on every shipment, host guard in the client, test shipments never touch orders | RDX-004 |
| Are all documented RedX calls covered? | **Yes**: X1–X9 and W1 each map to a provider method and a screen | [api-matrix](04-api-guide/api-matrix.md), [frontend-api-mapping](09-dashboard-api-integration/frontend-api-mapping.md) |
| Is tenant isolation kept? | **Yes**: settings per tenant; webhook tenant from key; area cache platform-only (reference data); stores/quotes tenant-keyed | [database-design §6](05-architecture/database-design.md#6-tenant-isolation) |
| Can developers follow the sprints? | **Yes**: Sprint 00/01 have task-level breakdowns with files, tests and acceptance | [12-development](12-development/sprint-00-tasks.md) |

## 3. Cross-validation performed

| Check | Result |
|---|---|
| Every RedX fact traced to S4 (verbatim copy in `sources/`) | ✅ Facts not in S4 are RU1–RU24 |
| Legacy RedX code audited with file:line | ✅ Dashboard only; one dead 404 path; one test that must change |
| Interface claims checked against `CourierProvider.js`, `providers/index.js`, `steadfastProvider.js` | ✅ 2026-12-22 |
| Settings claims checked against `definitions.js`, `settings.service.js` (`missingRequired`, `isConfigured`, `maskSection` owner view `{isSet}`), `testers.js`, `courierSettings.controller.js` | ✅ |
| Webhook claims checked against `hooks.api.js`, `webhookTenant.middleware.js`, `tenant.model.js` (`webhookKey`), `app.js` (morgan, global limiter) | ✅ |
| Status table uses only `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS` | ✅ |
| Relative links | ✅ scripted check, see PROGRESS |
| No application code changed | ✅ only `plan/redx/` added |

## 4. Remaining unknowns

Twenty-four, listed with defaults in [unverified-information](04-api-guide/unverified-information.md). Closed by the Sprint 01 sandbox gate: RU1, RU2, RU3 (partly), RU5, RU8, RU10, RU14–RU16, RU19, RU21, RU22, RU24. Need RedX support: RU3, RU4, RU6, RU7, RU9, RU11, RU13, RU20. Need the owner: RU17, RU18.

## 5. Critical risks

1. **RR4** live token not issued, profile incomplete: blocks go-live (owner, now).
2. **RR1** duplicate parcels after an uncertain create: mitigated by never resending; costs some manual work.
3. **RR2** weight unit: gated by the sandbox check.
4. **RR3** webhook token in access logs (`morgan("combined")` logs the query): fix before any URL is generated.
5. **RR13** RedX sprints 02–04 depend on the shared stack that is not built yet.

## 6. Recommended sequence

Owner O1–O5 ‖ RedX Sprint 00 ‖ Steadfast Sprint 2 → RedX Sprint 01 (+ sandbox gate) → RedX Sprint 02 → (Steadfast 3–4) → RedX Sprint 03 → (Steadfast 5) → RedX Sprint 04 → pilot → GA.

## 7. Decisions required

| # | Decision | Needed by |
|---|---|---|
| RQ1 | Who completes the profile and requests the live token | Now |
| RQ2 | Sellers' own RedX accounts | Sprint 00 |
| RQ3–RQ5 | Declared value, closed box default, paid return charge | Sprint 01 |
| RQ6 | Default weight | Sprint 00 |
| RQ7 | Cancel states | Sprint 03 |
| RQ11 | Questions to RedX support | Sprint 00 |
| ADR sign-off | RDX-001 … RDX-015 | Sprint 00 review |
