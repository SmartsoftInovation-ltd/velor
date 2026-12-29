# Sprint 01 — Discovery close-out and foundation

> [Overview](sprint-overview.md)

## Pre-sprint hotfix

Remove `console.log(... response)` at `backend/src/service/couriers/steadFast/SteadFastCourier.js:47` (D2). Ship alone. DoD: deployed; log scan shows no keys.

## Owner actions before Sprint 1

From the portal verification on 2026-12-22 ([report](../04-api-guide/sources/courier-api-report-2026-12-22.md)). Owner only; no code.

| # | Action | Why |
|---|---|---|
| O1 | Confirm who runs the Steadfast callback host `cyclone-mern2403.onrender.com` (and Pathao's `zcommerce-h4ja.onrender.com`); if unknown, replace the callback URL and rotate the webhook token | R19 / Q13: parcel data, including addresses, goes to that host |
| O2 | Change the Steadfast portal password (the portal says it expired) and move all courier passwords out of the contact PDF into a password manager | R14, R18 |
| O3 | Submit NID / KYC so the hub lifts "Parcel booking is on hold" | R18: no real parcel is possible until approved |
| O4 | Confirm which Steadfast account the live TenantSettings keys belong to | R20 / Q14: the researched account's only key is "Never used" |

## Objective

Close every decision that blocks coding and build the pure, dependency-free parts of the Steadfast provider.

## Scope

Decisions, fixtures, client skeleton, mapper, status table, webhook parser, OpenAPI drafts.

## Tasks

| Area | Task | Owner |
|---|---|---|
| Product | Answer Q1 (test account), Q2 (seller-editable keys; note one callback URL per Steadfast account), Q3 (auto order status), Q4 (stock-in), Q8 (COD rounding), Q13–Q14 — [open-questions.md](../11-risk-and-decisions/open-questions.md) | PO |
| Product | Send Steadfast the remaining questions (S4 answered most; still open: test account, tracking types, payment field meanings, webhook source IPs) ([unverified-information.md](../04-api-guide/unverified-information.md)) | PO |
| Backend | `providers/CourierProvider.js`, `providers/index.js` | BE1 |
| Backend | `steadfastMapper.js` + unit tests (phone `01` + 11 digits, invoice `[A-Za-z0-9_-]{1,100}`, address ≤ 490, note ≤ 480, `{ } ; < > $` stripping; refuse instead of letting Steadfast truncate; COD 0–1,000,000) | BE1 |
| Backend | `steadfastStatus.js` + unit tests (all 12 S4 statuses incl. four `_approval_pending` + `exceptional`, six return statuses with Steadfast's `proccessing` spelling, unknown) — ADR-016 | BE2 |
| Backend | `steadfastWebhook.js` parser + tests (9 S4 `notification_type`s, coarse webhook statuses, HMAC-SHA256 `X-Signature` verify over raw body, unknown type) — ADR-017 | BE2 |
| Backend | `steadfastClient.js` (timeouts, normaliser, redaction, read retries, 401/403 no-retry, `429` → 60-min key pause, `SERVICE_TEMPORARILY_SUSPENDED` → provider pause, `SERVICE_AVAILABILITY_UNAVAILABLE` → retry same invoice, `service_alert` passthrough, `/payments` `status:1`) with nock tests; rate limiter stub | BE1 |
| API | Draft `openapi.yaml` entries for S1–S5, H1–H19, F1–F4 | BE2 |
| Database | Review model drafts in [database-design.md](../05-architecture/database-design.md) with team | BE |
| Frontend | `types.ts` from OpenAPI; `shipmentMeta.ts` | FE |
| Testing | Create `tests/fixtures/steadfast/*` from the portal guide examples (S4: 21 endpoints, 3 webhook payloads, error codes) | QA |
| DevOps | Plan `worker:courier` Dokploy service; confirm Mongo encryption-at-rest (security-design §2) | DevOps |

## Dependencies

Plan approval. Owner actions O1–O4 started (O3/O4 must finish before Sprint 3). Steadfast answers are nice-to-have (assumptions documented).

## Deliverables

Decision log updated (ADR file), pure modules with ≥ 95 % coverage, OpenAPI drafts, fixtures.

## Acceptance criteria

- Mapper produces exactly the payload in [create-order.md](../04-api-guide/endpoints/create-order.md) for the fixture order.
- Every S4 status maps to a bucket; `_approval_pending` never maps to a final bucket; unknown → `exception`.
- Webhook parser rejects a body whose `X-Signature` does not match.
- Client never retries 401/403; a `429` pauses the key for 60 min; tests assert no header values in captured logs.

## Risks

Decisions slip → Sprint 2 builds with defaults (Q2 = platform-only, Q3 = off).

## Definition of Done

Code reviewed with [code-review-checklist.md](../10-developer-work-procedure/code-review-checklist.md); tests green in CI; no runtime wiring yet (nothing user-visible).
