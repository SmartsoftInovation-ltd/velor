# CarryBee Courier Integration — PRD

> Phase 3 · Owner: product. Builds on the [Steadfast PRD](../../steadfast/02-requirements/courier-prd.md); everything not stated here (roles, shipment lists, order panel, logs, rollout flag) is shared.

## 1. Problem

Sellers want a second courier. CarryBee has a sandbox, cancel, reverse pickup and exchange APIs that Steadfast lacks, but it needs a pickup store, location ids and weights that Velor orders do not hold, and its bulk results and status changes arrive by webhook whose signature method is unknown.

## 2. Objectives

1. A seller connects their own CarryBee account (sandbox first, then live) without platform help.
2. A seller creates or picks an approved pickup store from the dashboard.
3. Book one or many orders to CarryBee with correct weight (grams) and location ids, with zero duplicate parcels.
4. Status, fees, COD collected and paid state stay correct without trusting unverified webhooks.
5. Cancel before pickup, return pickup and exchange from the dashboard.

## 3. Scope

### In scope (v1)

- Settings: credentials per environment, test, store list / create / default, webhook URL + generated secret + integration header, booking defaults (delivery type, product type, weight, closed box).
- Location resolution with manual override (cities → zones → areas, area search).
- Single booking (sync) and bulk booking (async by webhook when healthy, else one by one).
- Webhook receiver with handshake, trigger-only mode, and signature modes once proven.
- Status sync by E10 (webhook-triggered and scheduled).
- Cancel (API), reverse pickup (E13 from a delivered shipment; E12 standalone), exchange (E14).
- Fees and COD per shipment; `order.paid` invoice id.
- CarryBee in the shared Shipments list, detail, Needs Attention and Returns screens.

### Out of scope (v1)

- Order edit (no API). Charge quote (no API). Payout sync or balance (no API).
- `is_exchange` on create. Store edit/delete (portal only).
- Automatic stock-in; automatic order status (off by default, shared rule).
- Moving Pathao onto the provider interface.

## 4. Users and roles

Same roles and permission slugs as Steadfast (ADR-012): `courier-merchant` (settings), `courier-delivery` (book, cancel, exchange), `courier-return` (reverse pickup, receive). No new slug.

## 5. Key requirements

See [functional-requirements.md](functional-requirements.md) (FR-CB-*) and [non-functional-requirements.md](non-functional-requirements.md).

## 6. Constraints

- No new dependency. Every model through `tenantPlugin`. Secrets never returned, logged or audited.
- No status change from an unverified webhook ([CRB-008](../11-risk-and-decisions/architecture-decisions.md)).
- Build on the shared Shipment entity; no CarryBee-only collection except caches.

## 7. Success criteria (release gate)

| Measure | Target |
|---|---|
| Duplicate CarryBee parcels caused by Velor | 0 in pilot |
| Bookings refused by CarryBee for weight or location after our validator passed | < 2 % |
| Bulk items still `unknown_booking` 30 min after submit | 0 (all reconciled) |
| Shipments whose status lags E10 by > 2 h (webhook healthy) | < 1 % |
| Sandbox contract tests for E1-E14 | all green |

## 8. Decisions needed

See [open-questions.md](../11-risk-and-decisions/open-questions.md): CQ1-CQ10.
